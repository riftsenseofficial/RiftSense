import type { Deltas, Lane, MatchSummary, MatchTimeline, TimelineEvent } from '../types/match';

/**
 * Post-match analysis. Two honesty rules:
 *  1. With a timeline (frames + events) turning points are computed from a small win-probability MODEL
 *     (gold lead + objectives). The deltas are model estimates, not Riot's or anyone's measured numbers.
 *  2. Without a timeline the engine builds estimated turning points from the match summary and marks
 *     them `approx` (timestamps are benchmarks like "≈10:00", not real events).
 * Rank averages are approximate community-style baselines, not Riot data.
 */

export type Badge = 'MVP' | 'Carry' | 'Solid' | 'Needs Review';
export type TpCategory = 'Objective' | 'Vision' | 'Teamfight' | 'Laning';

export interface TurningPoint {
  id: string;
  tMs: number;
  /** "14:32" */
  clock: string;
  /** true = estimated time (no timeline) */
  approx: boolean;
  category: TpCategory;
  /** Win-probability change in percentage points, from the player's team perspective. */
  delta: number;
  title: string;
  takeaway: string;
}

export interface CurvePoint {
  minute: number;
  you: number;
  avg: number;
}

/** Team gold difference at one minute, from the player's team perspective (+ = ahead). */
export interface GoldDiffPoint {
  minute: number;
  diff: number;
}

export interface SubScore {
  label: string;
  value: number;
}

export interface MatchAnalysis {
  score: number;
  badge: Badge;
  subScores: SubScore[];
  turningPoints: TurningPoint[];
  /** Cumulative gold, you vs rank average. */
  goldCurve: CurvePoint[];
  /** Running CS per minute, you vs rank average. */
  csCurve: CurvePoint[];
  /** Team gold lead per minute (Match-V5 timeline frames); empty without a timeline. */
  goldDiffCurve: GoldDiffPoint[];
  /** Short sentences about the gold lead (one text each, so every one is translated). */
  goldDiffSummary: string[];
  goldSummary: string;
  csSummary: string;
  source: 'timeline' | 'estimate';
  /** Tier the averages were taken from. */
  baselineTier: string;
  /** Per-minute team win probability (0-100), only when a timeline exists. */
  winProbability: { minute: number; value: number }[];
}

export interface AnalyzeOptions {
  timeline?: MatchTimeline | null;
  /** "Emerald" etc. Unknown -> Gold. */
  tier?: string | null;
}

// ---------------------------------------------------------------- helpers

const clamp = (x: number, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, x));
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
export const clock = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const fmtGold = (g: number) => `${g >= 0 ? '+' : '-'}${Math.abs(Math.round(g)).toLocaleString('en-US')}`;

// ---------------------------------------------------------------- rank baselines (approximate)

const TIERS = ['Iron', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Emerald', 'Diamond', 'Master', 'Grandmaster', 'Challenger'];
const tierIndex = (tier?: string | null) => {
  const i = TIERS.findIndex((t) => t.toLowerCase() === (tier ?? '').toLowerCase());
  return i >= 0 ? i : 3;
};

const LANE_CS: Record<string, number> = { TOP: 1, MIDDLE: 1.03, BOTTOM: 1.05, JUNGLE: 0.9, UTILITY: 0.2, '': 1 };
const LANE_GOLD: Record<string, number> = { TOP: 0, MIDDLE: 5, BOTTOM: 15, JUNGLE: -10, UTILITY: -85, '': 0 };
const LANE_VISION: Record<string, number> = { UTILITY: 2.2, JUNGLE: 1.2, TOP: 0.7, MIDDLE: 0.75, BOTTOM: 0.7, '': 0.8 };
const LANE_DMG_SHARE: Record<string, number> = { TOP: 21, JUNGLE: 17, MIDDLE: 25, BOTTOM: 28, UTILITY: 8, '': 20 };

export const baseline = (tier: string | null | undefined, lane: Lane) => {
  const i = Math.min(7, tierIndex(tier));
  return {
    csPerMin: (4.2 + 0.3 * i) * LANE_CS[lane],
    goldPerMin: 300 + 9 * i + LANE_GOLD[lane],
    visionPerMin: LANE_VISION[lane] * (1 + 0.03 * i),
    dmgShare: LANE_DMG_SHARE[lane],
  };
};

// ---------------------------------------------------------------- score + badge

const WEIGHTS: Record<'default' | 'UTILITY' | 'JUNGLE', Record<string, number>> = {
  default: { kda: 0.2, deaths: 0.12, cs: 0.16, gold: 0.12, damage: 0.18, kp: 0.14, vision: 0.08 },
  UTILITY: { kda: 0.2, deaths: 0.12, cs: 0.02, gold: 0.04, damage: 0.06, kp: 0.26, vision: 0.3 },
  JUNGLE: { kda: 0.2, deaths: 0.12, cs: 0.1, gold: 0.1, damage: 0.14, kp: 0.22, vision: 0.12 },
};

const rel = (x: number, avg: number, spread: number) => clamp(50 + (50 * (x - avg)) / Math.max(1e-6, spread));

function teamStats(m: MatchSummary) {
  const mine = m.roster.filter((p) => p.teamId === m.teamId);
  if (mine.length < 2) return null;
  return {
    kills: mine.reduce((s, p) => s + p.kills, 0),
    damage: mine.reduce((s, p) => s + p.damage, 0),
    gold: mine.reduce((s, p) => s + p.gold, 0),
    mates: mine,
  };
}

function scoreMatch(m: MatchSummary, tier: string | null | undefined) {
  const min = Math.max(1, m.durationSec / 60);
  const base = baseline(tier, m.lane);
  const team = teamStats(m);

  const kdaRatio = (m.kills + m.assists) / Math.max(1, m.deaths);
  const dpm = m.deaths / min;
  const damageShare = team && team.damage > 0 ? (100 * m.damage) / team.damage : null;
  const kp = team && team.kills > 0 ? (m.kills + m.assists) / team.kills : null;

  const sub: Record<string, number> = {
    kda: clamp(50 + (kdaRatio - 2.5) * 14),
    deaths: clamp(100 - dpm * 160),
    cs: rel(m.cs / min, base.csPerMin, 0.3 * base.csPerMin),
    gold: rel(m.gold / min, base.goldPerMin, 0.3 * base.goldPerMin),
    damage: damageShare === null ? 50 : clamp(50 + (damageShare - base.dmgShare) * 3),
    kp: kp === null ? 50 : clamp(50 + (kp - 0.55) * 180),
    vision: rel(m.visionScore / min, base.visionPerMin, 0.5 * base.visionPerMin),
  };

  const w = WEIGHTS[m.lane === 'UTILITY' ? 'UTILITY' : m.lane === 'JUNGLE' ? 'JUNGLE' : 'default'];
  let score = Object.keys(w).reduce((s, k) => s + w[k] * sub[k], 0);
  score = clamp(Math.round(score + (m.win ? 5 : 0)));

  const labels: Record<string, string> = { kda: 'KDA', deaths: 'Survival', cs: 'Farming', gold: 'Gold', damage: 'Damage', kp: 'Kill part.', vision: 'Vision' };
  const subScores = Object.keys(labels).map((k) => ({ label: labels[k], value: Math.round(sub[k]) }));
  return { score, subScores, team };
}

/** Cheap comparable rating for every roster entry, to decide whether you were the best on your team. */
function quickRating(p: { kills: number; deaths: number; assists: number; gold: number; damage: number }, teamGold: number, teamDamage: number) {
  const kda = clamp(50 + ((p.kills + p.assists) / Math.max(1, p.deaths) - 2.5) * 14);
  const dmg = teamDamage > 0 ? clamp((p.damage / teamDamage) * 250) : 50;
  const gold = teamGold > 0 ? clamp((p.gold / teamGold) * 250) : 50;
  return kda * 0.4 + dmg * 0.3 + gold * 0.3;
}

function badgeFor(m: MatchSummary, score: number, team: ReturnType<typeof teamStats>): Badge {
  if (score >= 82) {
    if (!team) return m.win ? 'MVP' : 'Carry';
    const me = m.roster.find((p) => p.isMe);
    const mine = me ? quickRating(me, team.gold, team.damage) : 0;
    const best = team.mates.every((p) => p.isMe || quickRating(p, team.gold, team.damage) <= mine);
    return m.win && best ? 'MVP' : 'Carry';
  }
  if (score >= 68) return 'Carry';
  if (score >= 45) return 'Solid';
  return 'Needs Review';
}

// ---------------------------------------------------------------- curves

const bucketAt = (arr: number[], minute: number): number => {
  if (arr.length === 0) return 0;
  return arr[Math.min(arr.length - 1, Math.floor(minute / 10))];
};

/** Cumulative value at `minute` from per-10-min per-minute rates (piecewise linear). */
function cumulative(rates: number[], minute: number): number {
  let total = 0;
  for (let m = 0; m < minute; m++) total += bucketAt(rates, m);
  return total + bucketAt(rates, Math.floor(minute)) * (minute - Math.floor(minute));
}

function buildCurves(m: MatchSummary, tl: MatchTimeline | null | undefined, tier: string | null | undefined) {
  const base = baseline(tier, m.lane);
  const end = Math.max(2, Math.round(m.durationSec / 60));
  const goldCurve: CurvePoint[] = [];
  const csCurve: CurvePoint[] = [];

  const avgGold = (min: number) => base.goldPerMin * min;
  const avgCsPerMin = (min: number) => (min <= 1.1 ? 0 : (base.csPerMin * (min - 1.1)) / min);

  const frames = tl?.frames ?? [];
  const frameAt = (min: number) => {
    const t = min * 60000;
    let best = frames[0];
    for (const f of frames) if (Math.abs(f.tMs - t) < Math.abs(best.tMs - t)) best = f;
    return best;
  };

  const hasBuckets = m.deltas.goldPerMin.length > 0 && m.deltas.csPerMin.length > 0;
  for (let min = 0; min <= end; min++) {
    let g: number;
    let cs: number;
    if (frames.length > 1) {
      const f = frameAt(min);
      g = f.myGold;
      cs = min <= 0 ? 0 : f.myCs / min;
    } else if (hasBuckets) {
      g = cumulative(m.deltas.goldPerMin, min);
      cs = min <= 0 ? 0 : cumulative(m.deltas.csPerMin, min) / min;
    } else {
      g = (m.gold * min) / end;
      cs = min <= 0 ? 0 : m.cs / end;
    }
    goldCurve.push({ minute: min, you: Math.round(g), avg: Math.round(avgGold(min)) });
    csCurve.push({ minute: min, you: Math.round(cs * 10) / 10, avg: Math.round(avgCsPerMin(min) * 10) / 10 });
  }
  return { goldCurve, csCurve, base };
}

function summarize(goldCurve: CurvePoint[], csCurve: CurvePoint[], m: MatchSummary): { gold: string; cs: string } {
  const last = goldCurve[goldCurve.length - 1];
  const atMin = (min: number) => goldCurve[Math.min(goldCurve.length - 1, min)];
  const early = atMin(Math.min(15, goldCurve.length - 1));
  const earlyDiff = early.you - early.avg;
  const endDiff = last.you - last.avg;
  const csLast = csCurve[csCurve.length - 1];
  const csDiff = Math.round((csLast.you - csLast.avg) * 10) / 10;
  const support = m.lane === 'UTILITY';

  let gold: string;
  if (earlyDiff > 300 && endDiff < earlyDiff - 600) gold = `You led by ${fmtGold(earlyDiff)} gold at ${early.minute}:00 but the lead shrank to ${fmtGold(endDiff)} by the end: convert early leads into objectives before the enemy scales.`;
  else if (earlyDiff < -300 && endDiff > earlyDiff + 600) gold = `You trailed ${fmtGold(earlyDiff)} gold at ${early.minute}:00 and recovered to ${fmtGold(endDiff)}: your mid-game decisions made up for a slow start.`;
  else if (endDiff >= 500) gold = `You finished ${fmtGold(endDiff)} gold ahead of the average player at your rank: your income was consistently strong.`;
  else if (endDiff <= -500) gold = `You finished ${fmtGold(endDiff)} gold behind the rank average: prioritise safer farm and recalls on the way to objectives.`;
  else gold = 'Your gold income tracked the rank average closely all game.';

  let cs: string;
  if (support) cs = 'CS is not the main measure for supports: judge this game by vision score and kill participation.';
  else if (csDiff >= 0.4) cs = `Your CS/min finished ${csDiff} above the rank average: great wave management.`;
  else if (csDiff <= -0.4) cs = `Your CS/min finished ${Math.abs(csDiff)} below the rank average: practise last-hitting and farming between fights to close the gap.`;
  else cs = 'Your CS/min stayed within 0.4 of the rank average.';
  return { gold, cs };
}

// ---------------------------------------------------------------- turning points: timeline model

interface Counters {
  towers: number;
  inhibs: number;
  dragons: number;
  heralds: number;
  /** +1 / -1 while a Baron buff (3 min) is active for you / the enemy, else 0 */
  baron: number;
}

function goldDiffAt(tl: MatchTimeline, tMs: number, myTeam: number): number {
  const f = tl.frames;
  if (f.length === 0) return 0;
  const sign = myTeam === 100 ? 1 : -1;
  const diff = (fr: (typeof f)[number]) => sign * (fr.goldBlue - fr.goldRed);
  if (tMs <= f[0].tMs) return diff(f[0]);
  for (let i = 1; i < f.length; i++) {
    if (tMs <= f[i].tMs) {
      const a = f[i - 1];
      const b = f[i];
      const k = (tMs - a.tMs) / Math.max(1, b.tMs - a.tMs);
      return diff(a) + (diff(b) - diff(a)) * k;
    }
  }
  return diff(f[f.length - 1]);
}

function countersAt(events: TimelineEvent[], tMs: number, myTeam: number): Counters {
  const c: Counters = { towers: 0, inhibs: 0, dragons: 0, heralds: 0, baron: 0 };
  for (const e of events) {
    if (e.tMs > tMs) break;
    const s = e.teamId === myTeam ? 1 : e.teamId === 0 ? 0 : -1;
    if (e.kind === 'building') {
      if (e.detail.includes('INHIB')) c.inhibs += s;
      else c.towers += s;
    } else if (e.kind === 'monster') {
      if (e.detail.includes('DRAGON')) c.dragons += s;
      else if (e.detail.includes('HERALD')) c.heralds += s;
      else if (e.detail.includes('BARON') && tMs - e.tMs < 180_000) c.baron = s;
    }
  }
  return c;
}

function winProb(tl: MatchTimeline, events: TimelineEvent[], myTeam: number, tGold: number, tEvents: number): number {
  const min = tGold / 60000;
  const gd = goldDiffAt(tl, tGold, myTeam);
  const c = countersAt(events, tEvents, myTeam);
  const x = (2.2 * gd) / (1800 + 220 * min) + 0.22 * c.dragons + 0.12 * c.heralds + 0.35 * c.baron + 0.1 * c.towers + 0.45 * c.inhibs;
  return sigmoid(x);
}

interface Candidate {
  startMs: number;
  endMs: number;
  category: TpCategory;
  detail: string;
  mine: number;
  theirs: number;
  involved: boolean;
  died: boolean;
  teamId: number;
  singlePick: boolean;
}

function candidates(m: MatchSummary, tl: MatchTimeline): Candidate[] {
  const me = m.participantId;
  const events = tl.events;
  const out: Candidate[] = [];

  const kills = events.filter((e) => e.kind === 'kill');
  let cluster: TimelineEvent[] = [];
  const flush = () => {
    if (cluster.length === 0) return;
    const mine = cluster.filter((e) => e.teamId === m.teamId).length;
    const theirs = cluster.length - mine;
    const start = cluster[0].tMs;
    const end = cluster[cluster.length - 1].tMs;
    const involved = cluster.some((e) => e.actor === me || e.assists.includes(me) || e.victim === me);
    const died = cluster.some((e) => e.victim === me);
    const wardsBefore = events.some((w) => (w.kind === 'ward' || w.kind === 'wardKill') && w.tMs >= start - 40_000 && w.tMs <= start);
    const big = cluster.length >= 3;
    let category: TpCategory = 'Teamfight';
    if (end < 14 * 60_000 && !big) category = 'Laning';
    else if (!big && wardsBefore) category = 'Vision';
    if (cluster.length >= 2 || category !== 'Teamfight') {
      out.push({ startMs: start, endMs: end, category, detail: '', mine, theirs, involved, died, teamId: m.teamId, singlePick: cluster.length === 1 });
    }
    cluster = [];
  };
  for (const k of kills) {
    if (cluster.length && k.tMs - cluster[cluster.length - 1].tMs > 20_000) flush();
    cluster.push(k);
  }
  flush();

  for (const e of events) {
    if (e.kind !== 'monster' && e.kind !== 'building') continue;
    const involved = e.actor === me;
    out.push({ startMs: e.tMs, endMs: e.tMs, category: 'Objective', detail: e.detail, mine: e.teamId === m.teamId ? 1 : 0, theirs: e.teamId === m.teamId ? 0 : 1, involved, died: false, teamId: e.teamId, singlePick: false });
  }
  return out;
}

const OBJ_NAME = (d: string) =>
  d.includes('BARON') ? 'Baron' : d.includes('ELDER') ? 'Elder Dragon' : d.includes('DRAGON') ? 'Dragon' : d.includes('HERALD') ? 'Rift Herald' : d.includes('HORDE') ? 'Voidgrubs' : d.includes('INHIB') ? 'an inhibitor' : d.includes('TOWER') ? 'a tower' : 'an objective';

function describe(c: Candidate, delta: number): { title: string; takeaway: string } {
  const good = delta >= 0;
  switch (c.category) {
    case 'Objective': {
      const name = OBJ_NAME(c.detail);
      return c.mine > 0
        ? { title: `Your team took ${name}`, takeaway: `Taking ${name} swung the game ${Math.abs(delta)}%: keep tracking its respawn timer and set up vision 60 seconds before it returns.` }
        : { title: `Enemy took ${name}`, takeaway: `Losing ${name} cost you ${Math.abs(delta)}%: when the timer is close, reset and group before it spawns instead of farming a side lane.` };
    }
    case 'Teamfight':
      return good
        ? { title: c.involved ? 'You helped win the fight' : 'Your team won the fight', takeaway: c.involved ? 'Your timing in this fight was right: look to repeat it by grouping around objective timers.' : 'Your team won without you: next time be there for the follow-up kills and take the objective after.' }
        : { title: c.died ? 'You died in a lost fight' : 'Your team lost the fight', takeaway: c.died ? 'You died early in this fight: wait for the enemy cooldowns or your front line before committing.' : 'The fight was lost without you: stay with your team when objectives are close.' };
    case 'Vision':
      return good
        ? { title: 'Vision-backed pick', takeaway: 'Wards before the pick let your team catch the target: keep placing vision on the path to the objective.' }
        : { title: 'Caught without vision', takeaway: 'You lost a kill in an area with no wards: buy a Control Ward before moving into that side of the map.' };
    default:
      return good
        ? { title: 'Strong laning play', takeaway: 'This kill gave you tempo in lane: use it to push, recall with a lead or roam to a nearby objective.' }
        : { title: 'Lost the lane skirmish', takeaway: 'This early kill put you behind: against a stronger matchup, play near your tower and wait for your jungler.' };
  }
}

function timelineTurningPoints(m: MatchSummary, tl: MatchTimeline): TurningPoint[] {
  const events = [...tl.events].sort((a, b) => a.tMs - b.tMs);
  const cands = candidates(m, { ...tl, events });

  const scored = cands.map((c) => {
    const before = winProb(tl, events, m.teamId, Math.max(0, c.startMs - 10_000), Math.max(0, c.startMs - 10_000));
    const after = winProb(tl, events, m.teamId, c.endMs + 45_000, c.endMs);
    return { c, delta: Math.round(100 * (after - before)) };
  });

  scored.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  const chosen: typeof scored = [];
  const free = (s: (typeof scored)[number]) => s.delta !== 0 && !chosen.some((x) => Math.abs(x.c.endMs - s.c.endMs) < 90_000);
  // Pass 1: the biggest swing of each category, so the three cards tell different stories.
  const seen = new Set<TpCategory>();
  for (const s of scored) {
    if (chosen.length === 3) break;
    if (seen.has(s.c.category) || Math.abs(s.delta) < 6 || !free(s)) continue;
    seen.add(s.c.category);
    chosen.push(s);
  }
  // Pass 2: fill up with the next biggest swings.
  for (const s of scored) {
    if (chosen.length === 3) break;
    if (!chosen.includes(s) && free(s)) chosen.push(s);
  }
  // Keep the three biggest overall if pass 1 picked a weak category swing.
  chosen.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));

  return chosen
    .sort((a, b) => a.c.endMs - b.c.endMs)
    .map((s, i) => ({
      id: `tp-${i}`,
      tMs: s.c.endMs,
      clock: clock(s.c.endMs),
      approx: false,
      category: s.c.category,
      delta: s.delta,
      ...describe(s.c, s.delta),
    }));
}

// ---------------------------------------------------------------- turning points: estimate from summary

const signedMin = (x: number, min: number) => (x >= 0 ? Math.max(min, x) : Math.min(-min, x));

function estimatedTurningPoints(m: MatchSummary, tier: string | null | undefined): TurningPoint[] {
  const dur = Math.max(60_000, m.durationSec * 1000);
  const base = baseline(tier, m.lane);
  const min = dur / 60_000;
  const out: TurningPoint[] = [];

  // 1) Laning check at 10:00
  const d: Deltas = m.deltas;
  const csDiff10 = d.csDiffPerMin.length ? d.csDiffPerMin[0] * 10 : ((d.csPerMin[0] ?? m.cs / min) - base.csPerMin) * 10;
  const lane = Math.round(signedMin(clamp(csDiff10 * 0.9, -16, 16), 3));
  out.push({
    id: 'tp-lane', tMs: Math.min(600_000, dur * 0.4), clock: clock(Math.min(600_000, dur * 0.4)), approx: true, category: 'Laning', delta: lane,
    title: lane >= 0 ? 'You won the laning phase' : 'You lost the laning phase',
    takeaway: lane >= 0
      ? `You were about ${Math.round(Math.abs(csDiff10))} CS ahead at 10 minutes: use early leads to take the first objective.`
      : `You were about ${Math.round(Math.abs(csDiff10))} CS behind at 10 minutes: focus on last-hitting under tower and trading only when your jungler is near.`,
  });

  // 2) Objective control
  const mine = m.teams.find((t) => t.teamId === m.teamId);
  const them = m.teams.find((t) => t.teamId !== m.teamId);
  let objNet = m.win ? 2 : -2;
  if (mine && them) {
    objNet = (mine.dragons - them.dragons) + 2.5 * (mine.barons - them.barons) + 0.5 * (mine.towers - them.towers) + 0.5 * (mine.heralds - them.heralds) + (mine.inhibitors - them.inhibitors);
  }
  const obj = Math.round(signedMin(clamp(objNet * 4, -18, 18), 4));
  const objT = dur * ((mine?.barons ?? 0) + (them?.barons ?? 0) > 0 ? 0.78 : 0.5);
  out.push({
    id: 'tp-obj', tMs: objT, clock: clock(objT), approx: true, category: 'Objective', delta: obj,
    title: obj >= 0 ? 'Your team controlled objectives' : 'The enemy controlled objectives',
    takeaway: obj >= 0
      ? 'Your team took more dragons and towers: keep rotating to objectives as soon as a fight is won.'
      : 'The enemy took more objectives: reset and group before dragon and Baron timers instead of splitting.',
  });

  // 3) Teamfights (or vision for supports / junglers when vision stood out)
  const visSub = rel(m.visionScore / min, base.visionPerMin, 0.5 * base.visionPerMin);
  const visionRole = m.lane === 'UTILITY' || m.lane === 'JUNGLE';
  if (visionRole && Math.abs(visSub - 50) >= 25) {
    const v = Math.round(signedMin(clamp((visSub - 50) * 0.25, -14, 14), 4));
    const t = dur * 0.6;
    out.push({
      id: 'tp-vis', tMs: t, clock: clock(t), approx: true, category: 'Vision', delta: v,
      title: v >= 0 ? 'Vision control carried the mid game' : 'Low vision hurt the mid game',
      takeaway: v >= 0 ? 'Your vision score was far above average: that map control is why your team found picks.' : 'Your vision score was well below average: buy a Control Ward every back and sweep around objectives.',
    });
  } else {
    const net = m.kills + m.assists - m.deaths * 1.5;
    const tf = Math.round(signedMin(clamp(net * 0.9, -18, 18), 4));
    const t = dur * 0.72;
    out.push({
      id: 'tp-tf', tMs: t, clock: clock(t), approx: true, category: 'Teamfight', delta: tf,
      title: tf >= 0 ? 'Strong teamfight impact' : 'Costly teamfight deaths',
      takeaway: tf >= 0
        ? `${m.kills + m.assists} kills and assists show you were present in fights: keep that positioning.`
        : `${m.deaths} deaths cost your team key fights: play around your cooldowns and avoid facing the enemy without vision.`,
    });
  }
  return out.sort((a, b) => a.tMs - b.tMs);
}

// ---------------------------------------------------------------- public API

/** Team gold lead (your team minus the enemy team) at every full minute of the timeline. */
export function goldDiffCurve(tl: MatchTimeline | null | undefined, myTeam: number, durationSec: number): GoldDiffPoint[] {
  if (!tl || tl.frames.length < 2) return [];
  const end = Math.max(1, Math.round(durationSec / 60));
  const out: GoldDiffPoint[] = [];
  for (let min = 0; min <= end; min++) out.push({ minute: min, diff: Math.round(goldDiffAt(tl, min * 60000, myTeam)) });
  return out;
}

const fmtLead = (v: number) => `${v >= 0 ? '+' : '-'}${(Math.abs(v) / 1000).toFixed(1)}k`;

function goldDiffText(curve: GoldDiffPoint[]): string[] {
  if (curve.length < 2) return [];
  const best = curve.reduce((a, b) => (b.diff > a.diff ? b : a));
  const worst = curve.reduce((a, b) => (b.diff < a.diff ? b : a));
  const last = curve[curve.length - 1];
  const parts: string[] = [];
  if (best.diff >= 500) parts.push(`Biggest team lead: ${fmtLead(best.diff)} gold at ${best.minute}:00.`);
  if (worst.diff <= -500) parts.push(`Biggest deficit: ${fmtLead(worst.diff)} gold at ${worst.minute}:00.`);
  parts.push(`Final gold difference: ${fmtLead(last.diff)}.`);
  return parts;
}

export function analyzeMatch(m: MatchSummary, opts: AnalyzeOptions = {}): MatchAnalysis {
  const { timeline, tier } = opts;
  const { score, subScores, team } = scoreMatch(m, tier);
  const { goldCurve, csCurve } = buildCurves(m, timeline, tier);
  const text = summarize(goldCurve, csCurve, m);

  const hasTimeline = Boolean(timeline && (timeline.events.length > 0 || timeline.frames.length > 1));
  let turningPoints: TurningPoint[] = [];
  let winProbability: MatchAnalysis['winProbability'] = [];

  if (hasTimeline && timeline) {
    turningPoints = timelineTurningPoints(m, timeline);
    const events = [...timeline.events].sort((a, b) => a.tMs - b.tMs);
    const end = Math.round(m.durationSec / 60);
    for (let min = 0; min <= end; min++) {
      winProbability.push({ minute: min, value: Math.round(100 * winProb(timeline, events, m.teamId, min * 60000, min * 60000)) });
    }
    if (turningPoints.length < 3) {
      const used = new Set(turningPoints.map((t) => t.category));
      const extra = estimatedTurningPoints(m, tier).filter((t) => !used.has(t.category));
      turningPoints = [...turningPoints, ...extra].slice(0, 3).sort((a, b) => a.tMs - b.tMs);
    }
  } else {
    turningPoints = estimatedTurningPoints(m, tier);
    winProbability = [];
  }

  return {
    score,
    badge: badgeFor(m, score, team),
    subScores,
    turningPoints,
    goldCurve,
    csCurve,
    goldSummary: text.gold,
    csSummary: text.cs,
    goldDiffCurve: hasTimeline ? goldDiffCurve(timeline, m.teamId, m.durationSec) : [],
    goldDiffSummary: hasTimeline ? goldDiffText(goldDiffCurve(timeline, m.teamId, m.durationSec)) : [],
    source: hasTimeline ? 'timeline' : 'estimate',
    baselineTier: TIERS[tierIndex(tier)],
    winProbability,
  };
}
