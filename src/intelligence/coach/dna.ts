import { compareMeans, confidenceFor, mean, standardError, type AnalysisConfidence } from '../core/index.ts';
import { ANALYZERS, championResults, styleProfile, text, winRateInterval, type LolMatchValues, type Text } from '../lol/index.ts';
import { report, wilson, type TftMatch } from '../tft/index.ts';
import type { Facts, LolFacts, TftFacts } from './facts.ts';
import { measureOf, points } from './measure.ts';
import { patterns } from './patterns.ts';

/**
 * The player's profile: one row per question, each with its formula, sample and range. There is no
 * overall rating and no 0 to 100 score, because nothing exists to calibrate one against.
 */
export interface DnaRow {
  id: string; label: Text;
  status: 'ok' | 'not_enough' | 'needs_recording';
  /** Ready to show; null without enough data. */
  value: Text | null;
  /** The number behind it, when there is a single one. */
  raw: number | null;
  range: Text | null;
  sample: number; needed: number;
  confidence: AnalysisConfidence;
  formula: Text;
  change: 'better' | 'worse' | 'up' | 'down' | 'no_clear_change' | null;
  /** Champion ids or trait ids to show next to the value. */
  champions?: number[]; traits?: string[]; items?: number[];
}

const MIN = 10;
const same = (s: string): Text => text(s, s);
const REC = text('Needs a recording: match data has no positions.', 'Treba snimak: podaci o meču nemaju pozicije.');
const rangeText = (a: string, b: string): Text => text(`probably between ${a} and ${b}`, `vjerovatno između ${a} i ${b}`);
const none = (id: string, label: Text, formula: Text, sample: number, needed = MIN, status: DnaRow['status'] = 'not_enough'): DnaRow => ({ id, label, status, value: null, raw: null, range: null, sample, needed, confidence: confidenceFor(sample), formula, change: null });

/** Average of one measure with its range and the change of the newest 10 against the 10 before. */
function averageRow(f: Facts, id: string, metric: string, label: Text, formula: Text, keep: (role: string | null) => boolean = () => true): DnaRow {
  const v = points(f, metric).filter((p) => keep(p.role)).slice(0, 50).map((p) => p.value), m = measureOf(metric)!;
  if (v.length < MIN) return none(id, label, formula, v.length);
  const avg = mean(v), half = 2 * standardError(v), c = v.length >= 20 ? compareMeans(v.slice(10, 20), v.slice(0, 10)) : null;
  const low = metric.startsWith('tft_') || ['count', 'percent', 'cs', 'per_min', 'time', 'gold', 'xp'].includes(ANALYZERS.get(metric)?.unit ?? '') ? Math.max(0, avg - half) : avg - half;
  const cap = ANALYZERS.get(metric)?.unit === 'percent' ? 100 : Infinity;
  return {
    id, label, status: 'ok', value: same(m.format(avg)), raw: avg, range: rangeText(m.format(low), m.format(Math.min(cap, avg + half))), sample: v.length, needed: MIN, confidence: confidenceFor(v.length), formula,
    change: !c ? null : !c.clear ? 'no_clear_change' : m.better ? (c.diff > 0 === (m.better === 'higher') ? 'better' : 'worse') : c.diff > 0 ? 'up' : 'down',
  };
}
function rateRow(id: string, label: Text, formula: Text, hits: number, n: number, needed = MIN): DnaRow {
  if (n < needed) return none(id, label, formula, n, needed);
  const w = wilson(hits, n), p = (x: number) => `${Math.round(x * 100)}%`;
  return { ...none(id, label, formula, n, needed), status: 'ok', raw: hits / n, value: text(`${p(hits / n)} (${hits} of ${n})`, `${p(hits / n)} (${hits} od ${n})`), range: rangeText(p(w.low), p(w.high)) };
}

// ------------------------------------------------------------------ builds

export interface BuildUse { items: number[]; matches: number; of: number; wins: number; interval: [number, number] }
/** Pairs of finished items on one champion, from the final results of all saved matches. */
export function builds(f: LolFacts, championId: number, role: LolMatchValues['role'] = null): BuildUse[] {
  const mine = f.summaries.flatMap((m) => {
    const done = f.completed?.(m.patch.patch);
    return done && m.stats.game === 'lol' && m.stats.championId === championId && m.stats.items && m.result && (role === null || m.stats.role === role) ? [{ win: m.result === 'win', items: [...new Set(m.stats.items.filter((i) => done.has(i)))].sort((a, b) => a - b) }] : [];
  }).slice(0, 50);
  const by = new Map<string, boolean[]>();
  for (const m of mine) for (let i = 0; i < m.items.length; i++) for (let j = i + 1; j < m.items.length; j++) { const k = `${m.items[i]},${m.items[j]}`; by.set(k, [...(by.get(k) ?? []), m.win]); }
  return [...by].map(([k, w]) => { const wins = w.filter(Boolean).length; return { items: k.split(',').map(Number), matches: w.length, of: mine.length, wins, interval: winRateInterval(wins, w.length) }; }).filter((b) => b.matches >= 3).sort((a, b) => b.matches - a.matches || b.wins - a.wins).slice(0, 5);
}

// ------------------------------------------------------------------ League of Legends

const ROLE: Record<string, Text> = { TOP: same('Top'), JUNGLE: same('Jungle'), MIDDLE: same('Mid'), BOTTOM: same('Bot'), UTILITY: same('Support') };
export const roleName = (r: string | null): Text => (r ? ROLE[r] ?? same(r) : text('All roles', 'Sve pozicije'));

/** Marked by a rule that is about a choice, not about how the game went. */
const SLIPS: Record<string, (v: number) => boolean> = { deaths_before_objectives: (v) => v >= 1, invasion_outcome: (v) => v < 0, small_recalls: (v) => v >= 2, quiet_minutes: (v) => v >= 4 };

function lolDna(f: LolFacts): DnaRow[] {
  const recent = f.all.slice(0, 50), roles = recent.filter((v) => v.role), out: DnaRow[] = [];
  const count = new Map<string, number>();
  for (const v of roles) count.set(v.role!, (count.get(v.role!) ?? 0) + 1);
  const R = text('Share of your last 50 analysed matches in each role.', 'Udio tvojih posljednjih 50 analiziranih mečeva na svakoj poziciji.');
  const top = [...count].sort((a, b) => b[1] - a[1]).slice(0, 2), names = (k: 'en' | 'sr') => top.map(([r, n]) => `${roleName(r)[k]} ${Math.round((n / roles.length) * 100)}%`).join(', ');
  out.push(roles.length < MIN ? none('roles', text('Primary roles', 'Glavne pozicije'), R, roles.length) : { ...none('roles', text('Primary roles', 'Glavne pozicije'), R, roles.length), status: 'ok', value: text(names('en'), names('sr')) });

  const mine = f.values.slice(0, 50), pool = new Set(mine.map((v) => v.championId).filter((x) => x !== null)), P = text('Different champions in your last 50 matches in this role, and your results on those with 5 or more matches.', 'Različiti šampioni u tvojih posljednjih 50 mečeva na ovoj poziciji i rezultati na onima sa 5 ili više mečeva.');
  out.push(mine.length < MIN ? none('pool', text('Champion pool', 'Champion pool'), P, mine.length) : { ...none('pool', text('Champion pool', 'Champion pool'), P, mine.length), status: 'ok', raw: pool.size, value: text(`${pool.size} champions`, `Šampiona: ${pool.size}`), champions: championResults(mine).slice(0, 5).map((c) => c.id) });

  const main = championResults(mine)[0], b = main ? builds(f, main.id, f.role) : [], B = text('The pair of finished items you most often end with on your most played champion. Needs 3 matches with the same pair.', 'Par gotovih itema sa kojim najčešće završavaš na najigranijem šampionu. Potrebna su 3 meča sa istim parom.');
  out.push(!b[0] ? none('builds', text('Preferred build', 'Omiljeni build'), B, 0, 3) : { ...none('builds', text('Preferred build', 'Omiljeni build'), B, b[0].of, 3), status: 'ok', value: text(`In ${b[0].matches} of ${b[0].of} matches, ${b[0].wins} won`, `U ${b[0].matches} od ${b[0].of} mečeva, ${b[0].wins} dobijeno`), items: b[0].items, champions: [main!.id] });

  const style = new Map(styleProfile(f.values).map((d) => [d.id, d]));
  const fromStyle = (id: string, dim: string, label: Text) => { const d = style.get(dim)!, metric = { early: 'gold_diff_15', mid: 'mid_gold_change', late: 'late_gold_change', aggression: 'early_takedowns', farming: 'cs_per_min', risk: 'deaths_forward' }[dim]!; return averageRow(f, id, metric, label, d.formula, (r) => r === f.role); };
  out.push(
    fromStyle('early', 'early', text('Early game', 'Rani dio igre')), fromStyle('mid', 'mid', text('Mid game', 'Srednji dio igre')), fromStyle('late', 'late', text('Late game', 'Kasni dio igre')),
    fromStyle('aggression', 'aggression', text('Aggression', 'Agresivnost')), fromStyle('farming', 'farming', text('Farming efficiency', 'Efikasnost farme')),
    averageRow(f, 'objectives', f.role === 'JUNGLE' ? 'objective_control' : 'objective_participation', text('Objective control', 'Kontrola objektiva'), f.role === 'JUNGLE' ? text("Average share of the match's epic monsters that went to your team.", 'Prosječan udio objektiva u meču koje je uzeo tvoj tim.') : text("Average share of your team's epic monsters you are named in.", 'Prosječan udio objektiva tvog tima u kojima si imenovan.'), (r) => r === f.role),
  );
  const judged = f.values.slice(0, 20).filter((v) => v.values.deaths_before_objectives !== undefined), clean = judged.filter((v) => Object.entries(SLIPS).every(([k, bad]) => v.values[k] === undefined || !bad(v.values[k]!)));
  out.push(rateRow('consistency', text('Decision consistency', 'Dosljednost odluka'), text('Share of your last 20 matches with a timeline in which no choice was marked: no death before an objective, no losing invasion, fewer than 2 small recalls and fewer than 4 quiet minutes.', 'Udio tvojih posljednjih 20 mečeva sa timeline-om u kojima nijedan izbor nije označen: bez smrti prije objektiva, bez gubitničke invazije, manje od 2 mala recalla i manje od 4 tihe minute.'), clean.length, judged.length));
  out.push(fromStyle('risk', 'risk', text('Risk management', 'Upravljanje rizikom')));
  out.push(averageRow(f, 'teamfights', 'teamfight_survival', text('Team fight performance', 'Teamfightovi'), text('Average share of the major fights you are named in that you survive.', 'Prosječan udio većih borbi u kojima si imenovan, a koje preživiš.'), (r) => r === f.role));
  const led = f.values.filter((v) => v.values.lead_conversion !== undefined && v.win !== null).slice(0, 50);
  out.push(rateRow('leads', text('Lead conversion', 'Pretvaranje prednosti'), text('Share of matches won when your team led by 1500 gold or more at 15:00.', 'Udio dobijenih mečeva u kojima je tvoj tim u 15:00 vodio 1500 zlata ili više.'), led.filter((v) => v.win).length, led.length));
  return out;
}

// ------------------------------------------------------------------ Teamfight Tactics

/** The active trait with the most units on the final board: what the player would call the comp. */
export function mainTrait(m: TftMatch): string | null {
  const t = m.stats.traits?.filter((x) => (x.tier ?? 0) > 0 && (x.units ?? 0) >= 2).sort((a, b) => (b.units ?? 0) - (a.units ?? 0) || a.traitId.localeCompare(b.traitId));
  return t?.[0]?.traitId ?? null;
}
export interface CompUse { traitId: string; matches: number; of: number; placement: number; top4: { value: number; low: number; high: number } }
export function comps(f: TftFacts): CompUse[] {
  const by = new Map<string, number[]>(), known = f.matches.slice(0, 50).filter((m) => m.stats.placement !== null && mainTrait(m) !== null);
  for (const m of known) by.set(mainTrait(m)!, [...(by.get(mainTrait(m)!) ?? []), m.stats.placement!]);
  return [...by].map(([traitId, p]) => { const n = p.filter((x) => x <= 4).length; return { traitId, matches: p.length, of: known.length, placement: mean(p), top4: { value: n / p.length, ...wilson(n, p.length) } }; }).sort((a, b) => b.matches - a.matches || a.placement - b.placement);
}

function tftDna(f: TftFacts): DnaRow[] {
  const ms = f.matches.slice(0, 50), r = report(ms), c = comps(f), used = c.reduce((s, x) => s + x.matches, 0), out: DnaRow[] = [];
  const C = text('The active trait with the most units on your final board, over your last 50 matches of this set and queue.', 'Aktivni trait sa najviše jedinica na završnoj tabli, kroz tvojih posljednjih 50 mečeva ovog seta i queuea.');
  out.push(used < MIN ? none('comps', text('Composition preferences', 'Omiljene kompozicije'), C, used) : { ...none('comps', text('Composition preferences', 'Omiljene kompozicije'), C, used), status: 'ok', value: text(`Most often in ${c[0]!.matches} of ${used} matches`, `Najčešća u ${c[0]!.matches} od ${used} mečeva`), traits: c.slice(0, 3).map((x) => x.traitId) });
  out.push(averageRow(f, 'economy', 'tft_gold_left', text('Economy management', 'Upravljanje ekonomijom'), text('Average gold left when you are eliminated. It is the only economy number in the official data; round logs add the rest.', 'Prosječno zlato kad ispadneš. To je jedini broj o ekonomiji u zvaničnim podacima, ostalo dodaju zapisi rundi.')));
  out.push(averageRow(f, 'placement', 'tft_placement', text('Average place', 'Prosječno mjesto'), text('Average place of your last 50 matches of this set and queue.', 'Prosječno mjesto tvojih posljednjih 50 mečeva ovog seta i queuea.')));
  out.push(rateRow('top4', text('Top 4 conversion', 'Top 4'), text('Share of matches finished in the top four.', 'Udio mečeva završenih među prva četiri.'), Math.round((r.top4?.value ?? 0) * r.placed), r.placed));
  const four = ms.filter((m) => m.stats.placement !== null && m.stats.placement <= 4);
  out.push(rateRow('first', text('First place conversion', 'Prva mjesta'), text('Share of your top four finishes that are a first place.', 'Udio tvojih top 4 završetaka koji su prvo mjesto.'), four.filter((m) => m.stats.placement === 1).length, four.length));
  out.push(averageRow(f, 'leveling', 'tft_final_level', text('Leveling tendencies', 'Navike u levelovanju'), text('Average level at the end of the match. When you level is only known from round logs.', 'Prosječan nivo na kraju meča. Kad dižeš nivo poznato je samo iz zapisa rundi.')));
  out.push(averageRow(f, 'items', 'tft_items', text('Itemization', 'Itemizacija'), text('Average number of finished items on your final board.', 'Prosječan broj gotovih itema na završnoj tabli.')));
  out.push(none('positioning', text('Positioning', 'Pozicioniranje'), REC, 0, MIN, 'needs_recording'));
  // Effective number of compositions: 1 when always the same, n when n are played equally often.
  const eff = used ? 1 / c.reduce((s, x) => s + (x.matches / used) ** 2, 0) : 0, F = text('Effective number of main traits: 1 when you always play the same one, 5 when you play five equally often.', 'Efektivan broj glavnih traitova: 1 kad uvijek igraš isti, 5 kad pet igraš podjednako često.');
  out.push(used < MIN ? none('flexibility', text('Flexibility', 'Fleksibilnost'), F, used) : { ...none('flexibility', text('Flexibility', 'Fleksibilnost'), F, used), status: 'ok', raw: eff, value: same(eff.toFixed(1)) });
  out.push(averageRow(f, 'reroll', 'tft_three_stars', text('Reroll tendencies', 'Sklonost rerollu'), text('Average number of three-star units on your final board. Rerolls themselves are only known from round logs.', 'Prosječan broj jedinica sa tri zvjezdice na završnoj tabli. Sami rerollovi su poznati samo iz zapisa rundi.')));
  out.push(averageRow(f, 'health', 'tft_health_stage4', text('Health preservation', 'Čuvanje healtha'), text('Average health at your first logged round of stage 4. Needs round logs or read recordings.', 'Prosječan health u prvoj zapisanoj rundi stagea 4. Trebaju zapisi rundi ili pročitani snimci.')));
  return out;
}

export const playerDna = (f: Facts): DnaRow[] => (f.game === 'lol' ? lolDna(f) : tftDna(f));

/** The pattern to work on first: often enough, then the most frequent. */
export const biggest = (f: Facts) => patterns(f).find((p) => p.status === 'pattern') ?? null;
