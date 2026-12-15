import { getDDragonState } from '../services/ddragon';
import type { Build } from '../types/build';
import type { ActiveRunes, LiveGame, LivePlayer } from '../types/live';
import { findLiveChampion } from '../lib/liveChampion';
import { profileOf } from './draftEngine';
import { ITEM_TAGS, itemTags, TAG_LABEL, type ItemTag, type TagWeights } from './itemScore';
import { remainingCost, type LiveDD } from './liveGameEngine';
import type { DraftDD } from './types';

/**
 * Live Dynamic Build: re-ranks what to buy next during the match, from the Live Client sample the
 * overlay already gets every second (127.0.0.1:2999, no memory reading):
 *  - YOUR rune page (activePlayer.fullRunes) sets the style: burst / sustained fight / poke /
 *    tank-engage. The API gives the runes of the active player only, never the enemies'.
 *  - The 5 enemies: bought items (armor / magic resist / crit / healing / shield items, read from
 *    Data Dragon item tags), KDA, level and item value (who is the fed carry).
 * Each suggestion carries the concrete reason from THIS game and 2 alternatives.
 * v2.4.0: every enemy's share of the enemy team's gold + KDA weighs the item tags live
 * (engine/itemScore.ts), and each pick gets a 0-100 fit with the percentages behind it. Items are looked
 * up by name in the current patch's Data Dragon, so a renamed / removed item is simply skipped.
 */

export type MyClass = 'ad' | 'ap' | 'tank';
export type RuneStyle = 'burst' | 'sustained' | 'poke' | 'tank' | 'neutral';

export interface DynamicPick {
  itemId: number;
  name: string;
  /** Why, in words from this game. */
  reason: string;
  /** Two other items that answer the same problem. */
  alts: { itemId: number; name: string }[];
  /** Gold still missing (components owned are credited). */
  cost: number;
  kind: 'armorPen' | 'magicPen' | 'vsAp' | 'vsAd' | 'antiHeal' | 'antiShield' | 'antiCrit' | 'boots' | 'core';
  priority: number;
  /**
   * v2.4.0: how well the item fits THIS game right now (0-100): the live threat weight of the
   * enemy problem it answers (gold + KDA share of the enemies behind it) plus its Bayesian
   * win-rate delta from the meta sample.
   */
  fit: number;
  /** v2.4.0: the percentages behind `fit`, in words ("Zed 38% of enemy power · armor need 76% · +1.2 pp WR"). */
  math: string;
  /** v2.8.2: the enemy champions this pick answers (for the voice line), empty for team-wide picks. */
  who?: string[];
}

/** v2.4.0: one enemy's share of the enemy team's power (60% gold share + 40% KDA share). */
export interface LiveThreat {
  championName: string;
  /** 0-100 */
  threat: number;
  /** 0-100, share of the enemy team's item gold */
  goldShare: number;
  gold: number;
  kda: string;
}

export interface DynamicBuild {
  myClass: MyClass;
  style: RuneStyle;
  keystone: string | null;
  /** "Fits your Conqueror (sustained fight) runes." or null without a known rune style. */
  runeNote: string | null;
  picks: DynamicPick[];
  /** v2.4.0: enemies by share of their team's gold + KDA, biggest threat first. */
  threats: LiveThreat[];
  /** v2.4.0: live weight (0-1) of every item tag in this game. */
  weights: TagWeights;
  /** v2.4.0: "Zed holds 38% of enemy power (31% of their gold, 9/1/2)." or null early on. */
  threatNote: string | null;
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

// ------------------------------------------------------------------ items by name

/** Per class, per problem: first = main pick, then alternatives, in order of fit. */
const CANDIDATES: Record<DynamicPick['kind'], Partial<Record<MyClass, string[]>>> = {
  armorPen: { ad: ["Black Cleaver", "Serylda's Grudge", "Lord Dominik's Regards", 'Terminus', 'Mortal Reminder'], tank: ['Black Cleaver', 'Terminus'] },
  magicPen: { ap: ['Void Staff', 'Cryptbloom', 'Terminus'], tank: ['Terminus'] },
  vsAp: { ad: ['Maw of Malmortius', 'Kaenic Rookern', "Wit's End"], ap: ["Banshee's Veil", "Mercury's Treads", 'Verdant Barrier'], tank: ['Kaenic Rookern', 'Force of Nature', 'Spirit Visage'] },
  vsAd: { ad: ["Death's Dance", "Guardian Angel", "Plated Steelcaps"], ap: ["Zhonya's Hourglass", "Seeker's Armguard", "Plated Steelcaps"], tank: ['Frozen Heart', "Randuin's Omen", 'Thornmail'] },
  // Completed item first (components owned are credited in the cost), the cheap component after.
  antiHeal: { ad: ['Mortal Reminder', "Executioner's Calling", 'Chempunk Chainsword'], ap: ['Morellonomicon', 'Oblivion Orb'], tank: ['Thornmail', 'Bramble Vest', 'Oblivion Orb'] },
  antiShield: { ad: ["Serpent's Fang", 'Black Cleaver', "Serylda's Grudge"], ap: ['Shadowflame', 'Void Staff', 'Cryptbloom'], tank: ["Serpent's Fang", 'Black Cleaver'] },
  antiCrit: { ad: ["Randuin's Omen", "Death's Dance", "Plated Steelcaps"], ap: ["Randuin's Omen", "Zhonya's Hourglass", "Plated Steelcaps"], tank: ["Randuin's Omen", 'Frozen Heart', 'Thornmail'] },
  boots: {},
  core: {},
};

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

const tagsOf = (id: number) => getDDragonState().data?.items[id]?.tags ?? [];
const goldOf = (id: number) => getDDragonState().data?.items[id]?.gold ?? 0;
/** A real item, not a component / consumable: 1,000 gold or more. */
const isBig = (id: number) => goldOf(id) >= 1000;

// ------------------------------------------------------------------ enemy threats

/** Champions whose kit shields a lot (by Data Dragon name). */
const SHIELDERS = new Set([
  'Lulu', 'Janna', 'Karma', 'Lux', 'Orianna', 'Seraphine', 'Sona', 'Renata Glasc', 'Ivern', 'Milio', 'Yuumi', 'Sett', 'Rakan', 'Shen',
  'Riven', 'Diana', 'Morgana', 'Tahm Kench', 'Taric', 'Skarner', 'Camille', 'Mordekaiser', 'Rumble', 'Kalista', 'Sion', 'Vi', 'Urgot',
]);
const SHIELD_ITEMS = ['Immortal Shieldbow', "Sterak's Gage", 'Eclipse', "Seraph's Embrace", 'Moonstone Renewer', 'Locket of the Iron Solari', 'Hexdrinker', 'Maw of Malmortius'];
/** Healing items without a Life Steal / Omnivamp tag. */
const HEAL_ITEMS = ['Spirit Visage', "Warmog's Armor", 'Redemption', 'Moonstone Renewer', 'Echoes of Helia', 'Sundered Sky', 'Ravenous Hydra', 'Riftmaker', 'Blade of The Ruined King', 'Bloodthirster'];

const short = (names: string[]) => (names.length <= 2 ? names.join(' and ') : `${names.slice(0, 2).join(', ')} +${names.length - 2}`);

interface Threats {
  armor: { score: number; who: string[] };
  mr: { score: number; who: string[] };
  heal: { score: number; who: string[] };
  shield: { score: number; who: string[] };
  crit: { score: number; who: string[] };
  fedAp: LivePlayer | null;
  fedAd: LivePlayer | null;
  /** v2.1.0: the fed carry is an assassin / burst champion (one combo kills you). */
  fedApAssassin: boolean;
  fedAdAssassin: boolean;
  /** Share of the enemy team's damage that is magic / physical (0-100, champion profiles). */
  apShare: number;
  adShare: number;
  /** Enemy champions with crowd control. */
  cc: string[];
}

function threats(enemies: LivePlayer[], dd: DraftDD): Threats {
  const idOf = (p: LivePlayer) => findLiveChampion(dd.allChampions(), p)?.key ?? 0;
  const shieldIds = new Set(SHIELD_ITEMS.map(itemIdByName).filter((x): x is number => x !== null));
  const healIds = new Set(HEAL_ITEMS.map(itemIdByName).filter((x): x is number => x !== null));
  const t: Threats = { armor: { score: 0, who: [] }, mr: { score: 0, who: [] }, heal: { score: 0, who: [] }, shield: { score: 0, who: [] }, crit: { score: 0, who: [] }, fedAp: null, fedAd: null, fedApAssassin: false, fedAdAssassin: false, apShare: 0, adShare: 0, cc: [] };
  let dmgAp = 0;
  let dmgAd = 0;
  let known = 0;
  const add = (k: 'armor' | 'mr' | 'heal' | 'shield' | 'crit', n: number, who: string) => {
    if (n <= 0) return;
    t[k].score += n;
    if (!t[k].who.includes(who)) t[k].who.push(who);
  };
  const value = (p: LivePlayer) => p.items.reduce((s, i) => s + goldOf(i.id) * Math.max(1, i.count), 0);
  const avgValue = enemies.reduce((s, p) => s + value(p), 0) / Math.max(1, enemies.length);
  let bestAp = 0;
  let bestAd = 0;
  for (const p of enemies) {
    const prof = profileOf(dd, idOf(p));
    const big = p.items.filter((i) => isBig(i.id));
    add('armor', big.filter((i) => tagsOf(i.id).includes('Armor')).length + (prof?.flags.includes('tank') ? 1 : 0), p.championName);
    add('mr', big.filter((i) => tagsOf(i.id).includes('SpellBlock')).length + (prof?.flags.includes('tank') ? 1 : 0), p.championName);
    add('heal', (prof?.flags.includes('heal') ? 2 : 0) + p.items.filter((i) => healIds.has(i.id) || tagsOf(i.id).includes('LifeSteal') || tagsOf(i.id).includes('SpellVamp')).length, p.championName);
    add('shield', (SHIELDERS.has(p.championName) ? 1 : 0) + p.items.filter((i) => shieldIds.has(i.id)).length, p.championName);
    add('crit', big.filter((i) => tagsOf(i.id).includes('CriticalStrike')).length, p.championName);
    // Fed carry: ahead on kills or clearly more items than their team.
    const lead = p.kills - p.deaths + (value(p) - avgValue) / 1000;
    const apShare = prof ? prof.dmg[1] / 100 : 0.5;
    const assassin = Boolean(prof && (prof.arch === 'assassin' || prof.flags.includes('burst')));
    if (lead >= 3 && p.kills >= 3) {
      if (apShare >= 0.5 && lead > bestAp) [bestAp, t.fedAp, t.fedApAssassin] = [lead, p, assassin];
      if (apShare < 0.5 && lead > bestAd) [bestAd, t.fedAd, t.fedAdAssassin] = [lead, p, assassin];
    }
    if (prof) {
      dmgAd += prof.dmg[0];
      dmgAp += prof.dmg[1];
      known += 1;
      if (prof.flags.includes('cc')) t.cc.push(p.championName);
    }
  }
  if (known >= 3) {
    t.adShare = Math.round(dmgAd / known);
    t.apShare = Math.round(dmgAp / known);
  }
  return t;
}

// ------------------------------------------------------------------ v2.4.0 live threat shares

/** Item gold of one player (components count, consumables are cheap enough not to matter). */
export function itemGold(p: LivePlayer): number {
  return p.items.reduce((s, i) => s + goldOf(i.id) * Math.max(1, i.count), 0);
}

/**
 * Every enemy's share of the enemy team's power: 60% their share of the team's item gold, 40%
 * their share of the team's KDA ((K + A/2 + 1) / (D + 1)). Sums to 100.
 */
export function liveThreats(enemies: LivePlayer[]): LiveThreat[] {
  if (!enemies.length) return [];
  const gold = enemies.map(itemGold);
  const goldTotal = gold.reduce((a, b) => a + b, 0);
  const kda = enemies.map((p) => (p.kills + 0.5 * p.assists + 1) / (p.deaths + 1));
  const kdaTotal = kda.reduce((a, b) => a + b, 0) || 1;
  return enemies
    .map((p, i) => {
      const gs = goldTotal > 0 ? gold[i] / goldTotal : 1 / enemies.length;
      return {
        championName: p.championName,
        threat: Math.round(1000 * (0.6 * gs + 0.4 * (kda[i] / kdaTotal))) / 10,
        goldShare: Math.round(1000 * gs) / 10,
        gold: gold[i],
        kda: `${p.kills}/${p.deaths}/${p.assists}`,
      };
    })
    .sort((a, b) => b.threat - a.threat);
}

/** Live weight of every item tag: each enemy counts with its share of the enemy team's power. */
function liveWeights(enemies: LivePlayer[], shares: LiveThreat[], dd: DraftDD, healers: Set<string>): TagWeights {
  const w: TagWeights = { 'anti-heal': 0, 'anti-tank': 0, 'magic-resist': 0, armor: 0, 'anti-burst': 0, mobility: 0 };
  const share = new Map(shares.map((s) => [s.championName, s.threat / 100]));
  for (const p of enemies) {
    const s = share.get(p.championName) ?? 0;
    const prof = profileOf(dd, findLiveChampion(dd.allChampions(), p)?.key ?? 0);
    const ap = prof ? prof.dmg[1] / 100 : 0.5;
    const armorItems = p.items.filter((i) => isBig(i.id) && (tagsOf(i.id).includes('Armor') || tagsOf(i.id).includes('Health'))).length;
    w['magic-resist'] += s * ap;
    w.armor += s * (1 - ap);
    if (healers.has(p.championName) || prof?.flags.includes('heal')) w['anti-heal'] += s;
    if (prof?.arch === 'tank' || prof?.flags.includes('tank') || armorItems >= 2) w['anti-tank'] += s;
    if (prof?.arch === 'assassin' || prof?.flags.includes('burst')) w['anti-burst'] += s;
    if (prof?.flags.includes('dive')) w.mobility += s;
  }
  // A tag carried by about half of the enemy power is full weight (one in five is "normal").
  for (const t of ITEM_TAGS) w[t] = Math.round(Math.min(1, w[t] * 2) * 1000) / 1000;
  return w;
}

/** Which item tag a pick kind answers (boots: the one its item has). */
const KIND_TAG: Partial<Record<DynamicPick['kind'], ItemTag>> = {
  armorPen: 'anti-tank',
  magicPen: 'anti-tank',
  vsAp: 'magic-resist',
  vsAd: 'armor',
  antiHeal: 'anti-heal',
  antiCrit: 'armor',
};

// ------------------------------------------------------------------ engine

export function myClassOf(game: LiveGame, dd: DraftDD): MyClass {
  const me = dd.allChampions().find((c) => c.name.toLowerCase() === (game.active?.championName ?? '').toLowerCase());
  const prof = me ? profileOf(dd, me.key) : undefined;
  if (!prof) return 'ad';
  if (prof.arch === 'tank' || prof.arch === 'engageSupport') return 'tank';
  return prof.dmg[1] >= 50 ? 'ap' : 'ad';
}

/**
 * Suggestions in buy order. `build` = the build chosen in Live Draft (its core is the fallback
 * when nothing in the game asks for a change). Owned items are never suggested again.
 */
export function dynamicBuild(game: LiveGame, dd: DraftDD & LiveDD, build: Build | null): DynamicBuild | null {
  const me = game.players.find((p) => p.isActive);
  if (!me || !game.active) return null;
  const myTeam = me.team;
  const enemies = game.players.filter((p) => p.team !== myTeam);
  const myClass = myClassOf(game, dd);
  const runes = game.active.runes ?? null;
  const style = runeStyle(runes);
  const keystone = runes?.keystone || null;
  const owned = me.items.map((i) => i.id);
  const ownedSet = new Set(owned);
  const have = new Map<number, number>();
  owned.forEach((id) => have.set(id, (have.get(id) ?? 0) + 1));
  const t = threats(enemies, dd);
  const runeNote = '';
  // v2.4.0: who holds the enemy team's gold / KDA right now, and what that asks for.
  const shares = liveThreats(enemies);
  const weights = liveWeights(enemies, shares, dd, new Set(t.heal.who));
  const edgeOf = (id: number) => build?.itemEdge?.[id] ?? null;
  const shareOf = (name: string | undefined) => shares.find((x) => x.championName === name);
  const meProf = profileOf(dd, findLiveChampion(dd.allChampions(), game.active)?.key ?? 0);
  const marksman = meProf?.arch === 'marksman';
  const bruiser = meProf?.arch === 'bruiser';
  const hasTier2Boots = owned.some((id) => id !== 1001 && tagsOf(id).includes('Boots'));

  const picks: DynamicPick[] = [];
  const offer = (kind: DynamicPick['kind'], priority: number, reason: string, order?: string[], who: string[] = []) => {
    const names = order ?? CANDIDATES[kind][myClass] ?? [];
    const ids = names.map((n) => ({ n, id: itemIdByName(n) })).filter((x): x is { n: string; id: number } => x.id !== null);
    if (ids.some((x) => ownedSet.has(x.id))) return; // already answered this problem
    const [main, ...rest] = ids;
    if (!main || picks.some((p) => p.itemId === main.id)) return;
    picks.push({
      itemId: main.id,
      name: getDDragonState().data?.items[main.id]?.name ?? main.n,
      reason: reason + runeNote,
      alts: rest.slice(0, 2).map((x) => ({ itemId: x.id, name: getDDragonState().data?.items[x.id]?.name ?? x.n })),
      cost: remainingCost(main.id, new Map(have), dd),
      kind,
      priority,
      ...fitOf(kind, main.id, focus),
      who: who.slice(0, 2),
    });
  };

  /**
   * v2.4.0 fit (0-100): the live weight of the tag the item answers (from the enemies' gold / KDA
   * shares) + 5 points per percentage point of Bayesian win-rate delta from the meta sample.
   * `focus` = the enemy the reason is about, so the math can name their share.
   */
  function fitOf(kind: DynamicPick['kind'], itemId: number, focus?: LivePlayer | null): { fit: number; math: string } {
    const tags = itemTags(itemId, tagsOf(itemId));
    const want = KIND_TAG[kind];
    const tag = want && tags.includes(want) ? want : [...tags].sort((a, b) => weights[b] - weights[a])[0] ?? want;
    const w = tag ? weights[tag] : 0;
    const edge = edgeOf(itemId);
    const deltaPts = edge ? edge.delta * 100 * 5 : 0;
    const fit = Math.round(Math.min(100, Math.max(0, (kind === 'core' ? 30 : 100 * w) + deltaPts)));
    const parts: string[] = [];
    const sh = shareOf(focus?.championName);
    if (sh) parts.push(`${sh.championName} ${Math.round(sh.threat)}% of enemy power (${Math.round(sh.goldShare)}% of their gold, ${sh.kda})`);
    if (tag && kind !== 'core') parts.push(`${TAG_LABEL[tag].en} need ${Math.round(w * 100)}%`);
    if (edge) parts.push(`${edge.delta >= 0 ? '+' : ''}${(edge.delta * 100).toFixed(1)} pp WR (Bayes, ${edge.games.toLocaleString('en-US')} games)`);
    return { fit, math: parts.join(' · ') };
  }
  let focus: LivePlayer | null = null;

  // Rune style decides which pen item leads: burst wants the flat / % pen spike, sustained the
  // stacking ones.
  const armorOrder = myClass === 'ad' ? (style === 'burst' || style === 'poke' ? ["Serylda's Grudge", "Lord Dominik's Regards", 'Black Cleaver', 'Terminus'] : ['Black Cleaver', 'Terminus', "Lord Dominik's Regards", "Serylda's Grudge"]) : undefined;
  const mrOrder = myClass === 'ap' ? (style === 'sustained' || style === 'tank' ? ['Cryptbloom', 'Void Staff', 'Terminus'] : ['Void Staff', 'Cryptbloom', 'Terminus']) : undefined;

  // Anti-heal: marksmen go Mortal Reminder, bruisers Chempunk Chainsword (their own stats fit).
  const healOrder = myClass === 'ad' ? (marksman ? ['Mortal Reminder', "Executioner's Calling"] : bruiser ? ['Chempunk Chainsword', "Executioner's Calling", 'Mortal Reminder'] : undefined) : undefined;
  focus = enemies.find((p) => p.championName === t.heal.who[0]) ?? null;
  if (t.heal.score >= 3) offer('antiHeal', 90, `${short(t.heal.who)} heal a lot (champions / items): Grievous Wounds cuts it by 40%.`, healOrder, t.heal.who);

  // A fed assassin kills in one combo: the stasis / revive / spell-shield item comes first.
  const kda = (p: LivePlayer) => `${p.kills}/${p.deaths}/${p.assists}`;
  focus = t.fedAp;
  if (t.fedAp) {
    if (t.fedApAssassin) offer('vsAp', 88, `${t.fedAp.championName} is a fed assassin (${kda(t.fedAp)}) with magic burst: magic resist and a spell shield keep you alive.`, myClass === 'ap' ? ["Banshee's Veil", "Zhonya's Hourglass", "Mercury's Treads"] : undefined, [t.fedAp.championName]);
    else offer('vsAp', 85, `${t.fedAp.championName} is fed (${kda(t.fedAp)}) and deals magic damage: magic resist keeps you alive.`, undefined, [t.fedAp.championName]);
  }
  focus = t.fedAd;
  if (t.fedAd) {
    if (t.fedAdAssassin) offer('vsAd', 88, `${t.fedAd.championName} is a fed assassin (${kda(t.fedAd)}) with physical burst: armor and a stasis / revive item stop the one-shot.`, myClass === 'ap' ? ["Zhonya's Hourglass", "Seeker's Armguard", 'Plated Steelcaps'] : myClass === 'ad' ? ['Guardian Angel', "Death's Dance", 'Plated Steelcaps'] : undefined, [t.fedAd.championName]);
    else offer('vsAd', 85, `${t.fedAd.championName} is fed (${kda(t.fedAd)}) and deals physical damage: armor keeps you alive.`, undefined, [t.fedAd.championName]);
  }

  // Boots, while you still have none (tier 2): the damage type / CC of this game picks them.
  focus = t.fedAd ?? t.fedAp ?? null;
  if (!hasTier2Boots) {
    const adThreat = Boolean(t.fedAd) || t.adShare >= 60;
    const apThreat = Boolean(t.fedAp) || t.apShare >= 60;
    if (adThreat && !apThreat) {
      offer('boots', 78, t.fedAd ? `Boots: ${t.fedAd.championName} is fed on physical damage: Plated Steelcaps cut basic-attack damage.` : `Boots: their team deals mostly physical damage (${t.adShare}% AD): Plated Steelcaps.`, ['Plated Steelcaps', "Mercury's Treads"]);
    } else if (apThreat || t.cc.length >= 3) {
      const why = t.fedAp
        ? `Boots: ${t.fedAp.championName} is fed on magic damage: Mercury's Treads for magic resist and tenacity.`
        : apThreat
          ? `Boots: their team deals mostly magic damage (${t.apShare}% AP): Mercury's Treads for magic resist and tenacity.`
          : `Boots: ${short(t.cc)} have a lot of crowd control: Mercury's Treads for tenacity.`;
      offer('boots', 78, why, ["Mercury's Treads", 'Plated Steelcaps']);
    }
  }

  // No fed carry, but one damage type dominates their team.
  focus = null;
  if (!t.fedAp && t.apShare >= 65) offer('vsAp', 55, `Their team deals mostly magic damage (${t.apShare}% AP): a magic resist item.`);
  if (!t.fedAd && t.adShare >= 65) offer('vsAd', 55, `Their team deals mostly physical damage (${t.adShare}% AD): an armor item.`);
  if (myClass !== 'ap' && t.armor.score >= 4) offer('armorPen', 80, `${short(t.armor.who)} stack armor (${t.armor.score} armor items / tanks): armor penetration.`, armorOrder, t.armor.who);
  if (myClass === 'ap' && t.mr.score >= 4) offer('magicPen', 80, `${short(t.mr.who)} stack magic resist (${t.mr.score} MR items / tanks): magic penetration.`, mrOrder, t.mr.who);
  if (t.shield.score >= 3) offer('antiShield', 70, `${short(t.shield.who)} shield a lot: this item cuts shields.`, undefined, t.shield.who);
  if (t.crit.score >= 3) offer('antiCrit', 65, `${short(t.crit.who)} build crit (${t.crit.score} crit items): Randuin's Omen lowers critical damage.`, undefined, t.crit.who);

  // v2.4.0: rule priority and live fit count half each, so the top 2 follow who is fed right now.
  const rank = (p: DynamicPick) => 0.5 * p.priority + 0.5 * p.fit;
  picks.sort((a, b) => rank(b) - rank(a));

  // Nothing to react to (or room left): the next meta core item of your build.
  const nextCore = (build?.items.core ?? []).find((id) => !ownedSet.has(id) && !picks.some((p) => p.itemId === id) && getDDragonState().data?.items[id]);
  if (nextCore) {
    const alts = (build?.items.core ?? []).filter((id) => id !== nextCore && !ownedSet.has(id)).slice(0, 2);
    picks.push({
      itemId: nextCore,
      name: getDDragonState().data?.items[nextCore]?.name ?? `Item ${nextCore}`,
      reason: `Next core item of your build (meta, Live Draft).${runeNote}`,
      alts: alts.map((id) => ({ itemId: id, name: getDDragonState().data?.items[id]?.name ?? `Item ${id}` })),
      cost: remainingCost(nextCore, new Map(have), dd),
      kind: 'core',
      priority: 10,
      ...fitOf('core', nextCore, null),
    });
  }
  const top = shares[0];
  // Only call someone the threat once the game has some gold in it (after the first back).
  const threatNote = top && top.gold >= 1500 && top.threat >= 25 ? `${top.championName} holds ${Math.round(top.threat)}% of enemy power (${Math.round(top.goldShare)}% of their gold, ${top.kda}).` : null;
  return {
    myClass,
    style,
    keystone,
    runeNote: keystone && style !== 'neutral' ? `Fits your ${keystone} (${STYLE_WORD[style]}) runes.` : null,
    picks: picks.slice(0, 4),
    threats: shares,
    weights,
    threatNote,
  };
}
