import { PROFILES, deriveProfile } from './profiles';
import type { DraftChampion, DraftDD, Rating, TacticalProfile } from './types';
import type { Build } from '../types/build';
import type { LiveGame, LivePlayer, Objective } from '../types/live';

/** Data Dragon slice this engine needs (structural, so tests / previews can mock it). */
export interface LiveItemInfo {
  name: string;
  gold: number;
  base: number;
  from: number[];
  tags: string[];
}
export interface LiveDD extends Omit<DraftDD, 'item'> {
  item: (id: number | null | undefined) => LiveItemInfo | undefined;
}

// ---------------------------------------------------------------- output types

export interface EnemyDamage {
  adPercent: number;
  apPercent: number;
  truePercent: number;
  healingThreat: Rating | 'Medium';
  healers: string[];
}

export interface ShopAdvice {
  itemId: number;
  name: string;
  /** One sentence, e.g. "Buy Zhonya's Hourglass — enemy Zed & Rengar hold 68% of enemy kills." */
  reason: string;
}

export interface GoldSpike {
  target: { itemId: number; name: string; cost: number } | null;
  gold: number;
  missing: number;
  ready: boolean;
  /** 0-1 */
  progress: number;
  message: string;
}

export interface ObjectiveAlert {
  kind: Objective['kind'];
  /** Seconds until (re)spawn; null when no countdown applies. */
  secondsUntil: number | null;
  phase: 'countdown' | 'prespawn' | 'up' | 'taken';
  detail: string | null;
}

export interface TrinketAlert {
  severity: 'info' | 'urgent';
  title: string;
  detail: string;
  /** Data Dragon item the alert is about (Control Ward / swap target), for the icon. */
  itemId?: number;
}

export interface LiveAnalysis {
  enemyDamage: EnemyDamage;
  advice: ShopAdvice[];
  goldSpike: GoldSpike;
  objectives: ObjectiveAlert[];
  trinket: TrinketAlert | null;
}

export const PRESPAWN_ALERT_SECONDS = 15;

export const fmtClock = (sec: number): string => {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

// ---------------------------------------------------------------- helpers

const byName = new WeakMap<object, Map<string, DraftChampion>>();
/** Live Client player -> champion: by the Data Dragon id first (any client language), then by name. */
function championByName(dd: LiveDD, p: { championName: string; championId?: string }): DraftChampion | undefined {
  const all = dd.allChampions();
  let m = byName.get(all);
  if (!m) {
    m = new Map(all.flatMap((c) => [[`id:${c.id.toLowerCase()}`, c], [c.name.toLowerCase(), c]] as [string, DraftChampion][]));
    byName.set(all, m);
  }
  return (p.championId ? m.get(`id:${p.championId.toLowerCase()}`) : undefined) ?? m.get(p.championName.toLowerCase());
}

function profileFor(dd: LiveDD, p: { championName: string; championId?: string }): TacticalProfile | undefined {
  const c = championByName(dd, p);
  return c ? (PROFILES[c.id] ?? deriveProfile(c.tags)) : undefined;
}

const AD_TAGS = ['Damage', 'CriticalStrike', 'AttackSpeed'];
const HEAL_TAGS = ['LifeSteal', 'SpellVamp'];

/** AD / AP split of a player's CURRENT items, weighted by gold. Null when they own no damage item. */
function itemDamageMix(p: LivePlayer, dd: LiveDD): { ad: number; ap: number; gold: number } | null {
  let ad = 0;
  let ap = 0;
  for (const it of p.items) {
    const info = dd.item(it.id);
    if (!info) continue;
    const isAP = info.tags.includes('SpellDamage');
    const isAD = AD_TAGS.some((t) => info.tags.includes(t));
    if (isAP && isAD) { ad += info.gold / 2; ap += info.gold / 2; }
    else if (isAP) ap += info.gold;
    else if (isAD) ad += info.gold;
  }
  const gold = ad + ap;
  return gold > 0 ? { ad, ap, gold } : null;
}

interface Threat {
  p: LivePlayer;
  profile: TacticalProfile | undefined;
  weight: number;
  healer: boolean;
}

function analyzeEnemies(enemies: LivePlayer[], dd: LiveDD): { dmg: EnemyDamage; threats: Threat[]; totalKills: number } {
  const threats: Threat[] = enemies.map((p) => {
    const profile = profileFor(dd, p);
    const lifesteal = p.items.some((i) => dd.item(i.id)?.tags.some((t) => HEAL_TAGS.includes(t)));
    return {
      p,
      profile,
      weight: Math.max(0.4, 1 + 1.5 * p.kills + 0.5 * p.assists - 0.3 * p.deaths),
      healer: Boolean(profile?.flags.includes('heal')) || lifesteal,
    };
  });

  let ad = 0, ap = 0, tru = 0, wSum = 0, healW = 0;
  for (const t of threats) {
    const base = t.profile?.dmg ?? [50, 45, 5];
    const items = itemDamageMix(t.p, dd);
    let mix: [number, number, number] = [base[0], base[1], base[2]];
    if (items) {
      // Trust what they actually bought more as they spend more (full trust ≈ 3000g of damage items).
      const trust = Math.min(1, items.gold / 3000) * 0.7;
      const itemAD = (items.ad / items.gold) * (100 - base[2]);
      const itemAP = (items.ap / items.gold) * (100 - base[2]);
      mix = [base[0] * (1 - trust) + itemAD * trust, base[1] * (1 - trust) + itemAP * trust, base[2]];
    }
    ad += mix[0] * t.weight; ap += mix[1] * t.weight; tru += mix[2] * t.weight;
    wSum += t.weight;
    if (t.healer) healW += t.weight;
  }

  const adP = wSum ? Math.round(ad / wSum) : 0;
  const truP = wSum ? Math.round(tru / wSum) : 0;
  const heal = wSum ? healW / wSum : 0;
  const totalKills = enemies.reduce((s, p) => s + p.kills, 0);

  return {
    dmg: {
      adPercent: adP,
      apPercent: wSum ? Math.max(0, 100 - adP - truP) : 0,
      truePercent: truP,
      healingThreat: heal >= 0.35 ? 'High' : heal >= 0.15 ? 'Medium' : 'Low',
      healers: threats.filter((t) => t.healer).sort((a, b) => b.weight - a.weight).map((t) => t.p.championName),
    },
    threats,
    totalKills,
  };
}

// ---------------------------------------------------------------- counter-item lists

type Lists = NonNullable<Build['items']>['situational'];

/** Used only when no build is stored: coarse picks from the player's damage type. */
function fallbackLists(profile: TacticalProfile | undefined): Lists {
  const ap = (profile?.dmg[1] ?? 0) > (profile?.dmg[0] ?? 0);
  return {
    antiBurst: ap ? [3157, 3102] : [3026, 3156],
    antiHeal: ap ? [3916, 3165] : [3123, 3033],
    antiAD: ap ? [3157, 3143] : [6333, 3026],
    antiAP: [3102, 3156],
    antiTank: ap ? [3135, 6653] : [3036, 3071],
  };
}

function buildAdvice(
  enemies: LivePlayer[],
  stats: ReturnType<typeof analyzeEnemies>,
  lists: Lists,
  owned: Set<number>,
  dd: LiveDD,
): ShopAdvice[] {
  const out: ShopAdvice[] = [];
  const pick = (ids: number[] | undefined): { id: number; name: string } | null => {
    for (const id of ids ?? []) {
      const info = dd.item(id);
      if (info && !owned.has(id) && !out.some((o) => o.itemId === id)) return { id, name: info.name };
    }
    return null;
  };
  const push = (ids: number[] | undefined, reason: (name: string) => string) => {
    const it = pick(ids);
    if (it && out.length < 2) out.push({ itemId: it.id, name: it.name, reason: reason(it.name) });
  };

  // 1) Anti-burst: a couple of burst/dive champions own most of the enemy kills.
  const byKills = [...stats.threats].sort((a, b) => b.p.kills - a.p.kills);
  const top2 = byKills.slice(0, 2).filter((t) => t.p.kills > 0);
  const top2Kills = top2.reduce((s, t) => s + t.p.kills, 0);
  const share = stats.totalKills > 0 ? top2Kills / stats.totalKills : 0;
  const burstOnTop = top2.some((t) => t.profile?.flags.includes('burst') || t.profile?.flags.includes('dive'));
  if (stats.totalKills >= 3 && share >= 0.5 && burstOnTop) {
    const names = top2.map((t) => t.p.championName).join(' & ');
    push(lists.antiBurst, (n) => `Buy ${n} — enemy ${names} hold ${Math.round(share * 100)}% of enemy kills.`);
  }

  // 2) Anti-heal
  if (stats.dmg.healingThreat !== 'Low') {
    const who = stats.dmg.healers.slice(0, 2).join(' & ');
    push(lists.antiHeal, (n) => `Buy ${n} — enemy healing (${who}) is ${stats.dmg.healingThreat.toLowerCase()} threat.`);
  }

  // 3) One-sided damage
  if (stats.dmg.adPercent >= 62) push(lists.antiAD, (n) => `Buy ${n} — ${stats.dmg.adPercent}% of enemy damage is physical.`);
  else if (stats.dmg.apPercent >= 62) push(lists.antiAP, (n) => `Buy ${n} — ${stats.dmg.apPercent}% of enemy damage is magic.`);

  // 4) Tanky enemies
  const tanks = stats.threats.filter((t) => t.profile?.flags.includes('tank')).length;
  if (tanks >= 2) push(lists.antiTank, (n) => `Buy ${n} — ${tanks} tanky enemies are soaking your damage.`);

  void enemies;
  return out;
}

// ---------------------------------------------------------------- gold spike

/** Gold still needed for `id`, crediting components already owned (consumed from `owned`). */
export function remainingCost(id: number, owned: Map<number, number>, dd: LiveDD, depth = 0): number {
  const info = dd.item(id);
  if (!info || depth > 4) return 0;
  const have = owned.get(id) ?? 0;
  if (have > 0) {
    owned.set(id, have - 1);
    return 0;
  }
  if (info.from.length === 0) return info.gold;
  return info.base + info.from.reduce((sum, c) => sum + remainingCost(c, owned, dd, depth + 1), 0);
}

function goldSpike(gold: number, build: Build | null, ownedIds: number[], dd: LiveDD): GoldSpike {
  if (!build) {
    return { target: null, gold: Math.floor(gold), missing: 0, ready: false, progress: 0, message: 'Pick a build in Live Draft to track power spikes' };
  }
  const have = new Map<number, number>();
  ownedIds.forEach((id) => have.set(id, (have.get(id) ?? 0) + 1));

  const targetId = build.items.core.find((id) => dd.item(id) && !ownedIds.includes(id));
  if (!targetId) {
    return { target: null, gold: Math.floor(gold), missing: 0, ready: false, progress: 1, message: 'Core build complete' };
  }
  const cost = remainingCost(targetId, new Map(have), dd);
  const name = dd.item(targetId)?.name ?? `Item ${targetId}`;
  const missing = Math.max(0, Math.ceil(cost - gold));
  const ready = cost > 0 && gold >= cost;
  return {
    target: { itemId: targetId, name, cost },
    gold: Math.floor(gold),
    missing,
    ready,
    progress: cost > 0 ? Math.min(1, gold / cost) : 1,
    message: ready ? 'Optimal Recall Spike Ready!' : `${missing}g to ${name}`,
  };
}

// ---------------------------------------------------------------- objectives + trinket

function objectiveAlerts(objectives: Objective[], now: number): ObjectiveAlert[] {
  const out: ObjectiveAlert[] = [];
  for (const o of objectives) {
    if (o.status === 'expired') continue;
    const until = o.spawnAt !== null ? o.spawnAt - now : null;
    let phase: ObjectiveAlert['phase'];
    if (o.status === 'taken') phase = 'taken';
    else if (o.status === 'up') phase = 'up';
    else phase = until !== null && until <= PRESPAWN_ALERT_SECONDS ? 'prespawn' : 'countdown';
    out.push({ kind: o.kind, secondsUntil: until !== null && until > 0 ? until : null, phase, detail: o.detail });
  }
  return out;
}

const STEALTH_WARD = 3340;
const CONTROL_WARD = 2055;

function trinketAlert(game: LiveGame, me: LivePlayer | undefined, alerts: ObjectiveAlert[], gold: number, dd: LiveDD): TrinketAlert | null {
  if (!me) return null;

  // Objective about to spawn: vision matters now.
  const soon = alerts
    .filter((a) => a.phase !== 'taken' && a.secondsUntil !== null && a.secondsUntil <= 60 && a.kind !== 'Voidgrubs')
    .sort((a, b) => (a.secondsUntil ?? 0) - (b.secondsUntil ?? 0))[0];
  if (soon && soon.secondsUntil !== null) {
    const hasControl = me.items.some((i) => i.id === CONTROL_WARD);
    const trinket = me.items.find((i) => i.slot === 6);
    // v2.10.0 (Riot policy): facts about YOUR items only, no orders ("ward the pit").
    const detail = hasControl
      ? 'You have a Control Ward.'
      : gold >= 75
        ? 'No Control Ward yet, you have the 75g.'
        : trinket?.canUse === false
          ? 'No Control Ward, trinket on cooldown.'
          : 'No Control Ward, trinket ready.';
    return {
      severity: soon.secondsUntil <= 30 ? 'urgent' : 'info',
      title: `${soon.kind} spawns in ${fmtClock(soon.secondsUntil)}`,
      detail,
      itemId: hasControl || gold >= 75 ? CONTROL_WARD : trinket?.id ?? STEALTH_WARD,
    };
  }

  // Level 9+: the starting Stealth Ward trinket can be swapped.
  const trinket = me.items.find((i) => i.slot === 6);
  if (me.level >= 9 && trinket?.id === STEALTH_WARD) {
    const sweeper = me.position === 'JUNGLE' || me.position === 'UTILITY';
    const id = sweeper ? 3364 : 3363;
    const name = dd.item(id)?.name ?? (sweeper ? 'Oracle Lens' : 'Farsight Alteration');
    return { severity: 'info', title: `Level ${me.level}: swap your trinket`, detail: `Swap Stealth Ward for ${name} next time you recall.`, itemId: id };
  }
  void game;
  return null;
}

// ---------------------------------------------------------------- public API

export interface LiveContext {
  dd: LiveDD;
  /** The build chosen in Live Draft. Ignored if it belongs to a different champion. */
  build: Build | null;
}

export function analyzeLive(game: LiveGame, ctx: LiveContext): LiveAnalysis | null {
  const me = game.players.find((p) => p.isActive);
  const active = game.active;
  if (!me || !active) return null;

  const enemies = game.players.filter((p) => p.team !== me.team);
  const stats = analyzeEnemies(enemies, ctx.dd);
  const myChamp = championByName(ctx.dd, me);
  const myProfile = profileFor(ctx.dd, me);

  const build = ctx.build && (ctx.build.championId === 0 || ctx.build.championId === myChamp?.key) ? ctx.build : null;
  const lists: Lists = { ...fallbackLists(myProfile), ...(build?.items.situational ?? {}) };
  const ownedIds = me.items.map((i) => i.id);

  const objectives = objectiveAlerts(game.objectives, game.gameTime);
  return {
    enemyDamage: stats.dmg,
    advice: buildAdvice(enemies, stats, lists, new Set(ownedIds), ctx.dd),
    goldSpike: goldSpike(active.currentGold, build, ownedIds, ctx.dd),
    objectives,
    trinket: trinketAlert(game, me, objectives, active.currentGold, ctx.dd),
  };
}
