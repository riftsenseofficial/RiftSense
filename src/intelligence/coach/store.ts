import * as z from 'zod';
import { GameId, Lane, TrainingObjective, randomId } from '../core/index.ts';
import { Doc, check, sift, type DataStore, type DocStorage } from '../data/store.ts';

/**
 * What the personal coach keeps itself: how it should talk, what the player says they like, conversations,
 * training plans and answers to exercises. Nothing the player only *does* is stored here: observed
 * behaviour is worked out from the matches on every read, so the two can never be mixed up.
 */
const id = z.string().min(1).max(200);
const epochMs = z.number().int().positive();
const words = (max: number) => z.string().trim().min(1).max(max);
const Both = z.strictObject({ en: words(1200), sr: words(1200) });

export const PERSONALITIES = ['professional', 'friendly', 'strict', 'analytical', 'competitive'] as const;
export const Personality = z.enum(PERSONALITIES);
export type Personality = z.infer<typeof Personality>;

export const Settings = z.strictObject({
  personality: Personality,
  /** May the question and the few facts it needs go to the RiftSense server for a written answer. */
  online: z.boolean(),
});
export type Settings = z.infer<typeof Settings>;
export const DEFAULT_SETTINGS: Settings = { personality: 'professional', online: false };

export const PREFERENCE_KINDS = ['role', 'champion', 'build', 'style', 'composition'] as const;
/** Something the player SAYS. Kept with its date and never changed by the analysis. */
export const Preference = z.strictObject({
  id, game: GameId, kind: z.enum(PREFERENCE_KINDS),
  role: Lane.nullable(),
  championId: z.number().int().positive().nullable(),
  /** Item ids of a build. */
  items: z.array(z.number().int().positive()).max(6),
  /** TFT trait id of a composition. */
  traitId: z.string().max(80).nullable(),
  style: z.enum(['aggressive', 'safe', 'farming', 'teamfight', 'reroll', 'fast_levels', 'economy']).nullable(),
  note: z.string().trim().max(300),
  at: epochMs,
}).refine((p) => (p.kind === 'role' ? p.role !== null : p.kind === 'champion' ? p.championId !== null : p.kind === 'build' ? p.championId !== null && p.items.length > 0 : p.kind === 'composition' ? p.traitId !== null : p.style !== null), 'an empty preference');
export type Preference = z.infer<typeof Preference>;

/** One fact an answer rests on. The text is ours, built from the player's own data. */
export const FactRef = z.strictObject({ id: words(12), text: Both, matchId: id.nullable(), tMs: z.number().int().nonnegative().nullable(), round: z.string().max(5).nullable() });
export type FactRef = z.infer<typeof FactRef>;

export const MAX_LINES = 30;
export const Message = z.strictObject({
  id, by: z.enum(['player', 'coach']), at: epochMs,
  /** The player's words, or a written answer in one language. Empty when `lines` holds the answer. */
  text: z.string().max(4000),
  lines: z.array(Both).max(MAX_LINES),
  facts: z.array(FactRef).max(40),
  /** "rules" = built on this computer; "written" = worded by the server and checked against the facts. */
  source: z.enum(['player', 'rules', 'written']),
  status: z.enum(['ok', 'not_enough_data']),
  confidence: z.enum(['insufficient', 'low', 'medium', 'high']).nullable(),
  topic: z.string().max(60).nullable(),
  feedback: z.enum(['helpful', 'not_helpful']).nullable(),
  /** Said through the microphone, so it can be deleted on its own. The sound itself is never kept. */
  spoken: z.literal(true).optional(),
  /** The language the question was asked in, when it is not the language of the app. */
  lang: z.enum(['en', 'sr']).optional(),
});
export type Message = z.infer<typeof Message>;
export const Conversation = z.strictObject({
  id, game: GameId, playerId: id, matchId: id.nullable(), title: words(120), createdAt: epochMs, updatedAt: epochMs, messages: z.array(Message).max(80),
});
export type Conversation = z.infer<typeof Conversation>;

export const OBJECTIVE_KINDS = ['daily', 'five_match', 'weekly', 'champion', 'role', 'tft_economy', 'tft_positioning'] as const;
export const Objective = z.strictObject({
  id, playerId: id, game: GameId, kind: z.enum(OBJECTIVE_KINDS),
  /** Only matches in this role / on this champion / of this set and queue count. */
  role: Lane.nullable(), championId: z.number().int().positive().nullable(), set: z.number().int().positive().nullable(), queueId: z.number().int().nullable(),
  metric: words(60),
  baseline: z.strictObject({ value: z.number(), matches: z.number().int().nonnegative() }).nullable(),
  target: z.strictObject({ comparison: z.enum(['at_least', 'at_most']), value: z.number() }),
  window: z.strictObject({ count: z.number().int().min(1).max(50), days: z.number().int().min(1).max(60).nullable() }),
  title: Both, why: Both, exercise: Both, method: Both,
  /** Pattern it was made from. */
  topic: z.string().max(60).nullable(),
  status: TrainingObjective.shape.status, createdAt: epochMs, closedAt: epochMs.nullable(),
});
export type Objective = z.infer<typeof Objective>;

export const DrillResult = z.strictObject({
  id, playerId: id, game: GameId, drillId: id, kind: words(40), matchId: id, option: words(40),
  /** Whether the facts on the table leaned towards the chosen option. Not "right" or "wrong". */
  leaned: z.boolean(), at: epochMs,
});
export type DrillResult = z.infer<typeof DrillResult>;

export const CoachRecord = z.strictObject({
  profileId: id, settings: Settings,
  preferences: z.array(Preference).max(60), conversations: z.array(Conversation).max(40), objectives: z.array(Objective).max(120), drills: z.array(DrillResult).max(400),
});
export type CoachRecord = z.infer<typeof CoachRecord>;

export const COACH_LIMITS = { conversations: 40, messages: 80, drills: 400, objectives: 120 };
const fresh = (profileId: string): CoachRecord => ({ profileId, settings: { ...DEFAULT_SETTINGS }, preferences: [], conversations: [], objectives: [], drills: [] });

const titleOf = (s: string): string => s.trim().slice(0, 120);

export class CoachStore {
  private readonly doc: Doc<{ records: CoachRecord[]; quarantine: { reason: string; record: unknown }[] }>;
  private readonly now: () => number;
  constructor(storage: DocStorage, data: DataStore, now: () => number = Date.now) {
    this.now = now;
    this.doc = new Doc(storage, 'coach', (raw) => {
      // Conversations and preferences are the player's own words: a broken record is kept aside, not dropped.
      const quarantine = (Array.isArray(raw?.quarantine) ? raw.quarantine : []) as { reason: string; record: unknown }[];
      return { records: sift(CoachRecord, raw?.records, quarantine), quarantine: quarantine.slice(-10) };
    });
    data.attach({
      name: 'coach',
      // A deleted match also leaves conversations and exercises: they quote it.
      remove: (playerId, matchId) => this.doc.update((d) => {
        for (const r of d.records) {
          const own = (x: { playerId: string }) => x.playerId === playerId;
          r.drills = r.drills.filter((x) => !(own(x) && (matchId === null || x.matchId === matchId)));
          if (matchId === null) r.objectives = r.objectives.filter((x) => !own(x));
          r.conversations = r.conversations.filter((c) => !(own(c) && (matchId === null || c.matchId === matchId)));
          if (matchId !== null) for (const c of r.conversations) if (own(c)) c.messages = c.messages.filter((m) => !m.facts.some((f) => f.matchId === matchId));
        }
        if (matchId === null) d.quarantine = [];
      }),
      export: async (playerId) => (await this.doc.read()).records.map((r) => ({
        settings: r.settings, preferences: r.preferences, conversations: r.conversations.filter((c) => c.playerId === playerId), objectives: r.objectives.filter((x) => x.playerId === playerId), drills: r.drills.filter((x) => x.playerId === playerId),
      })),
    });
  }

  async read(profileId: string): Promise<CoachRecord> { return (await this.doc.read()).records.find((r) => r.profileId === profileId) ?? fresh(profileId); }
  private edit<R>(profileId: string, f: (r: CoachRecord) => R): Promise<R> {
    return this.doc.update((d) => {
      let r = d.records.find((x) => x.profileId === profileId);
      if (!r) d.records.push((r = fresh(profileId)));
      const out = f(r);
      d.records[d.records.indexOf(r)] = check(CoachRecord, r);
      return out;
    });
  }

  setSettings(profileId: string, s: Partial<Settings>): Promise<void> { return this.edit(profileId, (r) => void (r.settings = { ...r.settings, ...s })); }

  addPreference(profileId: string, p: Omit<Preference, 'id' | 'at'>): Promise<Preference> {
    return this.edit(profileId, (r) => {
      const next: Preference = { ...p, id: randomId('pref'), at: this.now() };
      const same = (x: Preference) => x.game === p.game && x.kind === p.kind && x.role === p.role && x.championId === p.championId && x.traitId === p.traitId && x.style === p.style && (p.kind !== 'build' || x.items.join() === p.items.join());
      r.preferences = [...r.preferences.filter((x) => !same(x)), next];
      return next;
    });
  }
  removePreference(profileId: string, prefId: string): Promise<void> { return this.edit(profileId, (r) => void (r.preferences = r.preferences.filter((x) => x.id !== prefId))); }

  /** Adds to a conversation, or starts one. The oldest conversation makes room for a new one. */
  say(profileId: string, c: { id: string | null; game: Conversation['game']; playerId: string; matchId: string | null; title: string }, messages: Omit<Message, 'id' | 'at' | 'feedback'>[]): Promise<Conversation> {
    return this.edit(profileId, (r) => {
      const at = this.now(), add = messages.map((m): Message => ({ ...m, id: randomId('msg'), at, feedback: null }));
      const old = r.conversations.find((x) => x.id === c.id);
      const next: Conversation = old
        ? { ...old, updatedAt: at, messages: [...old.messages, ...add].slice(-COACH_LIMITS.messages) }
        : { id: randomId('conv'), game: c.game, playerId: c.playerId, matchId: c.matchId, title: titleOf(c.title) || '…', createdAt: at, updatedAt: at, messages: add };
      r.conversations = [next, ...r.conversations.filter((x) => x.id !== next.id)].slice(0, COACH_LIMITS.conversations);
      return structuredClone(next);
    });
  }
  removeConversation(profileId: string, convId: string): Promise<void> { return this.edit(profileId, (r) => void (r.conversations = r.conversations.filter((x) => x.id !== convId))); }
  /** Everything said through the microphone, with its answers. What was typed stays. Returns the number of questions. */
  removeSpoken(profileId: string): Promise<number> {
    return this.edit(profileId, (r) => {
      let n = 0;
      for (const c of r.conversations) {
        if (c.messages.some((m) => m.spoken) && c.title === titleOf(c.messages.find((m) => m.spoken)!.text)) c.title = '…';
        n += c.messages.filter((m) => m.spoken && m.by === 'player').length;
        c.messages = c.messages.filter((m) => !m.spoken);
      }
      r.conversations = r.conversations.filter((c) => c.messages.length);
      return n;
    });
  }
  rate(profileId: string, convId: string, messageId: string, feedback: Message['feedback']): Promise<void> {
    return this.edit(profileId, (r) => { const m = r.conversations.find((c) => c.id === convId)?.messages.find((x) => x.id === messageId); if (m && m.by === 'coach') m.feedback = feedback; });
  }

  /** The same goal is not started twice. */
  start(profileId: string, o: Omit<Objective, 'id' | 'status' | 'createdAt' | 'closedAt'>): Promise<Objective> {
    return this.edit(profileId, (r) => {
      const running = r.objectives.find((x) => x.status === 'active' && x.playerId === o.playerId && x.kind === o.kind && x.metric === o.metric && x.championId === o.championId && x.role === o.role);
      if (running) return running;
      const next: Objective = { ...o, id: randomId('obj'), status: 'active', createdAt: this.now(), closedAt: null };
      r.objectives = [next, ...r.objectives].slice(0, COACH_LIMITS.objectives);
      return next;
    });
  }
  close(profileId: string, objectiveId: string, status: 'achieved' | 'dropped'): Promise<void> {
    return this.edit(profileId, (r) => { const o = r.objectives.find((x) => x.id === objectiveId); if (o) Object.assign(o, { status, closedAt: this.now() }); });
  }
  removeObjective(profileId: string, objectiveId: string): Promise<void> { return this.edit(profileId, (r) => void (r.objectives = r.objectives.filter((x) => x.id !== objectiveId))); }

  addDrill(profileId: string, d: Omit<DrillResult, 'id' | 'at'>): Promise<void> {
    return this.edit(profileId, (r) => void (r.drills = [{ ...d, id: randomId('ex'), at: this.now() }, ...r.drills].slice(0, COACH_LIMITS.drills)));
  }

  /** Everything the coach stored for this profile. Matches are deleted through RS Memory. */
  forget(profileId: string): Promise<void> { return this.doc.update((d) => { d.records = d.records.filter((r) => r.profileId !== profileId); d.quarantine = []; }); }
}
