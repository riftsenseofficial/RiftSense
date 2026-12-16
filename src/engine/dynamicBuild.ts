import { getDDragonState } from '../services/ddragon';
import type { Build } from '../types/build';
import type { ActiveRunes, LiveGame, LivePlayer } from '../types/live';
import { findLiveChampion } from '../lib/liveChampion';
import { profileOf } from './draftEngine';
import { ITEM_TAGS, itemEdges, type ItemEdge, type TagWeights } from './itemScore';
import { fetchBuildStats, isOpggBuild, type MetaRole } from '../services/metaApi';
import type { BaseResists } from './coach/itemMath';
import type { LiveDD } from './liveGameEngine';
import type { DraftDD, TacticalProfile } from './types';
import { coach, type Catalog, type CoachItem, type ItemCalc, type EnemyIn, type EnemyProfile, type LiveThreat, type MeIn, type Need, type PickKind } from './coach/itemCoach';
import { buildGamePlan, type GamePlan } from './coach/gamePlan';
import { coachExtensions } from './coach/extensions';
import { newSurvivalTracker, observeHp, survivalOf, type MyDeath, type Survival } from './coach/survival';
import type { MacroSnapshot } from './coach/macro';

/**
 * Live Dynamic Build: what to buy next during the match, from the Live Client sample the overlay
 * already gets every second (127.0.0.1:2999, no memory reading).
 *
 * v2.9.0: the decision is made by the Live Item Coach (engine/coach/itemCoach.ts), which follows
 * the game plan decided before the match (engine/coach/gamePlan.ts: build core from Live Draft +
 * the loading-screen draft + bias-corrected item win rates) and re-scores it on every sample from:
 * the 5 enemies' kits and bought items (healing, armor / MR stacking, AD / AP split, shields, crit,
 * CC) weighted by each enemy's share of the enemy power (gold + KDA), your gold (cost and what you can
 * buy right now), and your survival (HP drops and deaths, engine/coach/survival.ts). Every pick
 * carries the reason and the numbers behind it. This file only adapts Data Dragon and the Live
 * Client to the coach; the UI reads the same DynamicPick shape as before.
 */

export type { LiveThreat } from './coach/itemCoach';
export type MyClass = MeIn['cls'];
export type RuneStyle = MeIn['style'];

export interface DynamicPick {
  itemId: number;
  name: string;
  /** Why, in words from this game. */
  reason: string;
  /** Two other items that answer the same problem. */
  alts: { itemId: number; name: string }[];
  /** Gold still missing (components owned are credited). */
  cost: number;
  kind: PickKind;
  /** 0-100: strength of the real cause in this game (10 = next item of the plan). */
  priority: number;
  /** 0-100: overall fit right now (plan + bias-corrected win rate + needs + survival). */
  fit: number;
  /** The numbers behind `fit`, in words. */
  math: string;
  /** The enemy champions this pick answers (for the voice line), empty for plan items. */
  who?: string[];
  /** v2.9.0: best component to buy now when the whole item is not affordable yet. */
  buyNow?: { itemId: number; name: string; gold: number } | null;
  /** v2.9.1: damage gained vs the target / damage you stop taking, from this patch's stats. */
  calc?: ItemCalc | null;
}

export interface DynamicBuild {
  myClass: MyClass;
  style: RuneStyle;
  keystone: string | null;
  /** "Fits your Conqueror (sustained fight) runes." or null without a known rune style. */
  runeNote: string | null;
  picks: DynamicPick[];
  /** Enemies by share of their team's gold + KDA, biggest threat first. */
  threats: LiveThreat[];
  /** Live weight (0-1) of every item tag in this game (kept for older readers). */
  weights: TagWeights;
  /** "Zed holds 38% of enemy power (31% of their gold, 9/1/2)." or null early on. */
  threatNote: string | null;
  /** v2.9.0: the plan decided before the match. */
  plan: GamePlan | null;
  /** v2.9.0: how hard you are being hit (null without HP data). */
  survival: Survival | null;
}

// ------------------------------------------------------------------ rune style (your page)

const KEYSTONE_STYLE: Record<number, RuneStyle> = {
  8112: 'burst', // Electrocute
  8128: 'burst', // Dark Harvest
  9923: 'burst', // Hail of Blades
  8369: 'burst', // First Strike
  8010: 'sustained', // Conqueror
  8008: 'sustained', // Lethal Tempo
  8005: 'sustained', // Press the Attack
  8021: 'sustained', // Fleet Footwork
  8230: 'sustained', // Phase Rush
  8229: 'poke', // Arcane Comet
  8214: 'poke', // Summon Aery
  8437: 'tank', // Grasp of the Undying
  8439: 'tank', // Aftershock
  8465: 'tank', // Guardian
  8351: 'tank', // Glacial Augment
};

export const runeStyle = (r: ActiveRunes | undefined | null): RuneStyle => (r ? (KEYSTONE_STYLE[r.keystoneId] ?? 'neutral') : 'neutral');

const STYLE_WORD: Record<RuneStyle, string> = {
  burst: 'burst',
  sustained: 'sustained fight',
  poke: 'poke',
  tank: 'tank / engage',
  neutral: '',
};

// ------------------------------------------------------------------ Data Dragon -> coach catalog

let nameIndex: { version: string; map: Map<string, number> } | null = null;
function itemIdByName(name: string): number | null {
  const data = getDDragonState().data;
  if (!data) return null;
  if (nameIndex?.version !== data.version) {
    const map = new Map<string, number>();
    // Summoner's Rift shop items win over other versions of the same name (Arena, Ornn upgrades...).
    for (const it of Object.values(data.items).sort((a, b) => Number(b.sr) - Number(a.sr))) {
      const k = it.name.toLowerCase();
      if (!map.has(k)) map.set(k, it.id);
    }
    nameIndex = { version: data.version, map };
  }
  return nameIndex.map.get(name.toLowerCase()) ?? null;
}

function catalogOf(dd: LiveDD): Catalog {
  const raw = getDDragonState().data?.items;
  return {
    item: (id: number): CoachItem | undefined => {
      const it = dd.item(id);
      if (!it) return undefined;
      const r = raw?.[id];
      return {
        id,
        name: it.name,
        gold: it.gold,
        from: it.from,
        tags: it.tags,
        armor: r?.armor,
        mr: r?.mr,
        armorPenPct: r?.armorPenPct,
        magicPenPct: r?.magicPenPct,
        lethality: r?.lethality,
        magicPenFlat: r?.magicPenFlat,
      };
    },
    idByName: itemIdByName,
  };
}

const goldOf = (id: number) => getDDragonState().data?.items[id]?.gold ?? 0;

/** Item gold of one player (components count, consumables are cheap enough not to matter). */
export function itemGold(p: LivePlayer): number {
  return p.items.reduce((s, i) => s + goldOf(i.id) * Math.max(1, i.count), 0);
}

/** Every enemy's share of the enemy team's power (60 % gold share + 40 % KDA share). */
export function liveThreats(enemies: LivePlayer[]): LiveThreat[] {
  const total = enemies.map(itemGold).reduce((a, b) => a + b, 0);
  const kda = enemies.map((p) => (p.kills + 0.5 * p.assists + 1) / (p.deaths + 1));
  const kdaTotal = kda.reduce((a, b) => a + b, 0) || 1;
  return enemies
    .map((p, i) => {
      const g = itemGold(p);
      const gs = total > 0 ? g / total : 1 / Math.max(1, enemies.length);
      return { championName: p.championName, threat: Math.round(1000 * (0.6 * gs + 0.4 * (kda[i] / kdaTotal))) / 10, goldShare: Math.round(1000 * gs) / 10, gold: g, kda: `${p.kills}/${p.deaths}/${p.assists}` };
    })
    .sort((a, b) => b.threat - a.threat);
}

// ------------------------------------------------------------------ champions -> coach profiles

/** Champions whose kit shields a lot (by Data Dragon name). */
const SHIELDERS = new Set([
  'Lulu', 'Janna', 'Karma', 'Lux', 'Orianna', 'Seraphine', 'Sona', 'Renata Glasc', 'Ivern', 'Milio', 'Yuumi', 'Sett', 'Rakan', 'Shen',
  'Riven', 'Diana', 'Morgana', 'Tahm Kench', 'Taric', 'Skarner', 'Camille', 'Mordekaiser', 'Rumble', 'Kalista', 'Sion', 'Vi', 'Urgot',
]);

function tacticalOf(dd: DraftDD, p: { championName: string; championId?: string }): { prof: TacticalProfile | undefined; name: string } {
  const champ = findLiveChampion(dd.allChampions(), p);
  return { prof: champ ? profileOf(dd, champ.key) : undefined, name: champ?.name ?? p.championName };
}

function enemyProfile(dd: DraftDD, p: { championName: string; championId?: string }): EnemyProfile | null {
  const { prof, name } = tacticalOf(dd, p);
  if (!prof) return null;
  return {
    ap: prof.dmg[1] / 100,
    heal: prof.flags.includes('heal'),
    tank: prof.arch === 'tank' || prof.flags.includes('tank'),
    burst: prof.arch === 'assassin' || prof.flags.includes('burst'),
    shielder: SHIELDERS.has(name) || SHIELDERS.has(p.championName),
    cc: prof.flags.includes('cc'),
  };
}

export function myClassOf(game: LiveGame, dd: DraftDD): MyClass {
  const me = dd.allChampions().find((c) => c.name.toLowerCase() === (game.active?.championName ?? '').toLowerCase());
  const prof = me ? profileOf(dd, me.key) : undefined;
  if (!prof) return 'ad';
  if (prof.arch === 'tank' || prof.arch === 'engageSupport') return 'tank';
  return prof.dmg[1] >= 50 ? 'ap' : 'ad';
}

/** Base armor / MR of a live champion (Data Dragon v4 cache), null when unknown. */
function baseOf(dd: DraftDD, p: { championName: string; championId?: string }): BaseResists | null {
  const champ = findLiveChampion(dd.allChampions(), p);
  const b = champ ? getDDragonState().data?.champions[champ.key]?.base : undefined;
  return b && b.armor > 0 ? { armor: b.armor, armorPerLevel: b.armorPerLevel, mr: b.mr, mrPerLevel: b.mrPerLevel } : null;
}

// ------------------------------------------------------------------ plan source (v2.9.1)

/** Where the plan's core comes from: the Live Draft build of THIS champion, else the meta build. */
export interface PlanSource {
  core: number[];
  edges: Record<number, ItemEdge>;
  source: 'draft' | 'meta' | 'none';
}

const ROLE_OF: Record<string, MetaRole> = { TOP: 'TOP', JUNGLE: 'JUNGLE', MIDDLE: 'MIDDLE', BOTTOM: 'BOTTOM', UTILITY: 'UTILITY' };
const metaPlans = new Map<string, PlanSource | 'loading' | null>();

/** Meta core of a champion (OP.GG, else the RiftSense backend): boots + 3 most built legendaries. */
function metaPlan(championKey: number, role: MetaRole | null, dd: LiveDD): PlanSource | null {
  const k = `${championKey}:${role ?? ''}`;
  const hit = metaPlans.get(k);
  if (hit === 'loading') return null;
  if (hit !== undefined) return hit;
  metaPlans.set(k, 'loading');
  void fetchBuildStats(championKey, role)
    .then((stats) => {
      if (!stats) return metaPlans.set(k, null);
      const isBootsId = (id: number) => (dd.item(id)?.tags ?? []).includes('Boots');
      const legendary = (id: number) => !isBootsId(id) && (dd.item(id)?.gold ?? 0) >= 2000;
      const byGames = [...(stats.items ?? [])].sort((a, b) => b.games - a.games);
      const legends = isOpggBuild(stats) && stats.core.length ? stats.core.filter((id) => dd.item(id)) : byGames.filter((i) => legendary(i.id)).map((i) => i.id);
      const boots = isOpggBuild(stats) && stats.boots ? stats.boots : byGames.find((i) => isBootsId(i.id) && (dd.item(i.id)?.gold ?? 0) > 300)?.id;
      const top = legends.slice(0, 3);
      const core = top.length ? [top[0], ...(boots ? [boots] : []), ...top.slice(1)] : [];
      metaPlans.set(k, core.length ? { core, edges: itemEdges(stats), source: 'meta' } : null);
    })
    .catch(() => metaPlans.set(k, null));
  return null;
}

/**
 * v2.9.1: the saved Live Draft build is only used when it is for the champion you are playing.
 * Before, the build of the LAST game stayed in storage, so a game where champion select was not
 * open in RiftSense followed another champion's items. Now that case uses the meta build.
 */
export function planSourceFor(game: LiveGame, dd: DraftDD & LiveDD, build: Build | null): PlanSource {
  const me = game.players.find((p) => p.isActive);
  const champ = game.active ? findLiveChampion(dd.allChampions(), game.active) : undefined;
  if (build && build.items.core.length && (!champ || build.championId === champ.key)) return { core: build.items.core, edges: build.itemEdge ?? {}, source: 'draft' };
  if (!champ) return { core: [], edges: {}, source: 'none' };
  return metaPlan(champ.key, ROLE_OF[me?.position ?? ''] ?? null, dd) ?? { core: [], edges: {}, source: 'none' };
}

// ------------------------------------------------------------------ plan + survival state (per window)

let planCache: GamePlan | null = null;
const tracker = newSurvivalTracker();

/** The plan of this game: built once from the Live Draft build and the 10 champions of the loading screen. */
export function gamePlanFor(game: LiveGame, dd: DraftDD & LiveDD, build: Build | null): GamePlan | null {
  const me = game.players.find((p) => p.isActive);
  if (!me || !game.active) return null;
  const enemies = game.players.filter((p) => p.team !== me.team);
  const src = planSourceFor(game, dd, build);
  const key = [game.active.championName, src.source, src.core.join('.'), enemies.map((e) => e.championName).sort().join('.')].join('|');
  if (planCache?.key === key) return planCache;
  const myClass = myClassOf(game, dd);
  const meProf = tacticalOf(dd, game.active).prof;
  planCache = buildGamePlan({
    key,
    core: src.core,
    edges: src.edges,
    source: src.source,
    me: { cls: myClass, marksman: meProf?.arch === 'marksman', bruiser: meProf?.arch === 'bruiser', style: runeStyle(game.active.runes) },
    enemies: enemies.map((e) => ({ champion: e.championName, profile: enemyProfile(dd, e) })),
    catalog: catalogOf(dd),
    keystone: game.active.runes?.keystone ?? null,
  });
  return planCache;
}

const nameKeys = (p: { summonerName?: string; riotId?: string; championName: string }) =>
  [p.summonerName, p.riotId, p.riotId?.split('#')[0], p.championName].filter((x): x is string => Boolean(x)).map((x) => x.toLowerCase());

/** Your deaths (ChampionKill with you as the victim) with the enemy champions credited. */
function myDeaths(game: LiveGame, dd: DraftDD, me: LivePlayer, enemies: LivePlayer[]): MyDeath[] {
  const mine = new Set(nameKeys(me));
  const byName = (n: string) => enemies.find((e) => nameKeys(e).includes(n.toLowerCase()));
  return game.kills
    .filter((k) => mine.has(k.victim.toLowerCase()))
    .map((k) => ({
      time: k.time,
      by: [k.killer, ...k.assisters]
        .map(byName)
        .filter((e): e is LivePlayer => Boolean(e))
        .map((e) => {
          const pr = enemyProfile(dd, e);
          return { champion: e.championName, ap: pr ? pr.ap : 0.5, burst: Boolean(pr?.burst) };
        }),
    }));
}

/** Live weights of the older item tags, from the coach's needs (for readers of `weights`). */
function tagWeights(n: Record<Need, { w: number }>): TagWeights {
  const w = Object.fromEntries(ITEM_TAGS.map((t) => [t, 0])) as TagWeights;
  w['anti-heal'] = n.antiHeal.w;
  w['anti-tank'] = Math.max(n.armorPen.w, n.magicPen.w);
  w['magic-resist'] = n.mr.w;
  w.armor = n.armor.w;
  return w;
}

// ------------------------------------------------------------------ engine

/**
 * Suggestions in buy order. `build` = the build chosen in Live Draft (the plan's core). Owned items
 * are never suggested again.
 */
export function dynamicBuild(game: LiveGame, dd: DraftDD & LiveDD, build: Build | null): DynamicBuild | null {
  const me = game.players.find((p) => p.isActive);
  if (!me || !game.active) return null;
  const enemiesLive = game.players.filter((p) => p.team !== me.team);
  const myClass = myClassOf(game, dd);
  const runes = game.active.runes ?? null;
  const style = runeStyle(runes);
  const keystone = runes?.keystone || null;
  const meProf = tacticalOf(dd, game.active).prof;
  const plan = gamePlanFor(game, dd, build);
  const enemies: EnemyIn[] = enemiesLive.map((e) => ({ champion: e.championName, profile: enemyProfile(dd, e), items: e.items.map((i) => ({ id: i.id, count: i.count })), kills: e.kills, deaths: e.deaths, assists: e.assists, level: e.level, base: baseOf(dd, e) }));

  observeHp(tracker, game.gameTime, game.active.currentHealth, game.active.maxHealth, me.isDead);
  const known = enemies.filter((e) => e.profile);
  const teamAp = known.length ? known.reduce((s, e) => s + (e.profile?.ap ?? 0.5), 0) / known.length : 0.5;
  const hasHp = game.active.maxHealth !== undefined;
  const survival = hasHp ? survivalOf(tracker, game.gameTime, myDeaths(game, dd, me, enemiesLive), teamAp) : null;

  const res = coach({
    me: { cls: myClass, marksman: meProf?.arch === 'marksman', bruiser: meProf?.arch === 'bruiser', style, gold: game.active.currentGold, items: me.items.flatMap((i) => Array(Math.max(1, i.count)).fill(i.id)), level: game.active.level || me.level, base: baseOf(dd, game.active) },
    enemies,
    plan: { core: plan?.core ?? [], edges: plan?.edges ?? {} },
    survival,
    catalog: catalogOf(dd),
    extensions: coachExtensions(),
  });

  const top = res.threats[0];
  // Only call someone the threat once the game has some gold in it (after the first back).
  const threatNote = top && top.gold >= 1500 && top.threat >= 25 ? `${top.championName} holds ${Math.round(top.threat)}% of enemy power (${Math.round(top.goldShare)}% of their gold, ${top.kda}).` : null;
  return {
    myClass,
    style,
    keystone,
    runeNote: keystone && style !== 'neutral' ? `Fits your ${keystone} (${STYLE_WORD[style]}) runes.` : null,
    picks: res.picks.slice(0, 4).map((p) => ({ itemId: p.itemId, name: p.name, reason: p.reason, alts: p.alts, cost: p.cost, kind: p.kind, priority: p.priority, fit: p.fit, math: p.math, who: p.who, buyNow: p.buyNow, calc: p.calc })),
    threats: res.threats,
    weights: tagWeights(res.needs),
    threatNote,
    plan,
    survival,
  };
}

/** v2.9.0: the Live Client facts the map calls need (engine/coach/macro.ts). */
export function macroSnapshotOf(game: LiveGame, next: DynamicPick | undefined): MacroSnapshot | null {
  const me = game.players.find((p) => p.isActive);
  if (!me || !game.active) return null;
  const hp = game.active.currentHealth;
  const max = game.active.maxHealth;
  return {
    t: game.gameTime,
    meAlive: !me.isDead,
    meHpPct: hp !== undefined && max ? hp / max : null,
    myPosition: me.position ?? '',
    gold: game.active.currentGold,
    enemies: game.players.filter((p) => p.team !== me.team).map((p) => ({ champion: p.championName, position: p.position ?? '', dead: p.isDead, respawn: p.respawnTimer })),
    allies: game.players.filter((p) => p.team === me.team && !p.isActive).map((p) => ({ dead: p.isDead, respawn: p.respawnTimer })),
    objectives: game.objectives.map((o) => ({ kind: o.kind, status: o.status, spawnAt: o.spawnAt })),
    nextItem: next ? { name: next.name, cost: next.cost } : null,
  };
}
