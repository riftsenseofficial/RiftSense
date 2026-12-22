import {
  AnalysisResult, randomId,
  type AnalysisConfidence, type GameId, type MatchSummary, type PlayerProfile, type PlayerProgress, type TrainingObjective,
} from '../core/index.ts';
import { DataError } from '../data/errors.ts';
import { DataStore, Doc, check, sift, type DocStorage } from '../data/store.ts';
import { conclude, observe, progress, type AnalysisInput, type BenchmarkProvider } from './analysis.ts';
import { excludedBecause, metric } from './metrics.ts';
import { MemoryRecord, type Conclusion, type Correction, type Feedback, type Observation, type ProgressSnapshot, type Recommendation, type WindowKind } from './schema.ts';
import { selectWindow, type GameCalendar } from './windows.ts';

export interface MemoryOptions {
  calendar: () => GameCalendar;
  benchmark?: BenchmarkProvider;
  now?: () => number;
  /** Metrics other modules measure, so that goals can use them too. */
  knownMetric?: (id: string, game: GameId) => boolean;
}

export interface CoachingReport {
  game: GameId;
  window: { kind: WindowKind; status: 'ok' | 'partial' | 'unavailable'; matches: number; reasons: string[] };
  /** Matches that were not counted, by reason ("remake": 2). */
  excluded: Record<string, number>;
  /** Counted facts. */
  observations: Observation[];
  /** Inferred from those facts; see `status` and `confidence` of each. */
  conclusions: Conclusion[];
  /** Conclusions the user rejected: kept visible so that they can be allowed again. */
  rejected: string[];
  progress: PlayerProgress[];
}

const objectiveId = () => randomId('goal');

/**
 * RS Memory: what the coach knows about one user. Facts come from RS Data, conclusions are worked
 * out again on every read, and only the user's own input is stored (profile, corrections, feedback,
 * goals) plus given recommendations and periodic averages. No AI provider and no network needed.
 */
export class CoachingMemory {
  private readonly doc: Doc<{ records: MemoryRecord[]; quarantine: { reason: string; record: unknown }[] }>;
  private readonly data: DataStore;
  private readonly o: MemoryOptions;
  private readonly now: () => number;

  constructor(storage: DocStorage, data: DataStore, o: MemoryOptions) {
    this.data = data;
    this.o = o;
    this.now = o.now ?? Date.now;
    this.doc = new Doc(storage, 'memory', (raw) => {
      const quarantine = (Array.isArray(raw?.quarantine) ? raw.quarantine : []) as { reason: string; record: unknown }[];
      return { records: sift(MemoryRecord, raw?.records, quarantine), quarantine: quarantine.slice(-20) };
    });
  }

  // ---------------------------------------------------------------- profile

  /** Creates the profile on first use and links a Riot account to it. */
  linkPlayer(profileId: string, playerId: string): Promise<PlayerProfile> {
    return this.doc.update((d) => {
      let r = d.records.find((x) => x.profile.profileId === profileId);
      if (!r) {
        const at = this.now();
        const declared = { games: [], roles: [], champions: [], compositions: [], builds: [], playstyle: [] };
        r = { profile: { profileId, playerIds: [], declared, createdAt: at, updatedAt: at }, corrections: [], feedback: [], recommendations: [], objectives: [], snapshots: [] };
        d.records.push(r);
      }
      if (!r.profile.playerIds.includes(playerId)) {
        r.profile.playerIds.push(playerId);
        r.profile.updatedAt = this.now();
      }
      check(MemoryRecord, r);
      return structuredClone(r.profile);
    });
  }

  /** What the user says about themself. Replaces only the given lists. */
  declare(profileId: string, declared: Partial<PlayerProfile['declared']>): Promise<void> {
    return this.edit(profileId, (r) => {
      r.profile.declared = { ...r.profile.declared, ...declared };
      r.profile.updatedAt = this.now();
    });
  }

  // ---------------------------------------------------------------- reading

  /** Everything known for one player and game in one window. */
  async report(profileId: string, playerId: string, game: GameId, window: WindowKind): Promise<CoachingReport> {
    const record = await this.record(profileId);
    if (!record.profile.playerIds.includes(playerId)) throw new DataError('not_found', 'this player does not belong to this profile');
    const all = await this.data.matches(playerId, game);
    const excluded: Record<string, number> = {};
    const counted = all.filter((m) => {
      const why = excludedBecause(m);
      if (why) excluded[why] = (excluded[why] ?? 0) + 1;
      return !why;
    });
    const w = selectWindow(window, game, counted, this.o.calendar());
    const input: AnalysisInput = {
      game, playerId, matches: w.matches, timelines: await this.data.timelines(playerId), windowKey: window, now: this.now(), benchmark: this.o.benchmark,
    };
    const rejected: string[] = [];
    const conclusions: Conclusion[] = [];
    for (const insight of conclude(input)) {
      check(AnalysisResult, insight);
      const c = record.corrections.find((x) => x.topic === insight.topic);
      if (c?.action === 'reject') rejected.push(insight.topic);
      else conclusions.push({ insight, status: insight.confidence.level === 'high' ? 'supported' : 'tentative', userAction: c?.action ?? null, userText: c?.text ?? null });
    }
    return {
      game, excluded, conclusions, rejected,
      window: { kind: w.kind, status: w.status, matches: w.matches.length, reasons: w.reasons },
      observations: observe(game, w.matches),
      progress: progress(input).map((p) => check(AnalysisResult, p) as PlayerProgress),
    };
  }

  /** The complete stored memory of a profile, for the user to read or take along. */
  async inspect(profileId: string): Promise<{ record: MemoryRecord; matches: MatchSummary[]; recordings: Awaited<ReturnType<DataStore['library']>>['recordings']; derived: Record<string, unknown> }> {
    const record = await this.record(profileId);
    const own = (id: string | null): boolean => id !== null && record.profile.playerIds.includes(id);
    const derived = Object.fromEntries(await Promise.all(record.profile.playerIds.map(async (p) => [p, await this.data.exportDerived(p)] as const)));
    return {
      record, derived,
      matches: (await this.data.matches()).filter((m) => own(m.playerId)),
      recordings: (await this.data.library()).recordings.filter((r) => own(r.playerId)),
    };
  }

  async exportJson(profileId: string): Promise<string> {
    return JSON.stringify({ exportedAt: this.now(), ...(await this.inspect(profileId)) }, null, 2);
  }

  // ---------------------------------------------------------------- correcting

  correct(profileId: string, c: Omit<Correction, 'at'>): Promise<void> {
    return this.edit(profileId, (r) => {
      r.corrections = [...r.corrections.filter((x) => x.topic !== c.topic), { ...c, at: this.now() }];
    });
  }

  removeCorrection(profileId: string, topic: string): Promise<void> {
    return this.edit(profileId, (r) => void (r.corrections = r.corrections.filter((x) => x.topic !== topic)));
  }

  addFeedback(profileId: string, f: Omit<Feedback, 'id' | 'at'>): Promise<void> {
    return this.edit(profileId, (r) => {
      r.feedback = [...r.feedback, { ...f, id: randomId('fb'), at: this.now() }].slice(-300);
    });
  }

  // ---------------------------------------------------------------- recommendations and goals

  addRecommendation(profileId: string, x: { game: GameId; topic: string | null; text: string; confidence: AnalysisConfidence }): Promise<Recommendation> {
    return this.edit(profileId, (r) => {
      const rec: Recommendation = { ...x, id: randomId('rec'), givenAt: this.now() };
      r.recommendations = [...r.recommendations, rec].slice(-200);
      return rec;
    });
  }

  addObjective(profileId: string, x: Pick<TrainingObjective, 'game' | 'title' | 'target' | 'topic' | 'createdBy'>): Promise<TrainingObjective> {
    if (x.target && metric(x.target.metric)?.game !== x.game && !this.o.knownMetric?.(x.target.metric, x.game)) return Promise.reject(new DataError('invalid', `unknown metric "${x.target.metric}"`));
    return this.edit(profileId, (r) => {
      const at = this.now();
      const goal: TrainingObjective = { ...x, id: objectiveId(), status: 'active', createdAt: at, updatedAt: at };
      r.objectives.push(goal);
      return goal;
    });
  }

  setObjectiveStatus(profileId: string, goalId: string, status: TrainingObjective['status']): Promise<void> {
    return this.edit(profileId, (r) => {
      const g = r.objectives.find((x) => x.id === goalId);
      if (!g) throw new DataError('not_found', 'no such goal');
      Object.assign(g, { status, updatedAt: this.now() });
    });
  }

  /**
   * Where a measured goal stands, counting only matches played after it was set. "met" needs 10 of
   * them; the goal itself is only closed by the user.
   */
  async objectiveState(profileId: string, playerId: string, goalId: string): Promise<{ value: number | null; matches: number; state: 'not_measurable' | 'too_early' | 'met' | 'not_met' }> {
    const g = (await this.record(profileId)).objectives.find((x) => x.id === goalId);
    if (!g) throw new DataError('not_found', 'no such goal');
    if (!g.target) return { value: null, matches: 0, state: 'not_measurable' };
    const since = (await this.data.matches(playerId, g.game)).filter((m) => !excludedBecause(m) && (m.playedAt ?? 0) >= g.createdAt);
    const seen = observe(g.game, since).find((o) => o.metric === g.target!.metric);
    if (!seen) return { value: null, matches: 0, state: 'too_early' };
    const met = g.target.comparison === 'at_least' ? seen.value >= g.target.value : seen.value <= g.target.value;
    return { value: seen.value, matches: seen.sampleSize, state: seen.sampleSize < 10 ? 'too_early' : met ? 'met' : 'not_met' };
  }

  /** Stores the averages of the last 20 matches, at most once a week per player and game. */
  async snapshot(profileId: string, playerId: string, game: GameId): Promise<boolean> {
    const at = this.now();
    const matches = (await this.data.matches(playerId, game)).filter((m) => !excludedBecause(m)).slice(0, 20);
    if (matches.length < 10) return false;
    return this.edit(profileId, (r) => {
      const last = r.snapshots.filter((s) => s.playerId === playerId && s.game === game).pop();
      if (last && at - last.at < 7 * 86_400_000) return false;
      const snap: ProgressSnapshot = { game, playerId, at, matches: matches.length, metrics: Object.fromEntries(observe(game, matches).map((o) => [o.metric, o.value])) };
      r.snapshots = [...r.snapshots, snap].slice(-200);
      return true;
    });
  }

  // ---------------------------------------------------------------- deleting

  /** One stored item of the user's memory, by its id (goal, recommendation, feedback). */
  deleteItem(profileId: string, itemId: string): Promise<boolean> {
    return this.edit(profileId, (r) => {
      const size = () => r.objectives.length + r.recommendations.length + r.feedback.length;
      const before = size();
      r.objectives = r.objectives.filter((x) => x.id !== itemId);
      r.recommendations = r.recommendations.filter((x) => x.id !== itemId);
      r.feedback = r.feedback.filter((x) => x.id !== itemId);
      return size() < before;
    });
  }

  /** A match and everything concluded from it (conclusions are never stored; averages are dropped). */
  async deleteMatch(profileId: string, playerId: string, matchId: string): Promise<boolean> {
    if (!(await this.record(profileId)).profile.playerIds.includes(playerId)) throw new DataError('not_found', 'this player does not belong to this profile');
    const found = await this.data.deleteMatch(playerId, matchId);
    if (found) await this.edit(profileId, (r) => void (r.snapshots = r.snapshots.filter((s) => s.playerId !== playerId || !matchId.startsWith(`${s.game}:`))));
    return found;
  }

  /** Forgets the user: memory, matches, timelines and recordings. Old matches are not fetched again. */
  async deleteAll(profileId: string): Promise<void> {
    const { playerIds } = (await this.record(profileId)).profile;
    for (const p of playerIds) await this.data.forgetPlayer(p, this.now());
    // Last, so that a failure above leaves the profile there and the deletion can be repeated.
    await this.doc.update((d) => {
      d.records = d.records.filter((r) => r.profile.profileId !== profileId);
      d.quarantine = [];
    });
  }

  // ----------------------------------------------------------------

  private async record(profileId: string): Promise<MemoryRecord> {
    const r = (await this.doc.read()).records.find((x) => x.profile.profileId === profileId);
    if (!r) throw new DataError('not_found', 'no such profile');
    return r;
  }

  /** Every change is validated before it is written. */
  private edit<R>(profileId: string, change: (r: MemoryRecord) => R): Promise<R> {
    return this.doc.update((d) => {
      const at = d.records.findIndex((x) => x.profile.profileId === profileId);
      if (at < 0) throw new DataError('not_found', 'no such profile');
      const result = change(d.records[at]!);
      d.records[at] = check(MemoryRecord, d.records[at]);
      return result;
    });
  }
}
