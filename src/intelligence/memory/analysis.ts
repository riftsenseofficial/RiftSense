import {
  MIN_CONCLUSION_MATCHES, compareMeans, confidenceFor, mean, stableId, standardError,
  type AnalysisConfidence, type CoachingEvidence, type CoachingInsight, type GameId, type LolStats, type MatchSummary, type MatchTimeline, type PlayerProgress, type Producer,
} from '../core/index.ts';
import { METRICS, values, type Metric } from './metrics.ts';
import type { Observation } from './schema.ts';

export const ANALYSIS_VERSION = 'memory-rules@1';
const PRODUCER: Producer = { kind: 'rules', name: 'riftsense-memory', version: '1' };

export interface Benchmark {
  value: number;
  /** Where the number comes from, shown to the user. */
  origin: string;
  /** An estimate rather than a measured average: such a comparison never gets high confidence. */
  approximate: boolean;
}
/** null = nothing to compare with, then no strength or weakness is stated. */
export type BenchmarkProvider = (metricId: string, game: GameId, role: LolStats['role']) => Benchmark | null;

export interface AnalysisInput {
  game: GameId;
  playerId: string;
  /** The window, newest first, only matches that count. */
  matches: MatchSummary[];
  timelines: MatchTimeline[];
  /** Names the window in ids: the same question twice gives the same ids. */
  windowKey: string;
  now: number;
  benchmark?: BenchmarkProvider;
}

const round = (n: number): number => Math.round(n * 100) / 100;
const ids = (ms: MatchSummary[]): string[] => ms.slice(0, 100).map((m) => m.identity.matchId);
/** One patch for all, or null. */
const onlyPatch = (ms: MatchSummary[]): string | null => (new Set(ms.map((m) => m.patch.patch)).size === 1 ? ms[0]!.patch.patch : null);

export function observe(game: GameId, matches: MatchSummary[]): Observation[] {
  return METRICS.filter((m) => m.game === game).flatMap((m) => {
    const v = values(m, matches);
    return v.length ? [{ metric: m.id, value: round(mean(v)), sampleSize: v.length }] : [];
  });
}

/** Everything inferred from a window. Below 10 usable matches a rule says nothing at all. */
export function conclude(input: AnalysisInput): CoachingInsight[] {
  return [...againstBenchmark(input), ...repeatedMistakes(input), ...preferences(input), ...playstyle(input)];
}

function insight(
  i: AnalysisInput,
  type: CoachingInsight['type'],
  name: string,
  title: string,
  explanation: string,
  used: MatchSummary[],
  confidence: AnalysisConfidence,
  evidence: Partial<CoachingEvidence>[],
): CoachingInsight {
  const topic = `${type}:${i.game}:${name}`;
  return {
    id: stableId('insight', i.playerId, topic, i.windowKey),
    kind: 'coaching_insight', type, topic, title, explanation,
    game: i.game, playerId: i.playerId, matchId: null, patch: onlyPatch(used), createdAt: i.now,
    confidence, analysisVersion: ANALYSIS_VERSION, producer: PRODUCER,
    evidence: evidence.map((e) => ({ source: 'derived', matchIds: ids(used), metric: null, value: null, reference: null, tMs: null, note: null, ...e })),
  };
}

// ------------------------------------------------------------------ strengths and weaknesses

function againstBenchmark(i: AnalysisInput): CoachingInsight[] {
  if (!i.benchmark) return [];
  const groups = new Map<LolStats['role'], MatchSummary[]>();
  for (const m of i.matches) {
    // Farm and vision depend on the role: a LoL match without a role has nothing to compare with.
    if (m.stats.game === 'lol' && m.stats.role === null) continue;
    const role = m.stats.game === 'lol' ? m.stats.role : null;
    groups.set(role, [...(groups.get(role) ?? []), m]);
  }
  const out: CoachingInsight[] = [];
  for (const [role, group] of groups) {
    for (const m of METRICS) {
      if (m.game !== i.game || !m.better) continue;
      const ref = i.benchmark(m.id, i.game, role);
      const used = group.filter((x) => m.of(x) !== null);
      if (!ref || used.length < MIN_CONCLUSION_MATCHES) continue;
      const v = values(m, used);
      const diff = mean(v) - ref.value;
      // Has to be outside the player's own spread and at least 10% away to be worth saying.
      if (Math.abs(diff) <= Math.max(2 * standardError(v), Math.abs(ref.value) * 0.1)) continue;
      const good = diff > 0 === (m.better === 'higher');
      const where = role ? ` as ${role}` : '';
      out.push(insight(i, good ? 'strength' : 'weakness', `${role ?? 'ALL'}:${m.id}`,
        `${good ? 'Strong' : 'Weak'} ${m.label}${where}`,
        `In ${v.length} matches${where} your ${m.label} was ${round(mean(v))}, compared with ${round(ref.value)} (${ref.origin}).`,
        used, confidenceFor(v.length, ref.approximate ? { level: 'medium', reason: 'the reference is an approximation' } : undefined),
        [{ metric: m.id, value: round(mean(v)), reference: { value: round(ref.value), origin: ref.origin } }]));
    }
  }
  return out;
}

// ------------------------------------------------------------------ repeated mistakes

interface MistakeRule {
  name: string;
  game: GameId;
  title: string;
  what: string;
  /** true / false, or null when this match cannot tell. */
  happened(m: MatchSummary, t: MatchTimeline | undefined): boolean | null;
}

const minutes = (m: MatchSummary): number | null => (m.durationSec === null ? null : m.durationSec / 60);
const lolRule = (f: (s: LolStats, min: number) => boolean | null) => (m: MatchSummary): boolean | null => {
  const min = minutes(m);
  return m.stats.game === 'lol' && min !== null && min >= 15 ? f(m.stats, min) : null;
};

/** Thresholds are RiftSense's own review triggers, not measured averages. */
const RULES: MistakeRule[] = [
  { name: 'many_deaths', game: 'lol', title: 'Many deaths', what: 'had 2.5 or more deaths per 10 minutes', happened: lolRule((s, min) => (s.deaths === null ? null : (s.deaths / min) * 10 >= 2.5)) },
  { name: 'low_farm', game: 'lol', title: 'Low farm', what: 'had under 5 CS per minute in a lane role', happened: lolRule((s, min) => (s.cs === null || s.role === null || s.role === 'UTILITY' || s.role === 'JUNGLE' ? null : s.cs / min < 5)) },
  { name: 'low_vision', game: 'lol', title: 'Little vision', what: 'had a low vision score for the role', happened: lolRule((s, min) => (s.visionScore === null || s.role === null ? null : s.visionScore / min < (s.role === 'UTILITY' ? 1.2 : 0.5))) },
  { name: 'death_before_objective', game: 'lol', title: 'Deaths just before enemy objectives', what: 'had a death in the 60 seconds before the enemy took a dragon, Herald or Baron', happened: (_m, t) => (t?.events.length ? deathsBeforeObjectives(t) > 0 : null) },
  {
    name: 'gold_left_bottom4', game: 'tft', title: 'Unspent gold in bottom-four games', what: 'ended in the bottom four with 20 or more gold left',
    happened: (m) => (m.stats.game !== 'tft' || m.stats.placement === null || m.stats.goldLeft === null ? null : m.stats.placement > 4 && m.stats.goldLeft >= 20),
  },
];

export function deathsBeforeObjectives(t: MatchTimeline): number {
  const deaths = t.events.filter((e) => e.kind === 'kill' && e.involvement === 'victim');
  const lost = t.events.filter((e) => e.kind === 'monster' && e.side === 'enemy' && ['DRAGON', 'BARON_NASHOR', 'RIFTHERALD'].includes(e.detail ?? ''));
  return deaths.filter((d) => lost.some((o) => o.tMs >= d.tMs && o.tMs - d.tMs <= 60_000)).length;
}

function repeatedMistakes(i: AnalysisInput): CoachingInsight[] {
  const timeline = new Map(i.timelines.map((t) => [t.matchId, t]));
  const recent = i.matches.slice(0, 20);
  return RULES.filter((r) => r.game === i.game).flatMap((r) => {
    const checked = recent.map((m) => ({ m, hit: r.happened(m, timeline.get(m.identity.matchId)) })).filter((x) => x.hit !== null);
    const hits = checked.filter((x) => x.hit).map((x) => x.m);
    if (checked.length < MIN_CONCLUSION_MATCHES || hits.length < 3 || hits.length / checked.length < 0.3) return [];
    return [insight(i, 'repeated_mistake', r.name, r.title,
      `${hits.length} of the last ${checked.length} matches that can be checked ${r.what}. This is a pattern worth reviewing; the stats alone do not show the cause.`,
      checked.map((x) => x.m), confidenceFor(checked.length, { level: 'medium', reason: 'the threshold is a review trigger, not a measured average' }),
      [{ matchIds: ids(hits), metric: r.name, value: hits.length, note: `${hits.length} of ${checked.length} matches` }])];
  });
}

// ------------------------------------------------------------------ preferences and playstyle

function mostCommon(matches: MatchSummary[], keysOf: (m: MatchSummary) => string[] | null): { key: string; with: MatchSummary[]; known: MatchSummary[] } | null {
  const known: MatchSummary[] = [];
  const by = new Map<string, MatchSummary[]>();
  for (const m of matches) {
    const keys = keysOf(m);
    if (!keys) continue;
    known.push(m);
    for (const k of new Set(keys)) by.set(k, [...(by.get(k) ?? []), m]);
  }
  const top = [...by].sort((a, b) => b[1].length - a[1].length)[0];
  return top ? { key: top[0], with: top[1], known } : null;
}

const lolKey = (f: (s: LolStats) => string[] | null) => (m: MatchSummary) => (m.stats.game === 'lol' ? f(m.stats) : null);

function preferences(i: AnalysisInput): CoachingInsight[] {
  const out: CoachingInsight[] = [];
  const say = (name: string, title: string, minShare: number, from: MatchSummary[], keysOf: (m: MatchSummary) => string[] | null, noun: string) => {
    const c = mostCommon(from, keysOf);
    if (!c || c.known.length < MIN_CONCLUSION_MATCHES || c.with.length / c.known.length < minShare) return;
    out.push(insight(i, 'preference', `${name}:${c.key}`, title, `${noun} ${c.key} in ${c.with.length} of ${c.known.length} matches.`, c.known, confidenceFor(c.known.length),
      [{ matchIds: ids(c.with), metric: name, value: round(c.with.length / c.known.length), note: c.key }]));
  };
  if (i.game === 'tft') {
    say('composition', 'Often plays this trait pair', 0.3, i.matches, (m) => (m.stats.game === 'tft' && m.stats.traits ? traitPairs(m.stats.traits) : null), 'Active trait pair');
    return out;
  }
  say('role', 'Most played role', 0.4, i.matches, lolKey((s) => (s.role ? [s.role] : null)), 'Role');
  const champion = lolKey((s) => (s.championId ? [String(s.championId)] : null));
  say('champion', 'Most played champion', 0.3, i.matches, champion, 'Champion id');
  const main = mostCommon(i.matches, champion);
  if (main) say(`build:${main.key}`, 'Usual item on the most played champion', 0.5, main.with, lolKey((s) => s.items?.map(String) ?? null), 'Final item id');
  return out;
}

function traitPairs(traits: { traitId: string; units: number | null; tier: number | null }[]): string[] {
  // The two active traits with the most units: single-unit and inactive traits describe no plan.
  const active = traits.filter((t) => (t.tier ?? 0) > 0 && (t.units ?? 0) > 1).sort((a, b) => b.units! - a.units! || a.traitId.localeCompare(b.traitId));
  return active.length < 2 ? [] : [[active[0]!.traitId, active[1]!.traitId].sort().join(' + ')];
}

function playstyle(i: AnalysisInput): CoachingInsight[] {
  const kp = METRICS.find((m) => m.id === 'kill_participation')!;
  const used = i.matches.filter((m) => kp.of(m) !== null);
  const v = values(kp, used);
  if (v.length < MIN_CONCLUSION_MATCHES) return [];
  const avg = mean(v);
  const style = avg >= 0.6 ? 'fights_with_team' : avg <= 0.4 ? 'plays_apart_from_team' : null;
  if (!style) return [];
  return [insight(i, 'playstyle', style, style === 'fights_with_team' ? 'Usually part of the team\'s kills' : 'Often away from the team\'s kills',
    `Kill participation was ${Math.round(avg * 100)}% over ${v.length} matches. This describes a style; it is neither good nor bad.`,
    used, confidenceFor(v.length, { level: 'low', reason: 'the limits (40% and 60%) are chosen by RiftSense' }), [{ metric: kp.id, value: round(avg) }])];
}

// ------------------------------------------------------------------ progress

/** Last 10 matches against the 10 before them, for every metric with a good direction. */
export function progress(i: AnalysisInput): PlayerProgress[] {
  return METRICS.filter((m): m is Metric & { better: 'higher' | 'lower' } => m.game === i.game && m.better !== null).flatMap((m) => {
    const used = i.matches.filter((x) => m.of(x) !== null).slice(0, 20);
    if (used.length < 20) return [];
    const v = values(m, used);
    const [recent, previous] = [v.slice(0, 10), v.slice(10)];
    const { diff, clear } = compareMeans(previous, recent);
    const direction = !clear ? 'no_clear_change' : diff > 0 === (m.better === 'higher') ? 'improved' : 'declined';
    const [a, b] = [round(mean(previous)), round(mean(recent))];
    return [{
      id: stableId('progress', i.playerId, i.game, m.id, i.windowKey),
      kind: 'player_progress' as const, metric: m.id,
      game: i.game, playerId: i.playerId, matchId: null, patch: onlyPatch(used), createdAt: i.now,
      previous: { value: a, matches: 10 }, recent: { value: b, matches: 10 }, direction,
      confidence: confidenceFor(20, { level: 'medium', reason: 'two groups of 10 matches' }),
      analysisVersion: ANALYSIS_VERSION, producer: PRODUCER,
      evidence: [{ source: 'derived' as const, matchIds: ids(used), metric: m.id, value: b, reference: { value: a, origin: 'your previous 10 matches' }, tMs: null, note: null }],
      explanation: clear
        ? `Your ${m.label} went from ${a} to ${b} between the previous 10 and the last 10 matches.`
        : `Your ${m.label} was ${a} and is now ${b}: within normal match-to-match variation.`,
    }];
  });
}
