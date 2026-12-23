/**
 * Reading the game's own files: the only places data may come from, and the meaning of the formula parts.
 * Shared by the builders (scripts/theory, scripts/tft) and the update pipeline (pipeline.mjs).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * Permitted sources. Anything else is refused, redirects included.
 *  - Data Dragon: Riot's published static data (versions, names, shop, icons).
 *  - CommunityDragon: the game's own files unpacked per patch, under Riot's "Legal Jibber Jabber" policy.
 *  - The two news sites: read for the link and the headings of the patch notes only.
 */
export const SOURCES = {
  'ddragon.leagueoflegends.com': 'Riot Data Dragon',
  'raw.communitydragon.org': 'CommunityDragon (unpacked game files)',
  'www.leagueoflegends.com': 'Riot patch notes, League of Legends',
  'teamfighttactics.leagueoflegends.com': 'Riot patch notes, Teamfight Tactics',
};
export const MAX_BYTES = 160 * 1024 * 1024;

export function permitted(url) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || u.port || u.username || !(u.hostname in SOURCES)) throw new Error(`Not a permitted source: ${u.protocol}//${u.host}`);
  return u;
}
export class HttpError extends Error { constructor(url, status) { super(`${url}: ${status}`); this.status = status; } }

/** GET with retries. A 4xx answer is final. */
export async function download(url, { tries = 4, maxBytes = MAX_BYTES, fetcher = fetch } = {}) {
  let at = permitted(url);
  for (let i = 0, hops = 0; ;) {
    let r;
    try { r = await fetcher(at.href, { redirect: 'manual', signal: AbortSignal.timeout(180_000), headers: { 'user-agent': 'game-data-builder' } }); }
    catch (e) { r = { ok: false, status: String(e?.cause?.code ?? e?.message ?? e), network: true }; }
    if (!r.network && r.status >= 300 && r.status < 400) {
      if (++hops > 4) throw new HttpError(url, 'too many redirects');
      at = permitted(new URL(r.headers.get('location') ?? '', at).href);
      continue;
    }
    if (r.ok) {
      const chunks = [];
      let size = 0, broken = null;
      try {
        for await (const c of r.body) { size += c.length; if (size > maxBytes) throw new HttpError(url, `larger than ${maxBytes} bytes`); chunks.push(c); }
      } catch (e) { if (e instanceof HttpError) throw e; broken = String(e?.message ?? e); }
      if (!broken) return Buffer.concat(chunks);
      r = { status: broken, network: true };
    }
    if (!r.network && r.status < 500 && r.status !== 429) throw new HttpError(url, r.status);
    if (++i >= tries) throw new HttpError(url, r.status);
    await new Promise((f) => setTimeout(f, 1000 * 2 ** (i - 1)));
  }
}
/** Files of one build, kept in a folder of their own: a cache is never shared between two builds of a patch. */
export function reader(cache) {
  mkdirSync(cache, { recursive: true });
  return async (url, name) => {
    const file = join(cache, name);
    if (!existsSync(file)) {
      const body = await download(url);
      JSON.parse(body.toString('utf8')); // A cut off file must not end up in the cache.
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.part`, body);
      renameSync(`${file}.part`, file);
    }
    return JSON.parse(readFileSync(file, 'utf8'));
  };
}

/** Game files store 32-bit floats: 0.35 is 0.3499999940395355. */
export const num = (x) => (typeof x === 'number' ? Number(x.toPrecision(6)) : 0);
export const base = (o) => num(o && typeof o === 'object' ? o.baseValue : o);

/** Stat numbers of the game's formula parts, each confirmed by at least one tooltip (see docs/COMBAT_FORMULAS.md). */
const STAT = { 0: 'ap', 1: 'armor', 2: 'ad', 4: 'bonusAs', 6: 'mr', 7: 'ms', 8: 'critChance', 9: 'critDamage', 12: 'hp', 29: 'lethality' };
const FORM = { 0: 'total', 1: 'base', 2: 'bonus' };
const stat = (e) => {
  const s = STAT[e.mStat ?? 0];
  return s ? { s, f: FORM[e.mStatFormula ?? 0] } : null;
};
const unknown = (e) => ({ k: 'unknown', type: String(e?.__type ?? typeof e), stat: e?.mStat });
function part(e) {
  if (!e || typeof e !== 'object') return unknown(e);
  const st = stat(e);
  switch (e.__type) {
    case 'NumberCalculationPart': return { k: 'n', v: num(e.mNumber) };
    case 'NamedDataValueCalculationPart': return { k: 'v', v: e.mDataValue };
    case 'StatByCoefficientCalculationPart': return st ? { k: 's', ...st, c: { k: 'n', v: num(e.mCoefficient) } } : unknown(e);
    case 'StatByNamedDataValueCalculationPart': return st ? { k: 's', ...st, c: { k: 'v', v: e.mDataValue } } : unknown(e);
    case 'StatBySubPartCalculationPart': return st ? { k: 's', ...st, c: part(e.mSubpart) } : unknown(e);
    case 'ByCharLevelInterpolationCalculationPart':
      return { k: 'lvl', a: num(e.mStartValue), b: num(e.mEndValue), ...(e.mScaleByStatProgressionMultiplier ? { curve: true } : {}) };
    // Unnamed in the unpacked files. Same meaning as the part above, with named values:
    // Kayn's older pair 18.823 + 1.1777 per level gives exactly its 20% -> 40% over levels 1-18.
    case '{ee18a47b}': return { k: 'lvlv', a: e.StartDataValue, b: e.EndDataValue };
    case 'ByCharLevelBreakpointsCalculationPart':
      // A breakpoint without a level: the files do not say when it starts, so the formula is not readable.
      if ((e.mBreakpoints ?? []).some((b) => typeof b.mLevel !== 'number')) return unknown(e);
      return { k: 'bp', a: num(e.mLevel1Value), per: num(e.mInitialBonusPerLevel ?? 0), at: (e.mBreakpoints ?? []).map((b) => [b.mLevel, num(b.mBonusPerLevelAtAndAfter ?? 0), num(b.mAdditionalBonusAtThisLevel ?? 0)]) };
    case 'SumOfSubPartsCalculationPart': return { k: '+', p: e.mSubparts.map(part) };
    case 'ProductOfSubPartsCalculationPart': return { k: '*', p: [part(e.mPart1), part(e.mPart2)] };
    // Older abilities number their values instead of naming them.
    case 'EffectValueCalculationPart': return { k: 'v', v: `Effect${e.mEffectIndex}` };
    case '{f3cbe7b2}': return { k: 'ref', v: e.mSpellCalculationKey };
    default: return unknown(e);
  }
}
function calc(e) {
  if (e.__type === 'GameCalculationModified') return { parts: [{ k: 'ref', v: e.mModifiedGameCalculation }], mult: part(e.mMultiplier) };
  if (!e.mFormulaParts) return { parts: [unknown(e)] };
  return {
    parts: e.mFormulaParts.map(part),
    ...(e.mMultiplier ? { mult: part(e.mMultiplier) } : {}),
    ...(e.mRangedMultiplier ? { ranged: part(e.mRangedMultiplier) } : {}),
  };
}
export const calcs = (o) => Object.fromEntries(Object.entries(o ?? {}).filter(([k]) => k !== 'ChampRange').map(([k, v]) => [k, calc(v)]));

/** The shape of a mechanic without its numbers. A new patch that changes the shape needs a human look. */
export function signature(text, valueNames, calculations) {
  const shape = JSON.stringify(calculations, (k, v) => (typeof v === 'number' && k !== '0' ? '#' : v));
  const t = String(text ?? '').replace(/<[^>]+>/g, '').replace(/\d+(\.\d+)?/g, '#').replace(/\s+/g, ' ').trim();
  return createHash('sha256').update([t, [...valueNames].sort().join(), shape].join('|')).digest('hex').slice(0, 12);
}
/** Reads the English text table. Follows {{ key }} includes one level at a time, so a changed sub-text changes the signature too. */
export const textReader = (table) => function textOf(key, depth = 0) {
  const raw = table[String(key ?? '').toLowerCase()] ?? '';
  if (depth > 3) return raw;
  return raw.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, k) => textOf(k.replace(/@f1@/g, '0'), depth + 1) || k);
};
export const plain = (s) => String(s ?? '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
