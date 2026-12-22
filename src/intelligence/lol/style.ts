import { compareMeans, confidenceFor, mean, standardError, type AnalysisConfidence } from '../core/index.ts';
import { ANALYZERS } from './analyzers.ts';
import type { LolMatchValues, Unit } from './metric.ts';
import { text, type LolRecord, type Text } from './model.ts';

export interface StyleDimension {
  id: string;
  label: Text;
  unit: Unit;
  status: 'ok' | 'unavailable';
  /** Average in the metric's own unit. There is no 0 to 100 rating. */
  value: number | null;
  /** Range that holds the true average with about 95 % probability. */
  interval: [number, number] | null;
  sampleSize: number;
  minSample: number;
  confidence: AnalysisConfidence;
  formula: Text;
  source: Text;
  /** Last 10 matches against the 10 before them. */
  change: 'up' | 'down' | 'no_clear_change' | null;
}

const MIN = 10;
const TIMELINE = text('Match timeline events', 'Događaji iz timeline-a meča');
const FINAL = text('Final match statistics', 'Završna statistika meča');
const SAMPLES = text('Timeline samples, one per minute', 'Uzorci iz timeline-a, jedan po minuti');

const DIMENSIONS: { id: string; label: Text; metric: string | null; formula: Text; source: Text }[] = [
  { id: 'aggression', label: text('Aggression', 'Agresivnost'), metric: 'early_takedowns', source: TIMELINE, formula: text('Average kills and assists before 14:00.', 'Prosjek ubistava i asistencija prije 14:00.') },
  { id: 'risk', label: text('Risk tolerance', 'Sklonost riziku'), metric: 'deaths_forward', source: TIMELINE, formula: text('Average share of deaths on the enemy half of the map.', 'Prosječan udio smrti na protivničkoj polovini mape.') },
  { id: 'farming', label: text('Farming priority', 'Prioritet farme'), metric: 'cs_per_min', source: FINAL, formula: text('Average CS per minute.', 'Prosječan CS po minuti.') },
  { id: 'objectives', label: text('Objective priority', 'Prioritet objektiva'), metric: 'objective_participation', source: TIMELINE, formula: text("Average share of your team's epic monsters you are named in.", 'Prosječan udio objektiva tvog tima u kojima si imenovan.') },
  { id: 'teamfights', label: text('Team fights', 'Teamfightovi'), metric: 'teamfight_participation', source: TIMELINE, formula: text('Average share of major fights you are named in.', 'Prosječan udio većih borbi u kojima si imenovan.') },
  { id: 'duels', label: text('Duel preference', 'Sklonost duelima'), metric: 'solo_kills', source: TIMELINE, formula: text('Average share of your kills without an assist.', 'Prosječan udio tvojih ubistava bez asistencije.') },
  { id: 'early', label: text('Early game', 'Rani dio igre'), metric: 'gold_diff_15', source: SAMPLES, formula: text('Average gold difference to your direct opponent at 15:00.', 'Prosječna razlika u zlatu prema direktnom protivniku u 15:00.') },
  { id: 'mid', label: text('Mid game', 'Srednji dio igre'), metric: 'mid_gold_change', source: SAMPLES, formula: text('Average change of that difference from 15:00 to 25:00.', 'Prosječna promjena te razlike od 15:00 do 25:00.') },
  { id: 'late', label: text('Late game', 'Kasni dio igre'), metric: 'late_gold_change', source: SAMPLES, formula: text('Average change of that difference from 25:00 to 35:00. Only long matches count.', 'Prosječna promjena te razlike od 25:00 do 35:00. Računaju se samo dugi mečevi.') },
  { id: 'macro', label: text('Use of advantages', 'Korišćenje prednosti'), metric: 'kill_conversion', source: TIMELINE, formula: text('Average share of kills with you that are followed by an objective or building within 60 seconds. It is one part of macro play, not all of it.', 'Prosječan udio ubistava sa tobom poslije kojih u roku od 60 sekundi slijedi objektiv ili kula. To je jedan dio makro igre, ne cijela.') },
  { id: 'mechanics', label: text('Mechanical consistency', 'Mehanička stabilnost'), metric: null, source: text('Recording of the game', 'Snimak partije'), formula: text('Needs video: match data has no aim, spacing or missed abilities.', 'Potreban je video: podaci o meču nemaju preciznost, razmak ni promašene sposobnosti.') },
];

/** A share stays within 0 and 100, a count is never negative. */
const limit = (u: Unit, v: number): number => (u === 'percent' ? Math.min(100, Math.max(0, v)) : u.startsWith('signed_') ? v : Math.max(0, v));

/** Built from the newest 50 matches each time, so the profile follows the player. */
export function styleProfile(history: LolMatchValues[]): StyleDimension[] {
  const recent = [...history].sort((a, b) => (b.playedAt ?? 0) - (a.playedAt ?? 0)).slice(0, 50);
  return DIMENSIONS.map((d) => {
    const v = d.metric ? recent.map((m) => m.values[d.metric!]).filter((x): x is number => x !== undefined) : [];
    const base = { id: d.id, label: d.label, unit: d.metric ? ANALYZERS.get(d.metric)!.unit : ('count' as const), formula: d.formula, source: d.source, sampleSize: v.length, minSample: MIN, confidence: confidenceFor(v.length) };
    if (!d.metric || v.length < MIN) return { ...base, status: 'unavailable', value: null, interval: null, change: null };
    const avg = mean(v);
    const half = 2 * standardError(v);
    const c = v.length >= 20 ? compareMeans(v.slice(10, 20), v.slice(0, 10)) : null;
    return { ...base, status: 'ok', value: avg, interval: [limit(base.unit, avg - half), limit(base.unit, avg + half)], change: !c ? null : !c.clear ? 'no_clear_change' : c.diff > 0 ? 'up' : 'down' };
  });
}

/** 95 % Wilson interval: honest also for few matches. */
export function winRateInterval(wins: number, n: number): [number, number] {
  const z = 1.96;
  const p = wins / n;
  const d = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, mid - half) * 100, Math.min(1, mid + half) * 100];
}

export interface UsualPick { id: number; matches: number; of: number; wins: number; interval: [number, number] }

/** Own results per champion with at least 5 matches, most played first. */
export function championResults(history: LolMatchValues[]): UsualPick[] {
  const by = new Map<number, boolean[]>();
  const known = history.filter((h) => h.championId !== null && h.win !== null);
  for (const h of known) by.set(h.championId!, [...(by.get(h.championId!) ?? []), h.win!]);
  return [...by].filter(([, w]) => w.length >= 5).map(([id, w]) => { const wins = w.filter(Boolean).length; return { id, matches: w.length, of: known.length, wins, interval: winRateInterval(wins, w.length) }; }).sort((a, b) => b.matches - a.matches);
}

export interface BuildHabit { item: number; matches: number; of: number }

/**
 * Items the player ends the game with on one champion, from the matches stored in full (the newest
 * ones only). `completed` leaves out components and boots; from 3 matches on.
 */
export function buildHabits(records: LolRecord[], championId: number | null, completed: ReadonlySet<number> | null): BuildHabit[] {
  const mine = records.filter((r) => !r.remake).map((r) => r.participants.find((p) => p.id === r.me)!).filter((p) => p.championId !== null && p.championId === championId && p.items !== null);
  if (mine.length < 3 || !completed) return [];
  const n = new Map<number, number>();
  for (const p of mine) for (const i of new Set(p.items!)) if (completed.has(i)) n.set(i, (n.get(i) ?? 0) + 1);
  return [...n].map(([item, matches]) => ({ item, matches, of: mine.length })).sort((a, b) => b.matches - a.matches).slice(0, 6);
}
