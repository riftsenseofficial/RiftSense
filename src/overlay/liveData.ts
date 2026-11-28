import { getDDragonState } from '../services/ddragon';
import type { GameEvent, LiveGame, LiveItem, LivePlayer, Team } from '../types/live';

/**
 * Pure helpers for the in-game modules (Inhibitor Timers, Spell Tracker, Real-Time Stats, Gold &
 * Item Comparison, Healing Tracker). Everything is derived from the ONE Live Client sample the
 * Rust poller sends every second (live:game-data): no module polls, fetches or keeps a timer of
 * its own, so ten modules cost the same as one. Only data the Live Client API really exposes is
 * used; where the API has no number (other players' gold, runes), it says so in the UI.
 */

export const MAP_HOWLING_ABYSS = 12;
export const isAram = (g: LiveGame | null | undefined) => g?.mapNumber === MAP_HOWLING_ABYSS || g?.gameMode === 'ARAM';

export const fmt = (sec: number) => {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export const teamOf = (g: LiveGame): Team | null => g.active?.team || g.players.find((p) => p.isActive)?.team || null;

// ------------------------------------------------------------------ items

/** Full gold value of an item (Data Dragon total cost), falling back to the Live Client price. */
export function itemValue(it: LiveItem): number {
  const dd = getDDragonState().data?.items[it.id];
  const unit = dd?.gold || it.price || 0;
  return unit * Math.max(1, it.count);
}
export const playerItemValue = (p: LivePlayer) => p.items.reduce((n, it) => n + itemValue(it), 0);

export function teamItemValue(g: LiveGame, team: Team): number {
  return g.players.filter((p) => p.team === team).reduce((n, p) => n + playerItemValue(p), 0);
}

// ------------------------------------------------------------------ inhibitors

export const INHIB_RESPAWN = 300;

export interface InhibTimer {
  key: string;
  /** Team that OWNS the inhibitor (it respawns for them). */
  team: 'ORDER' | 'CHAOS';
  lane: 'Top' | 'Mid' | 'Bot';
  respawnAt: number;
}

/** "Barracks_T1_L1" -> ORDER top. T1 = blue side (ORDER), T2 = red side; L / C / R = top / mid / bot. */
function inhibOf(target: string | undefined): Omit<InhibTimer, 'respawnAt'> | null {
  const m = /Barracks_T([12])_([LCR])/i.exec(target ?? '');
  if (!m) return null;
  const lane = m[2]!.toUpperCase() === 'L' ? 'Top' : m[2]!.toUpperCase() === 'C' ? 'Mid' : 'Bot';
  return { key: `${m[1]}${m[2]!.toUpperCase()}`, team: m[1] === '1' ? 'ORDER' : 'CHAOS', lane };
}

/** Destroyed inhibitors that are still down, soonest respawn first (InhibKilled / InhibRespawned events). */
export function inhibTimers(events: GameEvent[] | undefined, now: number): InhibTimer[] {
  const down = new Map<string, InhibTimer>();
  for (const e of events ?? []) {
    const i = inhibOf(e.target);
    if (!i) continue;
    if (e.name === 'InhibKilled') down.set(i.key, { ...i, respawnAt: e.time + INHIB_RESPAWN });
    else if (e.name === 'InhibRespawned') down.delete(i.key);
  }
  return [...down.values()].filter((t) => t.respawnAt > now).sort((a, b) => a.respawnAt - b.respawnAt);
}

// ------------------------------------------------------------------ summoner spells

/** Base cooldowns (seconds) by the Live Client display name. */
const SPELL_CD: [RegExp, number][] = [
  [/^flash/i, 300],
  [/unleashed teleport/i, 330],
  [/teleport/i, 360],
  [/^ignite/i, 180],
  [/^heal/i, 240],
  [/^barrier/i, 180],
  [/^exhaust/i, 240],
  [/^cleanse/i, 240],
  [/^ghost/i, 240],
  [/smite/i, 90],
  [/^clarity/i, 240],
  [/^mark|^dash|snowball/i, 80],
];
const IONIAN_BOOTS = 3158;
/** Howling Abyss gives every player 70 summoner spell haste. */
const ARAM_SUMMONER_HASTE = 70;

export function spellCooldown(name: string, p: LivePlayer, aram: boolean): number | null {
  const base = SPELL_CD.find(([re]) => re.test(name))?.[1];
  if (!base) return null;
  const haste = (p.items.some((i) => i.id === IONIAN_BOOTS) ? 10 : 0) + (aram ? ARAM_SUMMONER_HASTE : 0);
  return Math.round((base * 100) / (100 + haste));
}

/** Summoner spell icon by its Live Client display name ("Flash", "Unleashed Teleport"). */
export function spellIcon(name: string): string | undefined {
  const data = getDDragonState().data;
  if (!data) return undefined;
  const clean = name.replace(/^unleashed\s+/i, '').replace(/^primal\s+/i, '').toLowerCase();
  const s = Object.values(data.spells).find((x) => x.name.toLowerCase() === clean);
  return s ? `https://ddragon.leagueoflegends.com/cdn/${data.version}/img/spell/${s.icon}` : undefined;
}

/** Ultimate rank from champion level (6 / 11 / 16): the Live Client API doesn't give enemy ranks. */
export const ultRank = (level: number) => (level >= 16 ? 3 : level >= 11 ? 2 : level >= 6 ? 1 : 0);

// ------------------------------------------------------------------ healing

/** Items that heal a lot without a Life Steal / Omnivamp tag. */
const HEAL_ITEMS = new Set([3065, 3083, 3107, 6617, 6620, 3109, 2065, 3740, 6610, 3074, 3153, 3072, 4633, 6673, 6692]);
/** Grievous Wounds items. */
export const ANTIHEAL_ITEMS = new Set([3123, 3033, 6609, 3076, 3075, 3916, 3165, 3011, 6695]);

export function isHealingItem(id: number): boolean {
  if (HEAL_ITEMS.has(id)) return true;
  const tags = getDDragonState().data?.items[id]?.tags ?? [];
  return tags.includes('LifeSteal') || tags.includes('SpellVamp');
}

export const hasIgnite = (p: LivePlayer) => p.spells.some((s) => /ignite/i.test(s));
export const antiHealOf = (p: LivePlayer) => p.items.filter((i) => ANTIHEAL_ITEMS.has(i.id));

// ------------------------------------------------------------------ rank benchmarks

/**
 * Typical CS/min and Gold/min of a laner per rank (public ranked averages, rounded). Junglers
 * farm ~15 % less, supports have almost no CS and ~30 % less gold. These are estimates, shown as
 * such: the Live Client API has no "average of your rank on this champion".
 */
const BENCH: Record<string, { cs: number; gold: number }> = {
  IRON: { cs: 4.6, gold: 330 },
  BRONZE: { cs: 5.1, gold: 345 },
  SILVER: { cs: 5.6, gold: 360 },
  GOLD: { cs: 6.0, gold: 375 },
  PLATINUM: { cs: 6.4, gold: 388 },
  EMERALD: { cs: 6.8, gold: 400 },
  DIAMOND: { cs: 7.2, gold: 415 },
  MASTER: { cs: 7.6, gold: 428 },
  GRANDMASTER: { cs: 7.9, gold: 435 },
  CHALLENGER: { cs: 8.2, gold: 442 },
};

export function benchmark(tier: string | null | undefined, position: string | null | undefined): { cs: number; gold: number; tier: string } {
  const t = tier && BENCH[tier] ? tier : 'GOLD';
  const b = BENCH[t]!;
  if (position === 'UTILITY') return { cs: 1.2, gold: Math.round(b.gold * 0.7), tier: t };
  if (position === 'JUNGLE') return { cs: +(b.cs * 0.85).toFixed(1), gold: Math.round(b.gold * 0.95), tier: t };
  return { ...b, tier: t };
}

/** Gold earned so far: gold in the pocket + value of the items bought (500 starting gold excluded). */
export function goldEarned(g: LiveGame): number {
  const me = g.players.find((p) => p.isActive);
  const items = me ? playerItemValue(me) : 0;
  return Math.max(0, (g.active?.currentGold ?? 0) + items - 500);
}
