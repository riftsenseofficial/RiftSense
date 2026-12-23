export { comparePatch } from './version.ts';
import * as z from 'zod';
import type { PatchData, Part } from '../theory/types.ts';
import type { SetData, SetRules } from '../tft/types.ts';

/**
 * What an update may contain. Strict on purpose: an unknown field, a missing section or a number that is
 * not finite stops the update. The same check runs in the pipeline before a release exists and in the
 * app before a downloaded file is used.
 */

/** Raised when the shape of a pack changes. An app only takes the formats it knows; the rest needs an app update. */
export const PACK_FORMAT = 1;

const n = z.number(); // zod refuses NaN and infinity
const s = z.string().max(6000);
const name = z.string().min(1).max(200);
const patch = z.string().regex(/^\d{1,3}\.\d{1,3}$/);
/** Keys that would reach into an object's prototype are refused. */
const key = z.string().max(120).refine((k) => k !== '__proto__' && k !== 'constructor' && k !== 'prototype');
const rec = <T extends z.ZodType>(v: T) => z.record(key, v);
const Sha = z.string().regex(/^[0-9a-f]{64}$/);

// ------------------------------------------------------------------ League of Legends

const stat = z.enum(['ap', 'armor', 'ad', 'bonusAs', 'mr', 'ms', 'critChance', 'critDamage', 'hp', 'lethality']);
const PartSchema: z.ZodType<Part> = z.lazy(() => z.union([
  z.strictObject({ k: z.literal('n'), v: n }), z.strictObject({ k: z.literal('v'), v: s }), z.strictObject({ k: z.literal('ref'), v: s }),
  z.strictObject({ k: z.literal('s'), s: stat, f: z.enum(['total', 'base', 'bonus']), c: PartSchema }),
  z.strictObject({ k: z.literal('lvl'), a: n, b: n, curve: z.boolean().optional() }), z.strictObject({ k: z.literal('lvlv'), a: s, b: s }),
  z.strictObject({ k: z.literal('bp'), a: n, per: n, at: z.array(z.tuple([n, n, n])) }),
  z.strictObject({ k: z.enum(['+', '*']), p: z.array(PartSchema) }),
  z.strictObject({ k: z.literal('unknown'), type: s, stat: n.optional() }),
]) as z.ZodType<Part>);
const calcs = rec(z.strictObject({ parts: z.array(PartSchema), mult: PartSchema.optional(), ranged: PartSchema.optional() }));
const sig = z.string().regex(/^[0-9a-f]{12}$/);
const Champion = z.strictObject({
  key: n.int(), name, resource: s, tags: z.array(s), windup: n.nullable(),
  ...(Object.fromEntries(['hp', 'hpG', 'ad', 'adG', 'armor', 'armorG', 'mr', 'mrG', 'as', 'asRatio', 'asG', 'hpReg', 'hpRegG', 'ms', 'range', 'crit', 'mp', 'mpG', 'mpReg', 'mpRegG'].map((k) => [k, n]))),
});
const Spell = z.strictObject({ cd: z.array(n), cost: z.array(n), castTime: n.nullable(), castTimeOld: n.nullable(), channel: n.nullable(), values: rec(z.array(n)), calcs, sig });
const slot = z.strictObject({ spell: s.nullable(), name: s, maxRank: n.int(), icon: s });
const Kit = z.strictObject({ slots: z.strictObject({ Q: slot, W: slot, E: slot, R: slot }), passive: z.strictObject({ name: s, icon: s, spell: s.nullable() }), spells: rec(Spell) });
const Item = z.strictObject({
  name, total: n.min(0), base: n.min(0), from: z.array(n), into: z.array(n), depth: n, boots: z.boolean(), unique: z.boolean(), stats: rec(n), values: rec(n), calcs,
  groups: z.array(s), text: s, otherStats: z.array(s).optional(), needs: s.optional(), only: z.array(s).optional(), champion: s.optional(), sig,
});
const Rune = z.strictObject({ name, icon: s, values: rec(n), calcs, text: s, sig });
const Theory = z.strictObject({
  format: z.literal(1), patch, gameVersion: s, ddragon: s, champions: rec(Champion), kits: rec(Kit), items: rec(Item), groups: rec(n), runes: rec(Rune),
  styles: z.array(z.strictObject({ id: n, name, keystones: z.array(n), rows: z.array(z.array(n)) })), shards: z.array(z.array(n)),
  conflicts: z.array(z.strictObject({ what: s, game: n.nullable(), ddragon: n.nullable() })),
}) as unknown as z.ZodType<PatchData>;

const SummonerSpell = z.strictObject({ key: n.int(), name, level: n, cooldown: n.min(0), range: n, values: rec(n), calcs, text: s, sig });
const Monster = z.strictObject({ name, stats: rec(n), sig });
const Experience = z.strictObject({
  total: z.array(n).min(1), kill: z.array(n), minionShare: z.array(n),
  respawn: z.strictObject({ seconds: z.array(n).min(1), scalingFrom: n, scalingEvery: n, scalingCap: n, points: z.array(z.strictObject({ from: n, increase: n })) }),
  killGold: z.strictObject({ perLevel: z.array(n).min(1), firstBlood: n }).nullable(),
});
/** Something the data does not explain. `known` = the same gap as always, not something new to review. */
export const Pending = z.strictObject({ id: name, reason: s, known: z.boolean().optional() });
export type Pending = z.infer<typeof Pending>;
const Icons = z.strictObject({ version: s, files: rec(z.string().max(40)) });

const common = { format: z.literal(PACK_FORMAT), version: z.string().regex(/^[\d.-]{3,20}$/), patch, build: name, notes: z.string().url().nullable(), pending: z.array(Pending) };
export const LolPack = z.strictObject({ kind: z.literal('lol'), ...common, theory: Theory, spells: rec(SummonerSpell), jungle: rec(Monster), objectives: rec(Monster), experience: Experience, icons: Icons });
export type LolPack = z.infer<typeof LolPack>;

// ------------------------------------------------------------------ Teamfight Tactics

const UnitStats = z.strictObject({ hp: n, ad: n, armor: n, mr: n, as: n, crit: n, critDamage: n, mana: n, startMana: n, range: n, moveSpeed: n.nullable() });
const Unit = z.strictObject({
  id: name, name, cost: n.int().min(0).max(12), range: n.nullable(), role: s.nullable(), traits: z.array(s), unlock: z.boolean().nullable(), stats: UnitStats.nullable(),
  ability: z.strictObject({ name: s, text: s, scales: z.array(s), vars: rec(z.array(n)) }).nullable(),
});
const TftItem = z.strictObject({
  id: name, name, kind: z.enum(['component', 'completed', 'emblem', 'radiant', 'artifact', 'support', 'other']), recipe: z.array(s).length(2).nullable(), unique: z.boolean(),
  traits: z.array(s), vars: rec(n), text: s, carried: z.boolean().optional(), base: s.optional(),
});
const Set_ = z.strictObject({
  set: n.int().min(1), name, patch: s, detail: z.enum(['full', 'names']), source: s, units: z.array(Unit).min(1),
  traits: z.array(z.strictObject({ id: name, name, text: s, levels: z.array(z.strictObject({ min: n, vars: rec(n) })) })).min(1), items: z.array(TftItem).min(1),
  roleItems: rec(z.array(s)), icons: z.strictObject({ version: s, units: rec(s) }).optional(),
}) as unknown as z.ZodType<SetData>;

const perLevel = z.record(z.string().regex(/^\d{1,2}$/), n);
const sourced = <T extends z.ZodType>(v: T) => z.strictObject({ value: v, trust: z.enum(['verified', 'assumed']), source: s, note: z.strictObject({ en: s, sr: s }).optional() });
const Odds = z.record(z.string().regex(/^\d{1,2}$/), z.array(n).min(1));
const Rules = z.strictObject({
  set: n.int(), patch: s, odds: sourced(Odds), poolCopies: sourced(perLevel), poolUnits: sourced(perLevel), shopSlots: n, rerollCost: n, xpToNext: sourced(perLevel), maxLevel: n, xpPerBuy: n, xpBuyCost: n,
  passiveXp: n, baseIncome: n, interestStep: n, maxInterest: n, streak: sourced(z.array(z.strictObject({ from: n, gold: n }))), winGold: n, playerHealth: n, stageDamage: sourced(perLevel), roundsPerStage: n,
  board: z.strictObject({ rows: n.int().min(1).max(8), cols: n.int().min(1).max(12) }), bench: n, itemsPerUnit: n,
}) as unknown as z.ZodType<SetRules>;
const streak = z.array(z.strictObject({ from: n, gold: n }));
export const TftPack = z.strictObject({
  kind: z.literal('tft'), ...common, set: Set_, live: z.boolean(), augments: z.array(z.strictObject({ id: name, name, text: s, vars: rec(n) })),
  /** As the game file states them; null = not in the files of this build. */
  odds: Odds.nullable(), streak: z.strictObject({ win: streak, loss: streak }).nullable(),
  /** null = nobody has written down the economy of this set yet, so nothing is calculated with it. */
  rules: Rules.nullable(),
});
export type TftPack = z.infer<typeof TftPack>;

export const Pack = z.discriminatedUnion('kind', [LolPack, TftPack]);
export type Pack = LolPack | TftPack;

/** One line per thing that has its own current release: the game, or one TFT set. */
export const lineOf = (p: Pack): string => (p.kind === 'lol' ? 'lol' : `tft-${p.set.set}`);
export const LINE = /^(lol|tft-\d{1,3})$/;

// ------------------------------------------------------------------ what the server offers the app

export const Release = z.object({
  sha256: Sha, game: z.enum(['lol', 'tft']), line: z.string().regex(LINE), version: name, patch, tftSet: n.int().nullable(), revision: n.int().min(1), format: n.int(), size: n.int().min(1), live: z.boolean(),
  /** Mechanics whose changed description a person has read and accepted: id -> fingerprint. */
  approved: rec(z.string().max(200)),
  /** Mechanics switched off from the server until the app is corrected. */
  disabled: z.array(z.string().max(120)),
  /** For a correction of data that was already out: what is different, so old results can be marked. */
  corrected: z.array(z.string().max(160)),
});
export type Release = z.infer<typeof Release>;
export const Manifest = z.object({ v: z.literal(1), releases: z.array(Release).max(400) });
export type Manifest = z.infer<typeof Manifest>;

/** First problems of a refused pack, readable by a person. */
export const problemsOf = (e: z.ZodError, max = 12): string[] => e.issues.slice(0, max).map((i) => `${i.path.join('.') || 'pack'}: ${i.message}`);
