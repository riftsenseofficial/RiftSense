import { compareMeans, mean, type AnalysisConfidence, confidenceFor } from '../core/index.ts';
import { ANALYZERS, analyzersFor } from './analyzers.ts';
import { earlier, formatValue, type MatchReport } from './analyze.ts';
import { MIN_BASELINE, type Evidence, type LolMatchValues, type MetricResult } from './metric.ts';
import { clock, text, type Text } from './model.ts';
import { championResults } from './style.ts';
import { signed } from './timeline.ts';

/**
 * Coaching texts from rules. No model writes here: every sentence is built from values and events of
 * the player's own matches, so it can always be traced back.
 */

export interface Priority {
  metric: MetricResult;
  /** Why it is in the list. */
  reason: Text;
}
export interface Goal {
  metric: string;
  comparison: 'at_least' | 'at_most';
  value: number;
  title: Text;
  /** Where the target comes from. */
  reason: Text;
}
export interface RepeatedMistake {
  metric: string;
  label: Text;
  matches: number;
  of: number;
  matchIds: string[];
}
export interface Coaching {
  /** Enough own matches to say "usual". */
  compared: boolean;
  summary: Text[];
  priorities: Priority[];
  positives: Priority[];
  repeated: RepeatedMistake[];
  goal: Goal | null;
  questions: QuestionId[];
}

/** Metrics that measure nearly the same thing: only one of them may take a place in the top three. */
const family = (id: string): string => (/_diff_1[05]$/.test(id) ? 'lane' : /^(dragon|baron|objective)_/.test(id) ? 'objectives' : id);

function best(list: MetricResult[], reason: (m: MetricResult) => Text): Priority[] {
  const seen = new Set<string>();
  const order = [...list].sort((a, b) => weight(b) - weight(a));
  return order.filter((m) => !seen.has(family(m.id)) && seen.add(family(m.id))).slice(0, 3).map((metric) => ({ metric, reason: reason(metric) }));
}
/** Counted facts before estimates, then the distance from the player's own normal. */
const weight = (m: MetricResult): number => (m.gap ?? 1) + (m.confidence.level === 'high' ? 1 : m.confidence.level === 'medium' ? 0.5 : 0) + (m.flagged ? 0.5 : 0);

const compared = (m: MetricResult): Text => {
  const v = formatValue(m.unit, m.value!);
  if (!m.baseline) return text(`${v} in this match.`, `${v} u ovom meču.`);
  const b = formatValue(m.unit, m.baseline.value);
  return text(`${v} in this match, ${b}: ${m.baseline.origin.en}.`, `${v} u ovom meču, ${b}: ${m.baseline.origin.sr}.`);
};

export function coach(report: MatchReport, history: LolMatchValues[]): Coaching {
  const past = earlier(history, report.values);
  const ok = report.metrics.filter((m) => m.status === 'ok');
  const priorities = best(ok.filter((m) => m.improvement !== null), compared);
  const taken = new Set(priorities.map((p) => family(p.metric.id)));
  const positives = best(ok.filter((m) => m.better !== null && !taken.has(family(m.id)) && (m.verdict === 'better' || (m.verdict === null && clearlyAhead(m)))), compared);
  const repeated = repeatedMistakes([report.values, ...past]);
  return { compared: past.length >= MIN_BASELINE, summary: summary(report, past.length), priorities, positives, repeated, goal: goalFor(priorities, repeated, past), questions: questionsFor(report) };
}

/** Without own matches to compare with, only a clear lead over the direct opponent counts as positive. */
const clearlyAhead = (m: MetricResult): boolean => (m.id.startsWith('gold_diff') && m.value! >= 800) || (m.id.startsWith('xp_diff') && m.value! >= 700) || (m.id.startsWith('cs_diff') && m.value! >= 15);

function summary(r: MatchReport, pastMatches: number): Text[] {
  const out: Text[] = [];
  if (r.win !== null) out.push(r.win ? text('Your team won.', 'Tvoj tim je pobijedio.') : text('Your team lost.', 'Tvoj tim je izgubio.'));
  const g15 = r.teamGold.find((g) => Math.abs(g.tMs - 900_000) <= 30_000);
  if (g15) out.push(text(`Team gold at ${clock(g15.tMs)}: ${signed(g15.diff)}.`, `Zlato tima u ${clock(g15.tMs)}: ${signed(g15.diff)}.`));
  const swing = r.story.filter((s) => s.kind === 'swing').sort((a, b) => swingSize(b.title.en) - swingSize(a.title.en))[0];
  if (swing) out.push(text(`The biggest change ended at ${clock(swing.tMs)}: ${swing.evidence[0]!.en}`, `Najveća promjena završila se u ${clock(swing.tMs)}: ${swing.evidence[0]!.sr}`));
  if (!r.story.length) out.push(text('There is no timeline, so only final statistics are compared.', 'Nema timeline-a, pa se poredi samo završna statistika.'));
  out.push(pastMatches >= MIN_BASELINE
    ? text(`Compared with ${Math.min(20, pastMatches)} of your earlier matches in this role.`, `Poređeno s tvojih ranijih mečeva na ovoj poziciji: ${Math.min(20, pastMatches)}.`)
    : text(`Only ${pastMatches} earlier matches in this role are analysed. From ${MIN_BASELINE} on, the coach compares you with yourself.`, `Analizirano je ranijih mečeva na ovoj poziciji: ${pastMatches}. Od ${MIN_BASELINE} pa dalje coach te poredi sa samim sobom.`));
  return out;
}
const swingSize = (s: string): number => Number(s.replace(/[^\d]/g, ''));

/** Flagged in at least 3 matches and 30 % of the last 20 where the value exists (10 needed). */
export function repeatedMistakes(matches: LolMatchValues[]): RepeatedMistake[] {
  const role = matches[0]?.role ?? null;
  const out = analyzersFor(role).filter((a) => a.flag).flatMap((a): RepeatedMistake[] => {
    const known = matches.filter((m) => m.values[a.id] !== undefined).slice(0, 20);
    const hit = known.filter((m) => a.flag!(m.values[a.id]!));
    return known.length >= 10 && hit.length >= 3 && hit.length / known.length >= 0.3 ? [{ metric: a.id, label: a.label, matches: hit.length, of: known.length, matchIds: hit.map((m) => m.matchId) }] : [];
  });
  const seen = new Set<string>();
  return out.sort((a, b) => b.matches / b.of - a.matches / a.of).filter((m) => !seen.has(family(m.metric)) && seen.add(family(m.metric))).slice(0, 3);
}

const quantile = (xs: number[], q: number): number => { const s = [...xs].sort((a, b) => a - b); return s[Math.round((s.length - 1) * q)]!; };

/** The first priority as a number the player has already reached in at least a quarter of their own matches. */
function goalFor(p: Priority[], repeated: RepeatedMistake[], past: LolMatchValues[]): Goal | null {
  const id = p[0]?.metric.id ?? repeated[0]?.metric;
  const a = id ? ANALYZERS.get(id) : undefined;
  if (!a?.better) return null;
  const own = past.slice(0, 20).map((m) => m.values[a.id]).filter((v): v is number => v !== undefined);
  const lower = a.better === 'lower';
  const comparison = lower ? 'at_most' : 'at_least';
  let value: number;
  let reason: Text;
  if (own.length >= MIN_BASELINE) {
    value = quantile(own, lower ? 0.25 : 0.75);
    const hit = own.filter((v) => (lower ? v <= value : v >= value)).length;
    reason = text(`You have already reached this in ${hit} of your last ${own.length} matches.`, `Ovo si već dostigao u ${hit} od svojih posljednjih ${own.length} mečeva.`);
  } else if (a.id === 'deaths_before_objectives' || a.unit.startsWith('signed_')) {
    value = 0;
    reason = text('A first target until there are enough of your own matches.', 'Prvi cilj dok ne bude dovoljno tvojih mečeva.');
  } else return null;
  const v = formatValue(a.unit, value);
  return { metric: a.id, comparison, value, reason, title: text(`${a.label.en}: ${lower ? 'at most' : 'at least'} ${v}, average over the next 5 matches`, `${a.label.sr}: ${lower ? 'najviše' : 'najmanje'} ${v}, prosjek u narednih 5 mečeva`) };
}

export interface GoalState { value: number | null; matches: number; needed: number; state: 'running' | 'met' | 'not_met' }
/** Counts the first five matches in the goal's role played after it was set. */
export function goalState(goal: { metric: string; comparison: 'at_least' | 'at_most'; value: number }, since: number, history: LolMatchValues[], role: LolMatchValues['role']): GoalState {
  const v = history.filter((h) => h.role === role && (h.playedAt ?? 0) > since && h.values[goal.metric] !== undefined).sort((a, b) => a.playedAt! - b.playedAt!).slice(0, 5).map((h) => h.values[goal.metric]!);
  if (!v.length) return { value: null, matches: 0, needed: 5, state: 'running' };
  const avg = mean(v);
  return { value: avg, matches: v.length, needed: 5, state: v.length < 5 ? 'running' : (goal.comparison === 'at_least' ? avg >= goal.value : avg <= goal.value) ? 'met' : 'not_met' };
}

// ------------------------------------------------------------------ questions

export const QUESTIONS = {
  why_lost: text('Why did I lose this game?', 'Zašto sam izgubio ovaj meč?'),
  lose_ahead: text('Why do I lose games when I am ahead?', 'Zašto gubim mečeve kad vodim?'),
  repeated: text('What are my three most repeated mistakes?', 'Koje su moje tri najčešće greške?'),
  champion: text('Which champion fits my playstyle?', 'Koji šampion odgovara mom stilu igre?'),
  improving: text('Am I improving?', 'Da li napredujem?'),
  improving_jungle: text('Am I improving my jungle efficiency?', 'Da li mi se popravlja efikasnost u džungli?'),
  objectives: text('Which decisions reduced my objective control?', 'Koje odluke su mi smanjile kontrolu objektiva?'),
  dying: text('Why am I dying before important fights?', 'Zašto umirem prije važnih borbi?'),
  practice: text('What should I practice in my next five games?', 'Šta da vježbam u narednih pet mečeva?'),
} satisfies Record<string, Text>;
export type QuestionId = keyof typeof QUESTIONS;

function questionsFor(r: MatchReport): QuestionId[] {
  const jungle = r.role === 'JUNGLE';
  return (Object.keys(QUESTIONS) as QuestionId[]).filter((q) => (q !== 'why_lost' || r.win === false) && (q !== 'improving' || !jungle) && (q !== 'improving_jungle' || jungle));
}

export interface Answer {
  /** "not_enough_data" says what is missing instead of guessing. */
  status: 'ok' | 'not_enough_data';
  lines: Text[];
  /** Moments of the open match. */
  evidence: Evidence[];
  /** Other matches the answer rests on. */
  matchIds: string[];
  confidence: AnalysisConfidence;
}

const TREND: Record<string, string[]> = { JUNGLE: ['jungle_cs_per_min', 'first_clear_cs', 'quiet_minutes'], UTILITY: ['vision_per_min', 'wards_before_objectives', 'deaths_per_10'], OTHER: ['cs_per_min', 'cs_diff_15', 'deaths_per_10'] };

/** `championName` turns an id into the name the app shows. */
export function answer(q: QuestionId, r: MatchReport, history: LolMatchValues[], championName: (id: number) => string): Answer {
  const c = coach(r, history);
  const all = [r.values, ...earlier(history, r.values)];
  const reply = (lines: Text[], evidence: Evidence[] = [], matchIds: string[] = [r.matchId], n = 1): Answer => ({ status: 'ok', lines, evidence, matchIds, confidence: n === 1 ? { level: 'low', sampleSize: 1, reasons: ['one match; the events show an order, not a proven cause'] } : confidenceFor(n) });
  const notEnough = (en: string, sr: string): Answer => ({ status: 'not_enough_data', lines: [text(en, sr)], evidence: [], matchIds: [], confidence: confidenceFor(0) });
  const metric = (id: string) => r.metrics.find((m) => m.id === id && m.status === 'ok');

  switch (q) {
    case 'why_lost': {
      if (r.win !== false) return notEnough('This match was not a loss, or the result is not known.', 'Ovaj meč nije poraz ili rezultat nije poznat.');
      if (!r.story.length) return notEnough('Without a timeline there is no order of events to explain the loss.', 'Bez timeline-a nema redoslijeda događaja koji bi objasnio poraz.');
      const bad = r.story.filter((s) => s.kind === 'swing' && s.good === false);
      const evidence: Evidence[] = bad.flatMap((s) => [{ tMs: s.tMs, text: s.evidence[0]! }, ...r.story.filter((e) => e.good === false && e.kind !== 'swing' && e.tMs <= s.tMs && s.tMs - e.tMs <= 200_000).slice(0, 5).map((e) => ({ tMs: e.tMs, text: e.title }))]);
      const lead = metric('lead_conversion');
      return reply([
        bad.length ? text(`Your team lost the most ground in ${bad.length} stretches, listed below with what happened in them.`, `Tvoj tim je najviše izgubio u sljedećem broju perioda: ${bad.length}. Ispod je šta se u njima desilo.`) : text('There was no single big gold swing: the gap grew slowly.', 'Nije bilo jedne velike promjene zlata: razlika je rasla polako.'),
        ...(lead ? [lead.explanation] : []),
        ...c.priorities.map((p) => text(`${p.metric.label.en}: ${p.reason.en}`, `${p.metric.label.sr}: ${p.reason.sr}`)),
        text('These are the measurable parts. A loss usually has more causes than the data shows.', 'Ovo su mjerljivi dijelovi. Poraz obično ima više uzroka nego što podaci pokazuju.'),
      ], evidence.sort((a, b) => a.tMs! - b.tMs!));
    }
    case 'lose_ahead': {
      const led = all.filter((m) => m.values.lead_conversion !== undefined && m.win !== null);
      const lost = led.filter((m) => !m.win);
      const won = led.filter((m) => m.win);
      if (led.length < 10 || lost.length < 3 || won.length < 3) return notEnough(`Needs 10 matches with a team lead of 1500 gold at 15:00, at least 3 won and 3 lost. Found: ${led.length}, ${won.length} won, ${lost.length} lost.`, `Potrebno je 10 mečeva u kojima tim vodi 1500 zlata u 15:00, najmanje 3 dobijena i 3 izgubljena. Nađeno: ${led.length}, dobijeno ${won.length}, izgubljeno ${lost.length}.`);
      const found = analyzersFor(r.role).filter((a) => a.better && a.id !== 'lead_conversion').flatMap((a) => {
        const pick = (ms: LolMatchValues[]) => ms.map((m) => m.values[a.id]).filter((v): v is number => v !== undefined);
        const [w, l] = [pick(won), pick(lost)];
        if (w.length < 3 || l.length < 3) return [];
        const d = compareMeans(w, l);
        return d.clear && d.diff > 0 === (a.better === 'lower') ? [{ a, w: mean(w), l: mean(l) }] : [];
      }).slice(0, 3);
      return reply([
        text(`You were ahead in ${led.length} matches and lost ${lost.length} of them.`, `Vodio si u ${led.length} mečeva i izgubio ${lost.length} od njih.`),
        ...(found.length ? found.map((f) => text(`${f.a.label.en}: ${formatValue(f.a.unit, f.l)} when you lost the lead, ${formatValue(f.a.unit, f.w)} when you kept it.`, `${f.a.label.sr}: ${formatValue(f.a.unit, f.l)} kad ste izgubili, ${formatValue(f.a.unit, f.w)} kad ste pobijedili.`)) : [text('None of your own numbers differs clearly between the two groups.', 'Nijedan tvoj broj se jasno ne razlikuje između te dvije grupe.')]),
      ], [], lost.map((m) => m.matchId), led.length);
    }
    case 'repeated':
      return c.repeated.length
        ? reply(c.repeated.map((m) => text(`${m.label.en}: in ${m.matches} of ${m.of} matches.`, `${m.label.sr}: u ${m.matches} od ${m.of} mečeva.`)), [], [...new Set(c.repeated.flatMap((m) => m.matchIds))], Math.min(...c.repeated.map((m) => m.of)))
        : notEnough(all.length < 10 ? `Needs 10 analysed matches in this role. Found: ${all.length}.` : 'No pattern appears in 30 % or more of your last 20 matches.', all.length < 10 ? `Potrebno je 10 analiziranih mečeva na ovoj poziciji. Nađeno: ${all.length}.` : 'Nijedan obrazac se ne ponavlja u 30 % ili više tvojih posljednjih 20 mečeva.');
    case 'champion': {
      const mine = championResults(all);
      if (!mine.length) return notEnough('Needs at least 5 analysed matches on one champion.', 'Potrebno je najmanje 5 analiziranih mečeva na jednom šampionu.');
      return reply([
        ...mine.slice(0, 3).map((m) => text(`${championName(m.id)}: ${m.wins} wins in ${m.matches} matches. The true win rate is probably between ${Math.round(m.interval[0])}% and ${Math.round(m.interval[1])}%.`, `${championName(m.id)}: ${m.wins} pobjeda u ${m.matches} mečeva. Stvarni procenat pobjeda je vjerovatno između ${Math.round(m.interval[0])}% i ${Math.round(m.interval[1])}%.`)),
        text('This is based only on champions you already play. There is no tested way yet to match a new champion to a playstyle.', 'Ovo se zasniva samo na šampionima koje već igraš. Još nema provjerenog načina da se novi šampion spoji sa stilom igre.'),
      ], [], all.map((m) => m.matchId), mine[0]!.matches);
    }
    case 'improving':
    case 'improving_jungle': {
      const keys = TREND[r.role ?? ''] ?? TREND.OTHER!;
      const lines = keys.flatMap((id) => {
        const a = ANALYZERS.get(id)!;
        const v = all.map((m) => m.values[id]).filter((x): x is number => x !== undefined);
        if (v.length < 20) return [];
        const [now, before] = [v.slice(0, 10), v.slice(10, 20)];
        const d = compareMeans(before, now);
        const word = !d.clear ? text('no clear change', 'nema jasne promjene') : d.diff > 0 === (a.better === 'higher') ? text('better', 'bolje') : text('worse', 'lošije');
        return [text(`${a.label.en}: ${formatValue(a.unit, mean(before))} in the 10 matches before, ${formatValue(a.unit, mean(now))} in the last 10: ${word.en}.`, `${a.label.sr}: ${formatValue(a.unit, mean(before))} u prethodnih 10 mečeva, ${formatValue(a.unit, mean(now))} u posljednjih 10: ${word.sr}.`)];
      });
      return lines.length ? reply(lines, [], all.slice(0, 20).map((m) => m.matchId), 20) : notEnough(`Needs 20 analysed matches in this role. Found: ${all.length}.`, `Potrebno je 20 analiziranih mečeva na ovoj poziciji. Nađeno: ${all.length}.`);
    }
    case 'objectives': {
      const part = metric('objective_participation');
      const dead = metric('deaths_before_objectives');
      if (!dead) return notEnough('The timeline of this match is not available.', 'Timeline ovog meča nije dostupan.');
      const absent = part?.evidence.filter((e) => e.text.en.includes('without you')) ?? [];
      return reply([dead.explanation, ...(part ? [part.explanation] : []), text('Why you were elsewhere is not recorded.', 'Zašto si bio na drugom mjestu, to se ne bilježi.')], [...dead.evidence, ...absent].sort((a, b) => a.tMs! - b.tMs!));
    }
    case 'dying': {
      if (!r.story.length) return notEnough('The timeline of this match is not available.', 'Timeline ovog meča nije dostupan.');
      const important = r.story.filter((s) => s.kind === 'fight' || (s.kind === 'objective' && s.good === false));
      const hits = r.story.filter((s) => s.kind === 'death').flatMap((d) => { const f = important.find((x) => x.tMs > d.tMs && x.tMs - d.tMs <= 60_000); return f ? [{ d, f }] : []; });
      if (!hits.length) return reply([text('In this match none of your deaths came in the minute before a team fight or an enemy objective.', 'U ovom meču nijedna tvoja smrt nije bila u minuti prije teamfighta ili protivničkog objektiva.')]);
      return reply([
        text(`It happened ${hits.length} times in this match.`, `U ovom meču se desilo ${hits.length} puta.`),
        ...hits.map(({ d, f }) => text(`${clock(d.tMs)}: ${d.evidence[0]!.en} ${d.evidence[1]!.en} Then at ${clock(f.tMs)}: ${f.title.en}.`, `${clock(d.tMs)}: ${d.evidence[0]!.sr} ${d.evidence[1]!.sr} Zatim u ${clock(f.tMs)}: ${f.title.sr}.`)),
      ], hits.map(({ d }) => ({ tMs: d.tMs, text: d.title })));
    }
    case 'practice':
      return c.goal
        ? reply([c.goal.title, c.goal.reason, ...(ANALYZERS.get(c.goal.metric)?.improvement ? [ANALYZERS.get(c.goal.metric)!.improvement!] : [])], c.priorities[0]?.metric.evidence ?? [])
        : notEnough('Nothing stands out from your usual play in this match. Analyse a few more matches first.', 'Ništa u ovom meču ne odstupa od tvoje uobičajene igre. Analiziraj prvo još nekoliko mečeva.');
  }
}
