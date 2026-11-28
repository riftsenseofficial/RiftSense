import { useEffect, useSyncExternalStore } from 'react';
import { isTauri } from '../lib/tauri';
import type { PatchTag } from '../types';

/**
 * Official League of Legends patch notes, parsed into structured data.
 *
 * The Rust command `patch_notes` downloads the article from leagueoflegends.com (the site blocks
 * cross-origin requests from the webview); this module parses it with DOMParser (no scripts run,
 * nothing is injected as HTML) into sections -> entries -> ability groups -> stat lines, and adds a
 * plain-language explanation and a buff / nerf / adjusted verdict to every numeric change.
 *
 * The last parsed patch is cached in localStorage: the Home card shows it instantly and the app
 * still has patch notes offline. A background refresh runs at most every 3 h.
 */

// ------------------------------------------------------------------------------------------ types

export type LineDir = 'up' | 'down' | 'mixed' | 'neutral';
export type LineVerdict = 'buff' | 'nerf' | 'neutral';

export interface StatLine {
  /** "Tibbers Health" (empty for plain bullet text). */
  attr: string;
  before?: string;
  after?: string;
  /** Full bullet text, for lines that are not "attr: old ⇒ new". */
  text: string;
  dir: LineDir;
  verdict: LineVerdict;
  /** One or two sentences in plain language: what changed, by how much, what it means. */
  explain: string;
  /** "NEW" / "REMOVED" marker that Riot puts on some lines. */
  label?: 'new' | 'removed';
}

export interface DetailGroup {
  /** "R - Summon: Tibbers", "Base Stats", "Firmament Unique" ... (empty = untitled list) */
  title: string;
  icon?: string;
  lines: StatLine[];
  notes: string[];
}

export type EntryKind = 'champion' | 'item' | 'other';

export interface PatchEntry {
  id: string;
  name: string;
  kind: EntryKind;
  icon?: string;
  /** Riot's own reasoning (the "context" quote). */
  context?: string;
  /** Riot's one-line summary, when present. */
  summary?: string;
  groups: DetailGroup[];
  tag: PatchTag;
  buffs: number;
  nerfs: number;
}

export type RichNode =
  | { t: 'p'; text: string }
  | { t: 'h'; text: string; icon?: string; label?: 'new' | 'removed' }
  | { t: 'quote'; text: string }
  | { t: 'line'; line: StatLine }
  | { t: 'img'; src: string; caption?: string };

export type PatchBlock = { kind: 'entry'; entry: PatchEntry } | { kind: 'rich'; id: string; nodes: RichNode[] };

export interface PatchSection {
  id: string;
  title: string;
  blocks: PatchBlock[];
}

export type PatchGame = 'lol' | 'tft';

export interface PatchNotes {
  game: PatchGame;
  /** "26.23" */
  patch: string;
  title: string;
  url: string;
  published?: string;
  intro?: string;
  designers: string[];
  banner?: string;
  sections: PatchSection[];
  /** Champion + item entries in page order (for the Home card and the summary). */
  entries: PatchEntry[];
  fetchedAt: number;
}

export interface PatchNotesState {
  status: 'idle' | 'loading' | 'ready' | 'error';
  notes: PatchNotes | null;
  error: string | null;
}

// -------------------------------------------------------------------------------- text helpers

const clean = (s: string | null | undefined) => (s ?? '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();

const slugify = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** Riot wraps Data Dragon images in an akamai resizer (`image?f=<real url>`): use the real one. */
export function unwrapImage(src: string | null | undefined): string | undefined {
  if (!src) return undefined;
  try {
    const u = new URL(src, 'https://www.leagueoflegends.com');
    const f = u.hostname.includes('akamaihd') ? u.searchParams.get('f') : null;
    const real = f ?? u.toString();
    return real.startsWith('http://') ? `https://${real.slice(7)}` : real;
  } catch {
    return src;
  }
}

function kindOf(icon?: string): EntryKind {
  if (!icon) return 'other';
  if (/\/img\/(tft-)?champion\//.test(icon)) return 'champion';
  if (/\/img\/(tft-)?item\//.test(icon)) return 'item';
  return 'other';
}

// ---------------------------------------------------------------------- stat line explanation

/** Attributes where a smaller number is better for the champion / item owner. */
const LOWER_IS_BETTER =
  /cooldown|\bcost\b|mana cost|energy cost|health cost|cast time|windup|wind-up|delay|recharge|lockout|damage taken|channel time|arming time|reduced healing taken|refund threshold|threshold|ammo recharge/i;
const PAREN = /\(([^()]*)\)/g;

/** Numbers outside parentheses ("1150 - 3500 (+50% AP)" -> [1150, 3500]); all numbers as fallback. */
function mainNumbers(s: string): number[] {
  const outside = s.replace(PAREN, ' ');
  const pick = (t: string) => (t.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number).filter((n) => Number.isFinite(n));
  const main = pick(outside.replace(/(\d)\s*-\s*(\d)/g, '$1 $2'));
  return main.length ? main : pick(s.replace(/(\d)\s*-\s*(\d)/g, '$1 $2'));
}

const parens = (s: string) => [...s.matchAll(PAREN)].map((m) => clean(m[1]));

/** Scaling terms like "+50% AP", "+150% Bonus HP" (the ratio part of a parenthesis). */
const ratioKey = (p: string) => p.replace(/[+\-]?\d+(?:\.\d+)?%?/g, '#').replace(/\s+/g, ' ').trim();
const isRatio = (p: string) => /\d/.test(p) && /%|AP|AD|HP|armor|magic resist|level/i.test(p);

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/0+$/, '').replace(/\.$/, ''));

function percentText(a: number, b: number): string {
  if (a === 0) return '';
  const p = ((b - a) / Math.abs(a)) * 100;
  if (!Number.isFinite(p) || Math.abs(p) < 0.5) return '';
  return ` (${p > 0 ? '+' : ''}${Math.round(p)}%)`;
}

/**
 * `abilityCost`: the line sits under an ability (Q/W/E/R/Passive), where a bare "Mana" / "Energy"
 * attribute is the ability's cost, so lower is better.
 */
export function explainLine(attr: string, before: string, after: string, abilityCost = false): Pick<StatLine, 'dir' | 'verdict' | 'explain'> {
  const name = attr || 'This value';
  const lowerBetter = LOWER_IS_BETTER.test(attr) || (abilityCost && /^(mana|energy|health|fury|heat)$/i.test(attr.trim()));
  const b = mainNumbers(before);
  const a = mainNumbers(after);
  const parts: string[] = [];
  let dir: LineDir = 'neutral';

  if (b.length && b.length === a.length) {
    const ups = b.filter((v, i) => a[i] > v).length;
    const downs = b.filter((v, i) => a[i] < v).length;
    dir = ups && downs ? 'mixed' : ups ? 'up' : downs ? 'down' : 'neutral';
    if (b.length === 1) {
      if (dir === 'neutral') parts.push(`${name} keeps its value (${fmt(b[0])}).`);
      else parts.push(`${name} ${dir === 'up' ? 'goes up' : 'goes down'} from ${fmt(b[0])} to ${fmt(a[0])}${percentText(b[0], a[0])}.`);
    } else if (dir === 'mixed') {
      parts.push(
        `${name} is redistributed: ${fmt(b[0])} → ${fmt(a[0])} at the start, ${fmt(b[b.length - 1])} → ${fmt(a[a.length - 1])} at the top end.`,
      );
    } else if (dir !== 'neutral') {
      const every = (dir === 'up' ? ups : downs) === b.length;
      const last = b.length - 1;
      const start = b[0] === a[0] ? `unchanged at the start (${fmt(b[0])})` : `${fmt(b[0])} → ${fmt(a[0])} at the start${percentText(b[0], a[0])}`;
      const end = b[last] === a[last] ? `unchanged at the top end (${fmt(b[last])})` : `${fmt(b[last])} → ${fmt(a[last])} at the top end${percentText(b[last], a[last])}`;
      parts.push(`${name} ${dir === 'up' ? 'goes up' : 'goes down'}${every ? ' at every rank' : ''}: ${start}, ${end}.`);
    }
  } else if (b.length || a.length) {
    const sb = b.reduce((s, v) => s + v, 0) / (b.length || 1);
    const sa = a.reduce((s, v) => s + v, 0) / (a.length || 1);
    dir = b.length && a.length ? (sa > sb ? 'up' : sa < sb ? 'down' : 'mixed') : 'mixed';
    parts.push(
      `${name} is restructured: it was "${clean(before)}", now it is "${clean(after)}"${b.length && a.length ? ` (on average ${fmt(+sb.toFixed(2))} → ${fmt(+sa.toFixed(2))})` : ''}.`,
    );
  } else {
    dir = 'mixed';
    parts.push(`${name} changes from "${clean(before)}" to "${clean(after)}".`);
  }

  // Scaling ratios added / removed / changed.
  const pb = parens(before).filter(isRatio);
  const pa = parens(after).filter(isRatio);
  const kb = new Map(pb.map((p) => [ratioKey(p), p]));
  const ka = new Map(pa.map((p) => [ratioKey(p), p]));
  let ratioUp = 0;
  let ratioDown = 0;
  for (const [k, p] of ka) {
    const old = kb.get(k);
    if (!old) {
      parts.push(`New scaling: ${p}.`);
      ratioUp++;
    } else if (old !== p) {
      const on = mainNumbers(old)[0];
      const nn = mainNumbers(p)[0];
      if (on !== undefined && nn !== undefined && on !== nn) {
        parts.push(`Scaling ${old} → ${p}.`);
        if (nn > on) ratioUp++;
        else ratioDown++;
      }
    }
  }
  for (const [k, p] of kb) {
    if (!ka.has(k)) {
      parts.push(`Loses the ${p} scaling.`);
      ratioDown++;
    }
  }
  if (dir === 'neutral' && (ratioUp || ratioDown)) dir = ratioUp && ratioDown ? 'mixed' : ratioUp ? 'up' : 'down';

  let verdict: LineVerdict = 'neutral';
  if (dir === 'up' || dir === 'down') {
    const better = (dir === 'up') !== lowerBetter;
    verdict = better ? 'buff' : 'nerf';
    if (lowerBetter) parts.push(dir === 'down' ? 'Lower is better here, so this is a buff.' : 'Lower is better here, so this is a nerf.');
    else parts.push(better ? 'Stronger than before.' : 'Weaker than before.');
  } else if (dir === 'mixed') {
    parts.push('A trade-off: stronger in one part, weaker in another.');
  }
  return { dir, verdict, explain: parts.join(' ') };
}

function labelOf(text: string): 'new' | 'removed' | undefined {
  if (/^\s*(\[?new\]?)\s*[:\-–]/i.test(text) || /^\s*new\s{2,}/i.test(text)) return 'new';
  if (/^\s*(\[?removed\]?)\s*[:\-–]/i.test(text)) return 'removed';
  return undefined;
}

export function parseLine(li: Element, abilityCost = false): StatLine {
  const text = clean(li.textContent);
  const label = labelOf(text);
  const arrow = text.indexOf('⇒');
  const colon = text.indexOf(':');
  if (arrow > 0 && colon > 0 && colon < arrow) {
    const attr = clean(text.slice(0, colon));
    const before = clean(text.slice(colon + 1, arrow));
    const after = clean(text.slice(arrow + 1));
    return { attr, before, after, text, label, ...explainLine(attr, before, after, abilityCost) };
  }
  if (arrow > 0) {
    const before = clean(text.slice(0, arrow));
    const after = clean(text.slice(arrow + 1));
    return { attr: '', before, after, text, label, ...explainLine('', before, after) };
  }
  const attr = colon > 0 && colon < 60 ? clean(text.slice(0, colon)) : '';
  const verdict: LineVerdict = label === 'new' ? 'buff' : label === 'removed' ? 'nerf' : 'neutral';
  const explain =
    label === 'new'
      ? 'Added this patch.'
      : label === 'removed'
        ? 'Removed this patch.'
        : '';
  return { attr, text, label, dir: 'neutral', verdict, explain };
}

// -------------------------------------------------------------------------------- DOM parsing

function tagFor(buffs: number, nerfs: number, isNew: boolean): PatchTag {
  if (isNew) return 'new';
  if (buffs && !nerfs) return 'buff';
  if (nerfs && !buffs) return 'nerf';
  if (buffs > nerfs * 2) return 'buff';
  if (nerfs > buffs * 2) return 'nerf';
  return 'adjusted';
}

/** Only images we can show: Data Dragon / CommunityDragon / Riot CMS, over https. */
const okImage = (src?: string) => !!src && /^https:\/\/([a-z0-9-]+\.)*(leagueoflegends\.com|communitydragon\.org|rgpub\.io|akamaihd\.net|riotgames\.com)\//i.test(src);

function parseEntry(block: Element, sectionId: string, idx: number): PatchEntry {
  const titleEl = block.querySelector('h3.change-title');
  const name = clean(titleEl?.textContent) || 'Change';
  // The portrait is the first image before the title.
  let icon: string | undefined;
  for (const img of Array.from(block.querySelectorAll('img'))) {
    if (titleEl && titleEl.compareDocumentPosition(img) & Node.DOCUMENT_POSITION_FOLLOWING) break;
    icon = unwrapImage(img.getAttribute('src'));
    break;
  }
  if (!okImage(icon)) icon = undefined;

  const context = clean(block.querySelector('blockquote.context')?.textContent) || undefined;
  const summary = clean(block.querySelector('p.summary, .summary')?.textContent) || undefined;

  const groups: DetailGroup[] = [];
  let cur: DetailGroup | null = null;
  const ensure = () => {
    if (!cur) {
      cur = { title: '', lines: [], notes: [] };
      groups.push(cur);
    }
    return cur;
  };
  let afterTitle = !titleEl;
  const walk = (el: Element) => {
    for (const child of Array.from(el.children)) {
      if (child === titleEl) {
        afterTitle = true;
        continue;
      }
      if (!afterTitle) {
        if (child.contains(titleEl)) walk(child);
        continue;
      }
      const tag = child.tagName;
      if (tag === 'H4' || tag === 'H5') {
        const img = unwrapImage(child.querySelector('img')?.getAttribute('src'));
        cur = { title: clean(child.textContent), icon: okImage(img) ? img : undefined, lines: [], notes: [] };
        groups.push(cur);
      } else if (tag === 'UL' || tag === 'OL') {
        const g = ensure();
        const ability = /^(passive|[qwer])\b/i.test(g.title);
        for (const li of Array.from(child.children)) if (li.tagName === 'LI') g.lines.push(parseLine(li, ability));
      } else if (tag === 'BLOCKQUOTE') {
        const t = clean(child.textContent);
        if (t && t !== context) ensure().notes.push(t);
      } else if (tag === 'P') {
        const t = clean(child.textContent);
        if (t && t !== summary) ensure().notes.push(t);
      } else if (tag === 'DIV' || tag === 'SECTION') {
        walk(child);
      }
    }
  };
  walk(block);

  const all = groups.flatMap((g) => g.lines);
  const buffs = all.filter((l) => l.verdict === 'buff').length;
  const nerfs = all.filter((l) => l.verdict === 'nerf').length;
  const isNew = /^\s*new\b/i.test(clean(block.textContent).slice(0, 12));
  return {
    id: `${sectionId}-${slugify(name) || idx}`,
    name,
    kind: kindOf(icon),
    icon,
    context,
    summary,
    groups: groups.filter((g) => g.lines.length || g.notes.length || g.title),
    tag: tagFor(buffs, nerfs, isNew),
    buffs,
    nerfs,
  };
}

/**
 * TFT patch notes have no per-change blocks: an h4 category ("UNITS: TIER 1", "TRAITS",
 * "AUGMENTS"), an optional blockquote with one "Name: reason" paragraph per change, then a list
 * where each item is a name followed by its own list of "Attr: old ⇒ new" lines.
 */
function parseTftEntries(root: Element, sectionId: string): PatchEntry[] {
  const out: PatchEntry[] = [];
  let category = '';
  let reasons = new Map<string, string>();
  const nkey = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const readReasons = (bq: Element) => {
    const parts: string[] = [];
    let buf = '';
    const flush = () => {
      if (clean(buf)) parts.push(clean(buf));
      buf = '';
    };
    const walkText = (n: Node) => {
      for (const c of Array.from(n.childNodes)) {
        if (c.nodeName === 'BR' || c.nodeName === 'P') {
          flush();
          if (c.nodeName === 'P') walkText(c), flush();
        } else if (c.nodeType === Node.TEXT_NODE) buf += c.textContent ?? '';
        else walkText(c);
      }
    };
    walkText(bq);
    flush();
    for (const part of parts) {
      const m = /^([^:]{1,60}):\s*(.+)$/.exec(part);
      if (!m) continue;
      for (const name of m[1].split(/,|\band\b|&/)) if (clean(name)) reasons.set(nkey(name), clean(m[2]));
    }
  };
  const walk = (el: Element) => {
    for (const child of Array.from(el.children)) {
      const tag = child.tagName;
      if (tag === 'H4' || tag === 'H3' || tag === 'H5') {
        category = clean(child.textContent);
        reasons = new Map();
      } else if (tag === 'BLOCKQUOTE') {
        readReasons(child);
      } else if (tag === 'UL' || tag === 'OL') {
        for (const li of Array.from(child.children)) {
          if (li.tagName !== 'LI') continue;
          const sub = Array.from(li.children).find((c) => c.tagName === 'UL' || c.tagName === 'OL');
          if (!sub) continue;
          const name = clean(
            Array.from(li.childNodes)
              .filter((n) => n !== sub)
              .map((n) => n.textContent ?? '')
              .join(' '),
          );
          if (!name || name.length > 60) continue;
          const lines = Array.from(sub.children)
            .filter((c) => c.tagName === 'LI')
            .map((c) => parseLine(c));
          const buffs = lines.filter((l) => l.verdict === 'buff').length;
          const nerfs = lines.filter((l) => l.verdict === 'nerf').length;
          const kind: EntryKind = /^units?\b/i.test(category) ? 'champion' : /item|artifact|emblem|radiant/i.test(category) ? 'item' : 'other';
          out.push({
            id: `${sectionId}-${slugify(category)}-${slugify(name) || out.length}`,
            name,
            kind,
            icon: undefined,
            context: reasons.get(nkey(name)),
            summary: undefined,
            groups: [{ title: category, lines, notes: [] }],
            tag: tagFor(buffs, nerfs, /^new\b/i.test(category)),
            buffs,
            nerfs,
          });
        }
      } else if (tag === 'DIV' || tag === 'SECTION') {
        walk(child);
      }
    }
  };
  walk(root);
  return out;
}

function parseRich(root: Element): RichNode[] {
  const out: RichNode[] = [];
  const walk = (el: Element) => {
    for (const child of Array.from(el.children)) {
      const tag = child.tagName;
      if (child.classList.contains('skin-box')) {
        const src = unwrapImage(child.querySelector('img')?.getAttribute('src'));
        const caption = clean(child.querySelector('.skin-title, h4, h5')?.textContent) || undefined;
        if (okImage(src)) out.push({ t: 'img', src: src!, caption });
        else if (caption) out.push({ t: 'p', text: caption });
        continue;
      }
      if (tag === 'H4' || tag === 'H5' || tag === 'H3') {
        const img = unwrapImage(child.querySelector('img')?.getAttribute('src'));
        const text = clean(child.textContent);
        if (text) out.push({ t: 'h', text, icon: okImage(img) ? img : undefined });
      } else if (tag === 'UL' || tag === 'OL') {
        for (const li of Array.from(child.children)) if (li.tagName === 'LI') out.push({ t: 'line', line: parseLine(li) });
      } else if (tag === 'BLOCKQUOTE') {
        const text = clean(child.textContent);
        if (text) out.push({ t: 'quote', text });
      } else if (tag === 'P') {
        const text = clean(child.textContent);
        const img = child.querySelector('img');
        if (img && !text) {
          const src = unwrapImage(img.getAttribute('src'));
          if (okImage(src)) out.push({ t: 'img', src: src! });
        } else if (text) {
          // "  NEW  - Talon": a highlighted label + a name, used as a sub-heading.
          const label = /^new\b/i.test(text) ? 'new' : /^removed\b/i.test(text) ? 'removed' : undefined;
          const strongOnly = Array.from(child.childNodes).every(
            (n) => n.nodeType === Node.ELEMENT_NODE || !clean(n.textContent),
          );
          if (label) out.push({ t: 'h', text: clean(text.replace(/^(new|removed)\s*-?\s*/i, '')), label });
          else if (strongOnly && text.length < 60 && child.querySelector('strong, b')) out.push({ t: 'h', text });
          else out.push({ t: 'p', text });
        }
      } else if (tag === 'IMG') {
        const src = unwrapImage(child.getAttribute('src'));
        if (okImage(src)) out.push({ t: 'img', src: src! });
      } else if (tag === 'TABLE') {
        for (const tr of Array.from(child.querySelectorAll('tr'))) {
          const text = Array.from(tr.children)
            .map((c) => clean(c.textContent))
            .filter(Boolean)
            .join(' · ');
          if (text) out.push({ t: 'p', text });
        }
      } else if (tag !== 'HR' && tag !== 'SCRIPT' && tag !== 'STYLE') {
        walk(child);
      }
    }
  };
  walk(root);
  return out;
}

export function parsePatchNotes(html: string, patch: string, url: string, game: PatchGame = 'lol'): PatchNotes {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const container = doc.getElementById('patch-notes-container') ?? doc.querySelector('[class*="patch-notes"], article');
  if (!container) throw new Error('parse: patch notes layout not recognised');

  const title = clean(doc.querySelector('h1')?.textContent) || `Patch ${patch} Notes`;
  const published = doc.querySelector('time[datetime]')?.getAttribute('datetime') ?? undefined;
  const ogImage = doc.querySelector('meta[property="og:image"]')?.getAttribute('content') ?? undefined;
  const banner = ogImage && okImage(ogImage) ? ogImage.split('?')[0] : undefined;

  let intro: string | undefined;
  const designers: string[] = [];
  const sections: PatchSection[] = [];
  let section: PatchSection | null = null;
  let tftEntries: PatchEntry[] = [];

  for (const child of Array.from(container.children)) {
    if (child.tagName === 'HEADER' || child.classList.contains('header-primary')) {
      const t = clean(child.textContent);
      const id = slugify(t) || `section-${sections.length}`;
      section = { id, title: t, blocks: [] };
      sections.push(section);
      continue;
    }
    if (!section) {
      if (child.tagName === 'BLOCKQUOTE' && !intro) intro = clean(child.textContent) || undefined;
      if (child.classList.contains('context-designers')) {
        const d = clean(child.textContent);
        if (d) designers.push(d);
      }
      continue;
    }
    const changeBlocks = Array.from(child.querySelectorAll('.patch-change-block'));
    if (changeBlocks.length) {
      changeBlocks.forEach((b, i) => section!.blocks.push({ kind: 'entry', entry: parseEntry(b, section!.id, i) }));
    } else if (game === 'tft' && (tftEntries = parseTftEntries(child, section.id)).length) {
      tftEntries.forEach((entry) => section!.blocks.push({ kind: 'entry', entry }));
    } else {
      const nodes = parseRich(child);
      if (nodes.length) section.blocks.push({ kind: 'rich', id: `${section.id}-${section.blocks.length}`, nodes });
    }
  }

  // De-duplicate entry ids (same champion in Classic + ARAM etc.).
  const seen = new Set<string>();
  for (const s of sections)
    for (const b of s.blocks)
      if (b.kind === 'entry') {
        let id = b.entry.id;
        for (let n = 2; seen.has(id); n++) id = `${b.entry.id}-${n}`;
        b.entry.id = id;
        seen.add(id);
      }

  const entries = sections.flatMap((s) => s.blocks.flatMap((b) => (b.kind === 'entry' ? [b.entry] : [])));
  return { game, patch, title, url, published, intro, designers, banner, sections, entries, fetchedAt: Date.now() };
}

// --------------------------------------------------------------------------------- store + hook

const CACHE_KEY = (game: PatchGame) => `riftsense:patch-notes:v2:${game}`;
const REFRESH_MS = 3 * 60 * 60 * 1000;

function readCache(game: PatchGame): PatchNotes | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY(game));
    if (!raw) return null;
    const p = JSON.parse(raw) as PatchNotes;
    return p && p.game === game && typeof p.patch === 'string' && Array.isArray(p.sections) && Array.isArray(p.entries) ? p : null;
  } catch {
    return null;
  }
}

const initial = (game: PatchGame): PatchNotesState => {
  const cached = readCache(game);
  return { status: cached ? 'ready' : 'idle', notes: cached, error: null };
};
const states: Record<PatchGame, PatchNotesState> = { lol: initial('lol'), tft: initial('tft') };
const listeners = new Set<() => void>();
const set = (game: PatchGame, next: Partial<PatchNotesState>) => {
  states[game] = { ...states[game], ...next };
  listeners.forEach((l) => l());
};
const inflight: Partial<Record<PatchGame, Promise<void>>> = {};

async function fetchPage(game: PatchGame): Promise<{ patch: string; url: string; html: string }> {
  if (!isTauri()) throw new Error('offline: patch notes need the desktop app');
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<{ patch: string; url: string; html: string }>('patch_notes', { game });
}

/** Refresh one game's notes in the background. `force` skips the 3 h freshness window. */
export function loadPatchNotes(game: PatchGame = 'lol', force = false): Promise<void> {
  const running = inflight[game];
  if (running) return running;
  const cur = states[game];
  if (!force && cur.notes && Date.now() - cur.notes.fetchedAt < REFRESH_MS) return Promise.resolve();
  if (!cur.notes) set(game, { status: 'loading', error: null });
  const job = (async () => {
    try {
      const page = await fetchPage(game);
      const notes = parsePatchNotes(page.html, page.patch, page.url, game);
      try {
        localStorage.setItem(CACHE_KEY(game), JSON.stringify(notes));
      } catch {
        /* quota: keep in memory only */
      }
      set(game, { status: 'ready', notes, error: null });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // Keep showing the cached patch when the refresh fails.
      set(game, states[game].notes ? { status: 'ready', error: msg } : { status: 'error', error: msg });
    } finally {
      delete inflight[game];
    }
  })();
  inflight[game] = job;
  return job;
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function usePatchNotes(game: PatchGame = 'lol'): PatchNotesState & { reload: () => void } {
  const s = useSyncExternalStore(subscribe, () => states[game], () => states[game]);
  useEffect(() => {
    void loadPatchNotes(game);
  }, [game]);
  return { ...s, reload: () => void loadPatchNotes(game, true) };
}

/** Home card: up to `n` champion / item changes with a mix of buffs, nerfs and items. */
export function highlightEntries(notes: PatchNotes, n = 3): PatchEntry[] {
  const pool = notes.entries.filter((e) => e.kind !== 'other' || notes.game === 'tft');
  const picked: PatchEntry[] = [];
  const take = (pred: (e: PatchEntry) => boolean) => {
    const e = pool.find((x) => pred(x) && !picked.includes(x));
    if (e && picked.length < n) picked.push(e);
  };
  take((e) => e.kind === 'champion' && e.tag === 'buff');
  take((e) => e.kind === 'champion' && e.tag === 'nerf');
  take((e) => e.kind === 'item');
  for (const e of pool) if (picked.length < n && !picked.includes(e)) picked.push(e);
  return pool.filter((e) => picked.includes(e));
}

/** Short one-line description for a change: the biggest stat change, else Riot's reasoning. */
export function shortDescription(e: PatchEntry): string {
  const lines = e.groups.flatMap((g) => g.lines.map((l) => ({ l, g })));
  const first = lines.find((x) => x.l.before && x.l.after && x.l.verdict !== 'neutral') ?? lines.find((x) => x.l.before);
  if (first) {
    const key = /^(Passive|[QWER])\s+-/.exec(first.g.title)?.[1];
    // First value outside parentheses, with its % sign: "40%" from "40% AP (+...)".
    const head = (s?: string) => /-?\d+(?:\.\d+)?%?/.exec((s ?? '').replace(PAREN, ' '))?.[0];
    const b = head(first.l.before);
    const a = head(first.l.after);
    const value = b && a && b !== a ? `${b} → ${a}` : `${first.l.before} → ${first.l.after}`;
    const more = lines.length > 1 ? ` (+${lines.length - 1} more)` : '';
    return `${key ? `${key}: ` : ''}${first.l.attr || 'Value'} ${value}${more}`;
  }
  return e.summary ?? e.context ?? '';
}

// ------------------------------------------------- "open the notes at this change" (Home -> page)

let focusId: string | null = null;
/** Remember which change the full Patch Notes view should scroll to when it opens. */
export const setPatchFocus = (id: string | null) => {
  focusId = id;
};
/** Read and clear the pending focus. */
export const takePatchFocus = (): string | null => {
  const id = focusId;
  focusId = null;
  return id;
};
