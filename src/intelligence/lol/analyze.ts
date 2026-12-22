import { confidenceFor, stableId, type AnalysisConfidence, type PlayerDecision, type Producer } from '../core/index.ts';
import { ANALYZERS, analyzersFor, deathsBeforeObjectives, styleAnalyzers } from './analyzers.ts';
import { areaName, areaOf, isEnemyHalf } from './map.ts';
import { context, runAnalyzer, type Context, type Evidence, type LolMatchValues, type MetricResult } from './metric.ts';
import { clock, teamOf, text, type LolRecord, type Participant, type Text } from './model.ts';
import { goldDiff, isEpic, isKill, monsterName, phaseOf, story, tookPart, type Phase, type StoryItem } from './timeline.ts';

export const LOL_ANALYSIS_VERSION = 'lol-rules@1';
export const LOL_PRODUCER: Producer = { kind: 'rules', name: 'riftsense-lol', version: '1' };
/** Summoner's Rift with normal rules. Other modes have no roles, or other maps and objectives. */
export const SUPPORTED_QUEUES = [400, 420, 430, 440, 480, 490, 700];

export interface Decision {
  id: string;
  tMs: number;
  verdict: PlayerDecision['verdict'];
  title: Text;
  /** Why it is listed, from the data. */
  reason: Text;
  evidence: Evidence[];
  confidence: AnalysisConfidence;
}

export interface SeriesPoint {
  tMs: number;
  mine: number | null;
  opponent: number | null;
}

export interface MatchReport {
  id: string;
  matchId: string;
  playerId: string;
  patch: string | null;
  createdAt: number;
  analysisVersion: string;
  producer: Producer;
  /** "limited" = no timeline: only final statistics could be analysed. */
  status: 'ok' | 'limited' | 'remake' | 'unsupported_queue';
  role: Participant['role'];
  /** The source gives a role that other facts contradict, or none. */
  roleUnclear: boolean;
  win: boolean | null;
  metrics: MetricResult[];
  story: StoryItem[];
  phases: { phase: Phase; fromMs: number; toMs: number; goldChange: number | null; kills: number; deaths: number; objectives: { own: number; enemy: number } }[];
  teamGold: { tMs: number; diff: number }[];
  series: Record<'gold' | 'xp' | 'cs' | 'level', SeriesPoint[]>;
  decisions: Decision[];
  values: LolMatchValues;
}

export interface AnalyzeInput {
  record: LolRecord;
  playerId: string;
  /** Stored values of the player's other matches, any order. */
  history: LolMatchValues[];
  now: number;
  /** Chosen by the user when the source's role is unclear. */
  role?: Participant['role'];
  completedItems?: ReadonlySet<number> | null;
}

/** Earlier matches in the same role, newest first. Later ones would compare a match with its own future. */
export function earlier(history: LolMatchValues[], v: Pick<LolMatchValues, 'matchId' | 'playerId' | 'playedAt' | 'role'>): LolMatchValues[] {
  return history
    .filter((h) => h.playerId === v.playerId && h.matchId !== v.matchId && h.role === v.role && v.playedAt !== null && h.playedAt !== null && h.playedAt < v.playedAt)
    .sort((a, b) => b.playedAt! - a.playedAt!);
}

export function analyzeLol(i: AnalyzeInput): MatchReport {
  const { record: r } = i;
  const c = context(r, { role: i.role, completedItems: i.completedItems });
  const win = r.teams.find((t) => t.id === c.team)?.win ?? null;
  const values: LolMatchValues = {
    matchId: r.identity.matchId, playerId: i.playerId, playedAt: r.playedAt, patch: r.patch.patch, role: c.role, championId: c.me.championId, win, analysisVersion: LOL_ANALYSIS_VERSION,
    hasTimeline: r.timeline !== null, source: r.source.kind === 'riot_api' ? 'riot_api' : r.source.kind === 'json_import' ? 'json_import' : 'league_client', values: {},
  };
  const report: MatchReport = {
    id: stableId('lol', i.playerId, r.identity.matchId, LOL_ANALYSIS_VERSION), matchId: r.identity.matchId, playerId: i.playerId, patch: r.patch.patch, createdAt: i.now, analysisVersion: LOL_ANALYSIS_VERSION, producer: LOL_PRODUCER,
    status: 'ok', role: c.role, roleUnclear: c.role === null, win, metrics: [], story: [], phases: [], teamGold: [], series: { gold: [], xp: [], cs: [], level: [] }, decisions: [], values,
  };
  if (r.remake) return { ...report, status: 'remake' };
  if (r.queueId === null || !SUPPORTED_QUEUES.includes(r.queueId)) return { ...report, status: 'unsupported_queue' };

  const past = earlier(i.history, values);
  const own = analyzersFor(c.role);
  report.metrics = own.map((a) => runAnalyzer(a, c, past.map((p) => p.values[a.id]).filter((v): v is number => v !== undefined)));
  for (const m of report.metrics) if (m.value !== null) values.values[m.id] = m.value;
  for (const a of styleAnalyzers()) {
    const f = a.run(c);
    if (f.value !== null) values.values[a.id] = f.value;
  }
  if (!r.timeline) return { ...report, status: 'limited' };
  report.story = story(r);
  report.teamGold = goldDiff(r.timeline, c.team);
  report.phases = phases(c, report.teamGold);
  for (const key of ['gold', 'xp', 'cs', 'level'] as const) {
    const of = (id: number | undefined, f: (typeof r.timeline.frames)[number]) => f.players.find((p) => p.id === id)?.[key] ?? null;
    report.series[key] = r.timeline.frames.map((f) => ({ tMs: f.tMs, mine: of(c.me.id, f), opponent: of(c.opponent?.id, f) }));
  }
  report.decisions = decisions(c);
  return report;
}

function phases(c: Context, gold: { tMs: number; diff: number }[]): MatchReport['phases'] {
  const t = c.t!;
  const end = Math.max(t.frames[t.frames.length - 1]?.tMs ?? 0, t.events[t.events.length - 1]?.tMs ?? 0);
  return (['early', 'mid', 'late'] as const).flatMap((phase) => {
    const inside = t.events.filter((e) => phaseOf(e.tMs) === phase);
    const g = gold.filter((x) => phaseOf(x.tMs) === phase);
    const before = gold.filter((x) => x.tMs < (g[0]?.tMs ?? 0)).pop() ?? g[0];
    if (!inside.length && !g.length) return [];
    const epic = inside.filter((e) => isEpic(e) && e.team !== null);
    const span = { early: [0, 14], mid: [14, 25], late: [25, 999] }[phase];
    return [{
      phase, fromMs: span[0]! * 60_000, toMs: Math.min(end, span[1]! * 60_000),
      goldChange: g.length && before ? g[g.length - 1]!.diff - before.diff : null,
      kills: inside.filter((e) => isKill(e) && teamOf(e.victim!) !== c.team && tookPart(e, c.me.id)).length,
      deaths: inside.filter((e) => isKill(e) && e.victim === c.me.id).length,
      objectives: { own: epic.filter((e) => e.team === c.team).length, enemy: epic.filter((e) => e.team !== c.team).length },
    }];
  });
}

/** Moments where the data itself says something about a choice. Everything else is left out, not judged. */
function decisions(c: Context): Decision[] {
  const t = c.t!;
  const out: Decision[] = [];
  const add = (tMs: number, verdict: Decision['verdict'], title: Text, reason: Text, evidence: Evidence[]) =>
    out.push({ id: `d-${tMs}-${out.length}`, tMs, verdict, title, reason, evidence, confidence: { ...confidenceFor(5), level: 'low', sampleSize: 1, reasons: ['the events show an order, not the reason behind a choice'] } });
  const before = deathsBeforeObjectives(c, t);
  for (const { death, objective } of before) {
    const o = monsterName(objective);
    const s = Math.round((objective.tMs - death.tMs) / 1000);
    add(death.tMs, 'questionable', text(`Death before ${o.en}`, `Smrt prije objektiva: ${o.sr}`), text(`The enemy took it ${s} seconds later, while you were probably still dead or on the way back.`, `Protivnik ga je uzeo ${s} sekundi kasnije, dok si vjerovatno još bio mrtav ili na putu nazad.`),
      [{ tMs: death.tMs, text: text('Your death', 'Tvoja smrt') }, { tMs: objective.tMs, text: text(`${o.en} for the enemy`, `${o.sr} za protivnika`) }]);
  }
  for (const e of t.events) {
    if (!isKill(e)) continue;
    if (e.victim === c.me.id && e.pos && isEnemyHalf(e.pos, c.team) && e.assists.length >= 1 && !before.some((b) => b.death === e)) {
      const near = t.events.some((k) => isKill(k) && k !== e && Math.abs(k.tMs - e.tMs) <= 15_000);
      if (near) continue;
      const a = areaName(areaOf(e.pos));
      add(e.tMs, 'questionable', text('Caught on the enemy half', 'Uhvaćen na protivničkoj polovini'), text(`${1 + e.assists.length} enemies took part and nobody else died within 15 seconds. Whether an ally was near you is not recorded.`, `Učestvovalo je protivnika: ${1 + e.assists.length}, a niko drugi nije umro u roku od 15 sekundi. Da li je saigrač bio blizu, to se ne bilježi.`),
        [{ tMs: e.tMs, text: text(`Around ${a.en}`, `${a.sr} (otprilike)`) }]);
    } else if (teamOf(e.victim!) !== c.team && tookPart(e, c.me.id)) {
      const o = t.events.find((x) => isEpic(x) && x.team === c.team && x.tMs >= e.tMs && x.tMs - e.tMs <= 60_000 && tookPart(x, c.me.id));
      if (!o || out.some((d) => d.verdict === 'good' && d.evidence.some((x) => x.tMs === o.tMs))) continue;
      const name = monsterName(o);
      add(e.tMs, 'good', text(`Kill, then ${name.en}`, `Ubistvo, pa ${name.sr}`), text('You took part in both within one minute.', 'Učestvovao si u oba u roku od jedne minute.'),
        [{ tMs: e.tMs, text: text('Kill with you', 'Ubistvo sa tobom') }, { tMs: o.tMs, text: text(`${name.en} with you`, `${name.sr} sa tobom`) }]);
    }
  }
  return out.sort((a, b) => a.tMs - b.tMs);
}

export const formatValue = (unit: MetricResult['unit'], v: number): string => {
  // Averages of small counts need a decimal: "0.4 deaths" is not "0 deaths".
  const whole = (x: number) => (x < 20 && Math.abs(x - Math.round(x)) >= 0.05 ? x.toFixed(1) : Math.round(x).toLocaleString('en-US').replace(/,/g, ' '));
  if (unit === 'percent') return `${Math.round(v)}%`;
  if (unit === 'time') return clock(v * 1000);
  if (unit === 'per_min') return v.toFixed(1);
  if (unit.startsWith('signed_')) return `${v >= 0.05 ? '+' : v <= -0.05 ? '−' : ''}${whole(Math.abs(v))}`;
  return whole(v);
};
export const labelOf = (id: string): Text => ANALYZERS.get(id)?.label ?? text(id, id);
