import * as z from 'zod';
import { confidenceFor, mean, type AnalysisConfidence } from '../core/index.ts';
import { fights, frameAt, isMajor, type Fight } from './timeline.ts';
import { clock, teamOf, text, type LolRecord, type LolTimeline, type Participant, type Text } from './model.ts';

/** How a value was obtained. It limits the confidence. */
export type Quality =
  /** Counted from events or final statistics. */
  | 'measured'
  /** Read from samples one minute apart. */
  | 'sampled'
  /** Depends on a rule of ours (areas, time limits). */
  | 'estimated';

export type Unit = 'count' | 'percent' | 'gold' | 'xp' | 'cs' | 'per_min' | 'time' | 'signed_gold' | 'signed_xp' | 'signed_cs' | 'signed_count';

export interface Evidence {
  tMs: number | null;
  text: Text;
}

export interface Baseline {
  value: number;
  /** "your last 12 matches as JUNGLE", "enemy jungler". */
  origin: Text;
  sampleSize: number;
}

export interface MetricResult {
  id: string;
  label: Text;
  unit: Unit;
  better: 'higher' | 'lower' | null;
  status: 'ok' | 'unavailable';
  value: number | null;
  /** The moment the value belongs to, null when it is about the whole match. */
  tMs: number | null;
  baseline: Baseline | null;
  evidence: Evidence[];
  confidence: AnalysisConfidence;
  explanation: Text;
  improvement: Text | null;
  /** Better or worse than the player's usual range; null when that cannot be said. */
  verdict: 'better' | 'worse' | 'usual' | null;
  /** How far from usual, in standard deviations; null without own matches to compare with. */
  gap: number | null;
  /** The value is worth a look even without comparison. */
  flagged: boolean;
}

/** What one analyzer finds. null value = not enough data, `why` says what is missing. */
export type Finding =
  | { value: number; explanation: Text; evidence?: Evidence[]; tMs?: number; versus?: { value: number; origin: Text } }
  | { value: null; why: Text };

export interface Analyzer {
  id: string;
  label: Text;
  unit: Unit;
  better: 'higher' | 'lower' | null;
  quality: Quality;
  /** What to try next time; shown only when the value is worse than usual or `flag` says so. */
  improvement: Text | null;
  /** Worth working on regardless of the player's own average. */
  flag?: (value: number) => boolean;
  run(c: Context): Finding;
}

/** The match prepared once for all analyzers. */
export interface Context {
  r: LolRecord;
  me: Participant;
  team: 100 | 200;
  role: Participant['role'];
  /** Same role on the other team; null unless exactly one player has it on both sides. */
  opponent: Participant | null;
  minutes: number | null;
  t: LolTimeline | null;
  fights: Fight[];
  completedItems: ReadonlySet<number> | null;
}

export const NO_TIMELINE: Finding = { value: null, why: text('The timeline of this match is not available.', 'Timeline ovog meča nije dostupan.') };
export const missing = (en: string, sr: string): Finding => ({ value: null, why: text(en, sr) });
export const NO_OPPONENT = missing('It is not clear who your direct opponent was.', 'Nije jasno ko ti je bio direktni protivnik.');
export const NO_STATS = missing('The source does not contain this number.', 'Izvor ne sadrži ovaj podatak.');

export const VIDEO: Finding = { value: null, why: text('Match data does not show this. Watch the recording in Video Review; the video module does not measure it yet.', 'Podaci meča ovo ne pokazuju. Pogledaj snimak u Pregledu snimka; video modul to još ne mjeri.') };
/** A metric that match data cannot answer. It is listed, never estimated. */
export const videoOnly = (id: string, en: string, sr: string): Analyzer => ({ id, label: text(en, sr), unit: 'count', better: null, quality: 'estimated', improvement: null, run: () => VIDEO });

export function context(r: LolRecord, o: { role?: Participant['role']; completedItems?: ReadonlySet<number> | null } = {}): Context {
  const me = r.participants.find((p) => p.id === r.me)!;
  const team = teamOf(me.id);
  const role = o.role ?? trustedRole(r);
  const same = r.participants.filter((p) => p.role === role && p.teamId !== me.teamId);
  const twin = r.participants.some((p) => p.role === role && p.teamId === me.teamId && p.id !== me.id);
  return {
    r, me, team, role,
    opponent: role && same.length === 1 && !twin ? same[0]! : null,
    minutes: r.durationSec === null ? null : r.durationSec / 60,
    t: r.timeline,
    fights: r.timeline ? fights(r.timeline, team).filter(isMajor) : [],
    completedItems: o.completedItems ?? null,
  };
}

const SMITE = 11;
export const hasSmite = (p: Participant): boolean | null => (p.spells ? p.spells.some((s) => s.id === SMITE) : null);

/** The role from the source, or null when other facts contradict it: a wrong role gives wrong advice. */
export function trustedRole(r: LolRecord): Participant['role'] {
  const me = r.participants.find((p) => p.id === r.me)!;
  if (!me.role) return null;
  if (r.participants.some((p) => p.id !== me.id && p.teamId === me.teamId && p.role === me.role)) return null;
  const smite = hasSmite(me);
  if (smite !== null && smite !== (me.role === 'JUNGLE')) return null;
  return me.role;
}

const CAP: Record<Quality, { level: 'low' | 'medium'; reason: string } | undefined> = {
  measured: undefined,
  sampled: { level: 'medium', reason: 'read from samples one minute apart' },
  estimated: { level: 'low', reason: 'depends on a RiftSense rule, not on a recorded fact' },
};

/** Confidence in one value of one match: how it was obtained, not how many matches there are. */
function valueConfidence(q: Quality): AnalysisConfidence {
  const cap = CAP[q];
  return { level: cap?.level ?? 'high', sampleSize: 1, reasons: [cap?.reason ?? 'counted from recorded events or final statistics'] };
}

/** Needed before "usual" means anything. */
export const MIN_BASELINE = 5;

/** `past`: the same metric in the player's earlier matches in this role, newest first. */
export function runAnalyzer(a: Analyzer, c: Context, past: number[]): MetricResult {
  const f = a.run(c);
  const base = { id: a.id, label: a.label, unit: a.unit, better: a.better };
  if (f.value === null) {
    return { ...base, status: 'unavailable', value: null, tMs: null, baseline: null, evidence: [], confidence: confidenceFor(0), explanation: f.why, improvement: null, verdict: null, gap: null, flagged: false };
  }
  const own = past.slice(0, 20);
  const avg = own.length >= MIN_BASELINE ? mean(own) : null;
  let verdict: MetricResult['verdict'] = null;
  let gap: number | null = null;
  const flagged = a.flag?.(f.value) ?? false;
  if (avg !== null && a.better) {
    // Outside one standard deviation of the player's own matches, and not a mere rounding difference.
    const sd = Math.sqrt(own.reduce((s, x) => s + (x - avg) ** 2, 0) / (own.length - 1));
    const d = f.value - avg;
    gap = sd > 0 ? Math.min(5, Math.abs(d) / sd) : null;
    verdict = Math.abs(d) <= Math.max(sd, Math.abs(avg) * 0.05) ? 'usual' : d > 0 === (a.better === 'higher') ? 'better' : 'worse';
  }
  const baseline: Baseline | null = avg !== null
    ? { value: avg, origin: text(`your last ${own.length} matches in this role`, `tvojih posljednjih ${own.length} mečeva na ovoj poziciji`), sampleSize: own.length }
    : f.versus ? { ...f.versus, sampleSize: 1 } : null;
  return {
    ...base, status: 'ok', value: f.value, tMs: f.tMs ?? null, baseline, evidence: f.evidence ?? [], confidence: valueConfidence(a.quality), explanation: f.explanation, verdict, gap, flagged,
    improvement: verdict === 'worse' || flagged ? a.improvement : null,
  };
}

// ------------------------------------------------------------------ shared building blocks

export const at = (tMs: number, en: string, sr: string): Evidence => ({ tMs, text: text(en, sr) });
export const share = (part: number, all: number): number => (part / all) * 100;

/** Own minus opponent at a minute, from the samples. */
export function diffAt(c: Context, minute: number, key: 'gold' | 'xp' | 'cs', en: string, sr: string): Finding {
  if (!c.t) return NO_TIMELINE;
  if (!c.opponent) return NO_OPPONENT;
  const f = frameAt(c.t, minute * 60_000);
  const mine = f?.players.find((p) => p.id === c.me.id)?.[key];
  const theirs = f?.players.find((p) => p.id === c.opponent!.id)?.[key];
  if (!f || mine == null || theirs == null) return missing(`There is no sample at ${minute}:00.`, `Nema uzorka u ${minute}:00.`);
  return {
    value: mine - theirs, tMs: f.tMs,
    versus: { value: 0, origin: text('even with your direct opponent', 'izjednačeno s direktnim protivnikom') },
    explanation: text(`At ${clock(f.tMs)} you had ${mine} ${en}, your direct opponent had ${theirs}.`, `U ${clock(f.tMs)} imao si ${mine} ${sr}, a direktni protivnik ${theirs}.`),
    evidence: [at(f.tMs, `Sample: ${mine} against ${theirs}`, `Uzorak: ${mine} prema ${theirs}`)],
  };
}

/** Compact form for history: only numbers, so texts can improve later without old matches going stale. */
export const LolMatchValues = z.strictObject({
  matchId: z.string().min(1).max(200),
  playerId: z.string().min(1).max(200),
  playedAt: z.number().int().positive().nullable(),
  patch: z.string().regex(/^\d+\.\d+$/).nullable(),
  role: z.enum(['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY']).nullable(),
  championId: z.number().int().positive().nullable(),
  win: z.boolean().nullable(),
  analysisVersion: z.string().min(1).max(40),
  hasTimeline: z.boolean(),
  source: z.enum(['riot_api', 'league_client', 'json_import']),
  values: z.record(z.string(), z.number()),
});
export type LolMatchValues = z.infer<typeof LolMatchValues>;
