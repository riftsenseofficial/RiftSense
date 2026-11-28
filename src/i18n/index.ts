import { useSyncExternalStore } from 'react';
import { GLOSSARY, PATTERNS, PHRASES, SR_SOURCE } from './dict';

/**
 * App language (English / Serbian), switched with one click from the title bar.
 *
 * The interface is written once (mostly English); a DOM translator swaps every text node and the
 * placeholder / title / aria-label attributes for the chosen language as React renders them, so
 * the switch is instant, needs no restart and covers every window (main, overlay, paywall).
 * Proper names (champions, items, runes, spells, augments, players) are never in the phrase
 * book, so they stay in English.
 */

export type Lang = 'en' | 'sr';
const KEY = 'riftsense:lang';
const EVENT = 'riftsense:lang';

function initial(): Lang {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'en' || v === 'sr') return v;
  } catch {
    /* ignore */
  }
  const nav = typeof navigator !== 'undefined' ? navigator.language.toLowerCase() : 'en';
  return /^(sr|hr|bs|me|cnr)\b/.test(nav) ? 'sr' : 'en';
}

let lang: Lang = initial();
const listeners = new Set<() => void>();

function apply(next: Lang) {
  if (next === lang) return;
  lang = next;
  document.documentElement.lang = next === 'sr' ? 'sr-Latn' : 'en';
  listeners.forEach((l) => l());
  retranslateAll();
}

export const getLang = () => lang;

export function setLang(next: Lang) {
  try {
    localStorage.setItem(KEY, next);
  } catch {
    /* ignore */
  }
  apply(next);
  // Other windows of the app (overlay, paywall): the storage event covers same-process windows,
  // the Tauri event the rest.
  void import('@tauri-apps/api/event').then(({ emit }) => emit(EVENT, next)).catch(() => undefined);
}

export const toggleLang = () => setLang(lang === 'en' ? 'sr' : 'en');

export function useLang(): Lang {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => lang,
  );
}

// ------------------------------------------------------------------ dictionary

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
const EN2SR = new Map<string, string>();
for (const [en, sr] of PHRASES) if (en !== sr) EN2SR.set(norm(en), sr);
const SR2EN = new Map<string, string>();
for (const [sr, en] of SR_SOURCE) SR2EN.set(norm(sr), en);

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const COMPILED: [RegExp, string][] = PATTERNS.map(([en, sr]) => [new RegExp(`^${en.split('{}').map(escape).join('(.+?)')}$`), sr]);
const GLOSS: [RegExp, string][] = [...GLOSSARY]
  .sort((a, b) => b[0].length - a[0].length)
  .map(([en, sr]) => [new RegExp(`\\b${escape(en)}\\b`, 'g'), sr]);

/** A captured value inside a pattern may itself be a known phrase ("Dragon" in "{} spawns in 1:00"). */
const inner = (v: string) => EN2SR.get(norm(v)) ?? v;

/** One text in the target language, or null when it has no translation (then it stays as written). */
export function translate(text: string, to: Lang = lang): string | null {
  const key = norm(text);
  if (!key || !/\p{L}/u.test(key)) return null;
  if (to === 'en') return SR2EN.get(key) ?? null;
  const hit = EN2SR.get(key);
  if (hit !== undefined) return hit;
  for (const [re, sr] of COMPILED) {
    const m = re.exec(key);
    if (m) return sr.replace(/\$(\d)/g, (_, i: string) => inner(m[Number(i)] ?? ''));
  }
  return null;
}

/** Item / rune / augment description: phrase book first, then stat words from the glossary. */
function translateDesc(text: string): string | null {
  const whole = translate(text, 'sr');
  if (whole !== null) return whole;
  let out = text;
  for (const [re, sr] of GLOSS) out = out.replace(re, sr);
  return out === text ? null : out;
}

/** For code that builds strings outside React text (document.title, notifications...). */
export const t = (text: string) => translate(text) ?? text;

// ------------------------------------------------------------------ DOM translator

const ATTRS = ['placeholder', 'title', 'aria-label'] as const;
/** Original (as React wrote it) and the value we last put in, per text node / attribute. */
const textOrig = new WeakMap<Text, { orig: string; set: string }>();
const attrOrig = new WeakMap<Element, Map<string, { orig: string; set: string }>>();
let observer: MutationObserver | null = null;
let root: HTMLElement | null = null;

const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'CODE', 'KBD', 'NOSCRIPT']);
function skipped(el: Element | null): boolean {
  for (let e = el; e; e = e.parentElement) {
    if (SKIP.has(e.tagName) || e.hasAttribute('data-no-i18n') || (e as HTMLElement).isContentEditable) return true;
  }
  return false;
}
const isDesc = (el: Element | null) => Boolean(el?.closest('[data-i18n="desc"]'));

function withTrim(original: string, translated: string) {
  const lead = /^\s*/.exec(original)?.[0] ?? '';
  const trail = /\s*$/.exec(original)?.[0] ?? '';
  return lead + translated + trail;
}

function doText(node: Text) {
  const parent = node.parentElement;
  if (!parent || skipped(parent)) return;
  const rec = textOrig.get(node);
  // React (or anything else) wrote a new value: that is the new original.
  const orig = rec && node.data === rec.set ? rec.orig : node.data;
  const tr = lang === 'sr' && isDesc(parent) ? translateDesc(orig) : translate(orig);
  const want = tr === null ? orig : withTrim(orig, tr);
  textOrig.set(node, { orig, set: want });
  if (node.data !== want) node.data = want;
}

function doAttrs(el: Element) {
  if (el.closest('[data-no-i18n]')) return;
  for (const a of ATTRS) {
    const v = el.getAttribute(a);
    if (v === null) continue;
    let m = attrOrig.get(el);
    const rec = m?.get(a);
    const orig = rec && v === rec.set ? rec.orig : v;
    const tr = translate(orig);
    const want = tr === null ? orig : tr;
    if (!m) attrOrig.set(el, (m = new Map()));
    m.set(a, { orig, set: want });
    if (v !== want) el.setAttribute(a, want);
  }
}

function walk(n: Node) {
  if (n.nodeType === Node.TEXT_NODE) return doText(n as Text);
  if (n.nodeType !== Node.ELEMENT_NODE) return;
  const el = n as Element;
  if (SKIP.has(el.tagName) && el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA') return;
  doAttrs(el);
  for (let c = el.firstChild; c; c = c.nextSibling) walk(c);
}

function retranslateAll() {
  if (!root) return;
  observer?.disconnect();
  walk(root);
  observer?.observe(root, OBS);
}

const OBS: MutationObserverInit = { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: [...ATTRS] };

/**
 * Starts translating `el` (default: document.body) and keeps it translated. Safe to call once per
 * window entry point; also listens for language changes made in other windows.
 */
export function startI18n(el: HTMLElement = document.body) {
  if (observer) return;
  root = el;
  document.documentElement.lang = lang === 'sr' ? 'sr-Latn' : 'en';
  observer = new MutationObserver((records) => {
    observer!.disconnect();
    for (const r of records) {
      if (r.type === 'characterData') doText(r.target as Text);
      else if (r.type === 'attributes') doAttrs(r.target as Element);
      else r.addedNodes.forEach(walk);
    }
    observer!.observe(root!, OBS);
  });
  retranslateAll();

  window.addEventListener('storage', (e) => {
    if (e.key === KEY && (e.newValue === 'en' || e.newValue === 'sr')) apply(e.newValue);
  });
  void import('@tauri-apps/api/event')
    .then(({ listen }) => listen<Lang>(EVENT, (e) => (e.payload === 'en' || e.payload === 'sr') && apply(e.payload)))
    .catch(() => undefined);
}
