import type { Build, SituationalKey } from '../types/build';
import { profileOf } from './draftEngine';
import { HEAVY_HEALERS } from './profiles';
import type { Archetype, DraftAnalysis, DraftDD, Role, TacticalProfile } from './types';

/**
 * Matchup-adaptive build generator.
 *
 * Start from an archetype template (runes + items), then adapt it to the lane opponent and the
 * enemy comp. Every adaptation is recorded and returned in `Build.note`.
 *
 * Ids are from my knowledge of the game data and can drift between patches: items are filtered
 * against Data Dragon here, perks are validated by ImportPanel (validateBuild), and stat shards
 * come from the client itself when available (see `shardSlots`).
 */

// ---------------------------------------------------------------- rune ids
const R = {
  // Precision
  conqueror: 8010, lethalTempo: 8008, triumph: 9111, presence: 8009, alacrity: 9104, tenacity: 9105,
  coup: 8014, cutDown: 8017, lastStand: 8299,
  // Domination
  electrocute: 8112, tasteOfBlood: 8139, suddenImpact: 8143, eyeball: 8138, ghostPoro: 8120,
  ultimateHunter: 8106, relentlessHunter: 8105,
  // Sorcery
  aery: 8214, comet: 8229, manaflow: 8226, nimbus: 8275, transcendence: 8210, absoluteFocus: 8233,
  scorch: 8237, waterwalking: 8232, gatheringStorm: 8236,
  // Resolve
  grasp: 8437, aftershock: 8439, guardian: 8465, demolish: 8446, fontOfLife: 8463, shieldBash: 8401,
  conditioning: 8429, secondWind: 8444, bonePlating: 8473, overgrowth: 8451, revitalize: 8453,
  unflinching: 8242,
  // Inspiration
  magicalFootwear: 8304, biscuit: 8345, cosmicInsight: 8347,
};
const TREE = { precision: 8000, domination: 8100, sorcery: 8200, resolve: 8400, inspiration: 8300 };

// ---------------------------------------------------------------- stat shards
export const SHARD = { adaptive: 5008, attackSpeed: 5005, haste: 5007, moveSpeed: 5010, healthScaling: 5001, armor: 5002, magicResist: 5003, baseHealth: 5011, tenacity: 5013 };

/** Used until the client reports the real options (3 rows: offense, flex, defense). */
export const DEFAULT_SHARD_SLOTS: number[][] = [
  [SHARD.adaptive, SHARD.attackSpeed, SHARD.haste],
  [SHARD.adaptive, SHARD.moveSpeed, SHARD.healthScaling],
  [SHARD.baseHealth, SHARD.tenacity, SHARD.healthScaling],
];

/** First preference that the slot actually offers, else the slot's first option. */
function pickShard(slot: number[] | undefined, prefs: number[]): number {
  const options = slot && slot.length ? slot : [prefs[prefs.length - 1] ?? SHARD.adaptive];
  return prefs.find((p) => options.includes(p)) ?? options[0] ?? SHARD.adaptive;
}

// ---------------------------------------------------------------- items
const I = {
  // starters
  dShield: 1054, dBlade: 1055, dRing: 1056, potion: 2003, worldAtlas: 3865,
  scorchclaw: 1101, gustwalker: 1102, mosstomper: 1103,
  // boots
  berserker: 3006, sorcerer: 3020, ionian: 3158, steelcaps: 3047, mercury: 3111,
  // AD
  trinity: 3078, sterak: 3053, deathsDance: 6333, kraken: 6672, infinityEdge: 3031, eclipse: 6692,
  edgeOfNight: 3814, blackCleaver: 3071, lordDominik: 3036, botrk: 3153, mortalReminder: 3033,
  executioner: 3123, chempunk: 6609, guardianAngel: 3026, maw: 3156, serylda: 6694,
  // AP
  luden: 6655, liandry: 6653, rabadon: 3089, voidStaff: 3135, zhonya: 3157, banshee: 3102,
  shadowflame: 4645, morello: 3165, oblivionOrb: 3916,
  // tank
  sunfire: 3068, heartsteel: 3084, warmog: 3083, thornmail: 3075, randuin: 3143, frozenHeart: 3110,
  spiritVisage: 3065, forceOfNature: 4401, kaenicRookern: 2504,
  // support
  moonstone: 6617, redemption: 3107, locket: 3190, knightsVow: 3109,
};

type Slots = number[][];

interface Template {
  /** Core: first item is boots. */
  core: number[];
}

function coreFor(arch: Archetype, p: TacticalProfile): Template {
  const ap = p.dmg[1] > p.dmg[0];
  switch (arch) {
    case 'tank': return { core: ap ? [I.steelcaps, I.liandry, I.zhonya, I.spiritVisage] : [I.steelcaps, I.sunfire, I.heartsteel, I.warmog] };
    case 'bruiser': return { core: ap ? [I.sorcerer, I.liandry, I.zhonya, I.rabadon] : [I.steelcaps, I.trinity, I.sterak, I.deathsDance] };
    case 'burstMage': return { core: [I.sorcerer, I.luden, I.shadowflame, I.rabadon] };
    case 'controlMage': return { core: [I.sorcerer, I.liandry, I.zhonya, I.rabadon] };
    case 'marksman': return { core: [I.berserker, I.kraken, I.infinityEdge, I.botrk] };
    case 'assassin': return { core: ap ? [I.sorcerer, I.luden, I.zhonya, I.rabadon] : [I.ionian, I.eclipse, I.edgeOfNight, I.deathsDance] };
    case 'enchanter': return { core: [I.ionian, I.moonstone, I.redemption, I.locket] };
    case 'engageSupport': return { core: [I.steelcaps, I.locket, I.knightsVow, I.zhonya] };
  }
}

function starterFor(arch: Archetype, role: Role): number[] {
  if (role === 'JUNGLE') return [arch === 'tank' ? I.mosstomper : arch === 'assassin' ? I.gustwalker : I.scorchclaw, I.potion];
  if (role === 'UTILITY') return [I.worldAtlas, I.potion];
  if (arch === 'marksman') return [I.dBlade, I.potion];
  if (arch === 'burstMage' || arch === 'controlMage' || arch === 'enchanter') return [I.dRing, I.potion];
  if (arch === 'assassin') return [I.dBlade, I.potion];
  return [I.dShield, I.potion];
}

// ---------------------------------------------------------------- generator

/** Situational build the Builds view offers next to the live counter build. */
export type BuildFocus = 'ad' | 'ap' | 'burst' | 'tanks';

export interface AdaptiveOptions {
  /** Real stat-shard options from the client (3 rows). Falls back to defaults. */
  shardSlots?: Slots | null;
  /**
   * Make the build answer one threat for real: boots, the 2nd/3rd core item, the secondary rune
   * row and the shards all change (Vs AD-heavy, Vs AP-heavy, Vs Burst/Dive, Vs Tanks + Healing).
   */
  focus?: BuildFocus;
}

export function generateAdaptiveBuild(
  championId: number,
  analysis: DraftAnalysis,
  dd: DraftDD,
  options: AdaptiveOptions = {},
): Build | null {
  const champ = dd.champion(championId);
  const profile = profileOf(dd, championId);
  if (!champ || !profile) return null;

  const role = analysis.userRole;
  const m = analysis.matchup;
  const lane = m.laneOpponent?.profile;
  const laneName = m.laneOpponent?.name;
  const notes: string[] = [];

  const laneAP = lane ? lane.dmg[1] >= 60 : false;
  const laneAD = lane ? lane.dmg[0] >= 60 : false;
  const vsAP = laneAP || (!lane && m.enemy.apHeavy);
  const vsAD = laneAD || (!lane && m.enemy.adHeavy);
  const lanePoke = Boolean(lane?.flags.includes('poke') || (lane?.flags.includes('ranged') && lane.dmg[1] >= 60));
  const laneBurst = Boolean(lane?.flags.includes('burst'));
  const poke = lanePoke || m.enemy.poke;
  const burst = laneBurst || m.enemy.burstCount >= 2;
  /** Name the lane opponent only when the trait is really theirs, else say it's the comp. */
  const who = (laneHas: boolean) => (laneHas && laneName ? laneName : 'their comp');
  const heavyCC = m.enemy.ccCount >= 3;
  const arch = profile.arch;
  const squishy = arch !== 'tank' && arch !== 'bruiser' && arch !== 'engageSupport';
  const slots = options.shardSlots && options.shardSlots.length >= 3 ? options.shardSlots : DEFAULT_SHARD_SLOTS;

  // ---- runes
  let primary: number;
  let sub: number;
  let perks: number[]; // 4 primary + 2 secondary
  switch (arch) {
    case 'tank': {
      const row3 = burst || laneAD ? R.bonePlating : poke || vsAP ? R.secondWind : R.conditioning;
      if (row3 === R.bonePlating) notes.push(`Bone Plating vs ${burst ? 'burst' : 'AD'} (${who(burst ? laneBurst : laneAD)})`);
      else if (row3 === R.secondWind) notes.push(`Second Wind vs ${poke ? 'poke' : 'AP'} (${who(poke ? lanePoke : laneAP)})`);
      primary = TREE.resolve; sub = TREE.sorcery;
      perks = [R.grasp, poke ? R.fontOfLife : R.demolish, row3, vsAP ? R.unflinching : R.overgrowth, R.manaflow, R.transcendence];
      break;
    }
    case 'bruiser': {
      const legend = heavyCC ? R.tenacity : R.alacrity;
      if (heavyCC) notes.push('Legend: Tenacity vs heavy CC');
      const row3 = burst || laneAD ? R.bonePlating : R.secondWind;
      notes.push(row3 === R.bonePlating ? 'Bone Plating secondary vs burst/AD' : 'Second Wind secondary');
      primary = TREE.precision; sub = TREE.resolve;
      perks = [R.conqueror, R.triumph, legend, m.enemy.tankCount >= 2 ? R.cutDown : R.lastStand, row3, R.overgrowth];
      break;
    }
    case 'burstMage':
      primary = TREE.domination; sub = TREE.sorcery;
      perks = [R.electrocute, R.suddenImpact, R.eyeball, R.ultimateHunter, R.absoluteFocus, R.gatheringStorm];
      break;
    case 'controlMage':
      primary = TREE.sorcery; sub = TREE.inspiration;
      perks = [R.comet, R.manaflow, R.transcendence, R.gatheringStorm, R.magicalFootwear, R.cosmicInsight];
      break;
    case 'marksman': {
      if (poke) {
        notes.push(`Resolve secondary vs poke (${who(lanePoke)})`);
        primary = TREE.precision; sub = TREE.resolve;
        perks = [R.lethalTempo, R.presence, R.alacrity, m.enemy.tankCount >= 2 ? R.cutDown : R.coup, R.secondWind, R.overgrowth];
      } else {
        primary = TREE.precision; sub = TREE.domination;
        perks = [R.lethalTempo, R.presence, R.alacrity, m.enemy.tankCount >= 2 ? R.cutDown : R.coup, R.tasteOfBlood, R.ultimateHunter];
      }
      if (m.enemy.tankCount >= 2) notes.push('Cut Down vs tanks');
      break;
    }
    case 'assassin':
      primary = TREE.domination; sub = TREE.precision;
      perks = [R.electrocute, R.suddenImpact, R.eyeball, R.ultimateHunter, R.triumph, R.cutDown];
      break;
    case 'enchanter':
      if (m.enemy.dive) {
        notes.push('Guardian vs dive');
        primary = TREE.resolve; sub = TREE.sorcery;
        perks = [R.guardian, R.fontOfLife, R.bonePlating, R.revitalize, R.manaflow, R.transcendence];
      } else {
        primary = TREE.sorcery; sub = TREE.inspiration;
        perks = [R.aery, R.manaflow, R.transcendence, R.waterwalking, R.magicalFootwear, R.biscuit];
      }
      break;
    case 'engageSupport':
      primary = TREE.resolve; sub = TREE.inspiration;
      perks = [m.enemy.poke ? R.guardian : R.aftershock, R.fontOfLife, burst ? R.bonePlating : R.secondWind, R.revitalize, R.magicalFootwear, R.cosmicInsight];
      break;
  }

  // ---- stat shards: resist when the lane/comp is one-sided, else the archetype default
  const flexWant = vsAP ? [SHARD.magicResist, SHARD.healthScaling, SHARD.adaptive] : vsAD ? [SHARD.armor, SHARD.healthScaling, SHARD.adaptive] : [SHARD.adaptive, SHARD.healthScaling];
  const defWant = vsAP ? [SHARD.magicResist, SHARD.healthScaling, SHARD.baseHealth] : vsAD ? [SHARD.armor, SHARD.healthScaling, SHARD.baseHealth] : squishy ? [SHARD.healthScaling, SHARD.baseHealth] : [SHARD.baseHealth, SHARD.healthScaling];
  const offWant = arch === 'marksman' ? [SHARD.attackSpeed, SHARD.adaptive] : arch === 'tank' || arch === 'enchanter' || arch === 'engageSupport' ? [SHARD.haste, SHARD.adaptive] : [SHARD.adaptive];
  const shards = [pickShard(slots[0], offWant), pickShard(slots[1], flexWant), pickShard(slots[2], defWant)];
  if (shards.includes(SHARD.magicResist)) notes.push(`Magic Resist shard vs ${laneName ?? 'AP-heavy enemy'}`);
  if (shards.includes(SHARD.armor)) notes.push(`Armor shard vs ${laneName ?? 'AD-heavy enemy'}`);
  if (!shards.includes(SHARD.magicResist) && !shards.includes(SHARD.armor) && (vsAP || vsAD)) notes.push('Health scaling shard vs one-sided damage');

  // ---- items
  // Only items this patch actually sells on Summoner's Rift (Data Dragon's map-11 shop flag), so a
  // removed / mode-only item never lands in the in-game shop page.
  const ok = (id: number) => {
    if (!dd.ready) return true;
    const it = dd.item(id) as { sr?: boolean } | undefined;
    return Boolean(it) && it?.sr !== false;
  };
  const dedupe = (ids: number[], ...against: number[][]) => {
    const seen = new Set(against.flat());
    return ids.filter((id, i) => ok(id) && !seen.has(id) && ids.indexOf(id) === i);
  };

  const tpl = coreFor(arch, profile);
  let core = [...tpl.core];
  // Boots swap
  if (vsAP && heavyCC) { core[0] = I.mercury; notes.push("Mercury's Treads vs AP + CC"); }
  // Tanks / engage supports start on Plated Steelcaps: swap them out against an AP-heavy team.
  else if (vsAP && core[0] === I.steelcaps) { core[0] = I.mercury; notes.push("Mercury's Treads vs AP"); }
  else if (vsAD && arch !== 'tank' && arch !== 'bruiser' && arch !== 'engageSupport') { core[0] = I.steelcaps; notes.push("Plated Steelcaps vs AD"); }
  // v2.1.0: a lot of crowd control (4+ CC champions) and no physical threat: tenacity boots.
  else if (m.enemy.ccCount >= 4 && !vsAD && arch !== 'marksman' && core[0] !== I.mercury) { core[0] = I.mercury; notes.push("Mercury's Treads vs heavy CC"); }
  core = core.slice(0, 3).filter(ok);

  const apChamp = profile.dmg[1] > profile.dmg[0];
  const tankish = arch === 'tank' || arch === 'engageSupport';
  const antiAD = tankish ? [I.thornmail, I.randuin, I.frozenHeart] : apChamp ? [I.zhonya, I.guardianAngel] : [I.deathsDance, I.guardianAngel];
  const antiAP = tankish ? [I.kaenicRookern, I.spiritVisage, I.forceOfNature] : apChamp ? [I.banshee, I.maw] : arch === 'bruiser' ? [I.maw, I.kaenicRookern] : [I.maw, I.banshee];

  // Which enemy picks each situational block answers. Built from the real draft, so the in-game
  // shop says e.g. "Anti-Burst vs Zed, Evelynn" instead of a generic list.
  const foes = m.enemies ?? [];
  const named = (pred: (p: TacticalProfile) => boolean) => foes.filter((e) => pred(e.profile)).map((e) => e.name);
  const vsNames: NonNullable<Build['situationalVs']> = {
    antiAD: named((p) => p.dmg[0] >= 60),
    antiAP: named((p) => p.dmg[1] >= 60),
    antiBurst: named((p) => p.flags.includes('burst')),
    antiHeal: named((p) => p.flags.includes('heal')),
    antiTank: named((p) => p.arch === 'tank' || p.flags.includes('tank')),
  };
  /** How much each threat matters in this draft (0 = not present). */
  const weight: Record<SituationalKey, number> = {
    antiAD: m.enemyBalance.picked ? m.enemyBalance.adPercent / 20 : 1,
    antiAP: m.enemyBalance.picked ? m.enemyBalance.apPercent / 20 : 1,
    antiBurst: 0,
    antiHeal: 0,
    antiTank: 0,
  };

  // Resist blocks only when that damage type is really on the enemy team (both until we know).
  const knowDamage = m.enemyBalance.picked >= 2;
  const situational: Build['items']['situational'] = {};
  if (!knowDamage || m.enemyBalance.adPercent >= 30 || laneAD) situational.antiAD = dedupe(antiAD, core);
  if (!knowDamage || m.enemyBalance.apPercent >= 30 || laneAP) situational.antiAP = dedupe(antiAP, core);

  if (burst) {
    situational.antiBurst = dedupe(apChamp ? [I.zhonya, I.banshee, I.guardianAngel] : [I.guardianAngel, I.maw, I.edgeOfNight], core);
    weight.antiBurst = 4 + m.enemy.burstCount + (laneBurst ? 2 : 0);
    notes.push(`Anti-burst items vs ${laneBurst && laneName ? laneName : 'their burst'}`);
  }
  // One big healer (Soraka, Vladimir, Dr. Mundo...) is already enough reason for Grievous Wounds.
  const heavyHealer = foes.some((e) => HEAVY_HEALERS.has(e.slug));
  const heal = Boolean(lane?.flags.includes('heal')) || m.enemy.healCount >= 2 || heavyHealer;
  if (heal) {
    // Chemtech Putrifier is no longer sold (Data Dragon 16.x): enchanters take Oblivion Orb.
    const pick = arch === 'marksman' ? I.mortalReminder : arch === 'enchanter' ? I.oblivionOrb : tankish ? I.thornmail : apChamp ? I.morello : arch === 'bruiser' ? I.chempunk : I.executioner;
    situational.antiHeal = dedupe([pick, apChamp ? I.oblivionOrb : I.executioner], core);
    weight.antiHeal = 3 + m.enemy.healCount;
    notes.push('Anti-heal vs ' + (lane?.flags.includes('heal') && laneName ? laneName : 'their healing'));
  }
  if (m.enemy.tankCount >= 2 || m.enemyBalance.frontline.value >= HIGH_FRONT) {
    situational.antiTank = dedupe(
      arch === 'marksman' ? [I.lordDominik, I.botrk] : arch === 'bruiser' ? (apChamp ? [I.voidStaff, I.liandry] : [I.blackCleaver, I.lordDominik]) : arch === 'assassin' ? (apChamp ? [I.voidStaff, I.liandry] : [I.serylda, I.lordDominik]) : [I.voidStaff, I.liandry],
      core,
    );
    weight.antiTank = 3 + m.enemy.tankCount;
    notes.push('Anti-tank penetration');
  }

  const situationalOrder = (Object.keys(weight) as SituationalKey[])
    .filter((k) => (situational[k]?.length ?? 0) > 0)
    .sort((a, b) => weight[b] - weight[a]);
  const situationalVs: NonNullable<Build['situationalVs']> = {};
  for (const k of situationalOrder) if (vsNames[k]?.length) situationalVs[k] = vsNames[k];

  // ---- situational focus: a really different build, not just another shard
  const focus = options.focus;
  if (focus) {
    const put = (index: number, ids: number[] | undefined) => {
      const id = (ids ?? []).find((x) => ok(x) && !core.includes(x));
      if (id === undefined) return;
      if (core.length > index) core[index] = id;
      else core.push(id);
    };
    const resolveSecondary = (a: number, b: number) => {
      if (primary === TREE.resolve) {
        perks[2] = a; // row 3 of Resolve (Bone Plating / Second Wind / Conditioning)
      } else {
        sub = TREE.resolve;
        perks[4] = a;
        perks[5] = b;
      }
    };
    if (focus === 'ad') {
      if (!tankish || core[0] !== I.steelcaps) core[0] = I.steelcaps;
      put(2, antiAD);
      resolveSecondary(R.bonePlating, R.overgrowth);
      notes.push('Plated Steelcaps, armor item and Bone Plating vs physical damage');
    } else if (focus === 'ap') {
      core[0] = I.mercury;
      put(2, antiAP);
      resolveSecondary(R.secondWind, R.overgrowth);
      notes.push("Mercury's Treads, magic resist item and Second Wind vs magic damage");
    } else if (focus === 'burst') {
      put(1, apChamp ? [I.zhonya, I.banshee] : tankish ? [I.randuin, I.thornmail] : [I.guardianAngel, I.edgeOfNight, I.maw]);
      put(2, apChamp ? [I.banshee, I.zhonya] : tankish ? [I.forceOfNature, I.spiritVisage] : [I.maw, I.edgeOfNight, I.deathsDance]);
      resolveSecondary(R.bonePlating, R.revitalize === perks[3] ? R.overgrowth : R.revitalize);
      notes.push('Survive the opener: defensive item early and Bone Plating vs burst / dive');
    } else if (focus === 'tanks') {
      put(1, arch === 'marksman' ? [I.botrk, I.lordDominik] : apChamp ? [I.liandry, I.voidStaff] : tankish ? [I.thornmail, I.sunfire] : [I.blackCleaver, I.lordDominik]);
      put(2, arch === 'marksman' ? [I.lordDominik, I.mortalReminder] : apChamp ? [I.voidStaff, I.oblivionOrb] : tankish ? [I.sunfire, I.heartsteel] : [I.lordDominik, I.chempunk, I.executioner]);
      const precision = primary === TREE.precision || sub === TREE.precision;
      if (primary === TREE.precision) perks[3] = R.cutDown;
      else if (sub === TREE.precision) perks[5] = R.cutDown;
      else if (primary !== TREE.resolve && primary !== TREE.precision) {
        sub = TREE.precision;
        perks[4] = R.triumph;
        perks[5] = R.cutDown;
      }
      void precision;
      notes.push('Penetration and anti-heal vs tanks + healing, Cut Down');
    }
    if (sub === primary) sub = primary === TREE.resolve ? TREE.inspiration : TREE.resolve;
  }

  // ---- spells
  const spells = chooseSpells(role, arch, Boolean(lane?.flags.includes('heal')), burst, notes);

  const label = laneName ? `${champ.name} vs ${laneName}` : `${champ.name} vs Comp`;
  const out: Build = {
    id: `${champ.id.toLowerCase()}-${(m.laneOpponent?.slug ?? 'comp').toLowerCase()}`,
    label,
    championId,
    runes: { primaryStyleId: primary, subStyleId: sub, selectedPerkIds: [...perks, ...shards] },
    spells,
    items: { starter: starterFor(arch, role).filter(ok), core, situational },
    situationalVs,
    situationalOrder,
    note: notes.length ? `Auto-adjusted: ${notes.slice(0, 3).join(' · ')}` : 'Standard build (no strong matchup signals yet)',
  };
  out.why = explainBuild(out, m, dd);
  return out;
}

const HIGH_FRONT = 3.4;
const SPELL = { flash: 4, ignite: 14, teleport: 12, smite: 11, heal: 7, exhaust: 3, barrier: 21, ghost: 6, cleanse: 1 };

function chooseSpells(role: Role, arch: Archetype, laneHeals: boolean, burst: boolean, notes: string[]): [number, number] {
  switch (role) {
    case 'JUNGLE': return [SPELL.flash, SPELL.smite];
    case 'BOTTOM': return [SPELL.flash, SPELL.heal];
    case 'UTILITY': return arch === 'enchanter' && burst ? [SPELL.flash, SPELL.exhaust] : [SPELL.flash, SPELL.ignite];
    case 'TOP':
      if (laneHeals) { notes.push('Ignite vs healing lane'); return [SPELL.flash, SPELL.ignite]; }
      return [SPELL.flash, SPELL.teleport];
    case 'MIDDLE':
      return arch === 'burstMage' || arch === 'assassin' ? [SPELL.flash, SPELL.ignite] : [SPELL.flash, SPELL.teleport];
  }
}

// ---------------------------------------------------------------- v2.1.0: why this build

type Why = { en: string; sr: string };
const SIT_WHY: Record<SituationalKey, Why> = {
  antiHeal: { en: 'Grievous Wounds cuts their healing by 40%', sr: 'Grievous Wounds smanjuje njihov heal za 40%' },
  antiAD: { en: 'armor vs physical damage', sr: 'armor protiv fizičke štete' },
  antiAP: { en: 'magic resist vs magic damage', sr: 'magic resist protiv magijske štete' },
  antiBurst: { en: 'survive the burst / dive opener', sr: 'preživi burst / dive na početku borbe' },
  antiTank: { en: 'penetration vs stacked health and armor', sr: 'penetracija protiv puno HP-a i armora' },
};
const SIT_LABEL: Record<SituationalKey, string> = { antiAD: 'Anti-AD', antiAP: 'Anti-AP', antiHeal: 'Anti-Heal', antiBurst: 'Anti-Burst', antiTank: 'Anti-Tank' };

const list = (names: string[]) => (names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} +${names.length - 3}`);

const isTier2Boots = (dd: DraftDD, id: number) => {
  const it = dd.item(id) as { tags?: string[] } | undefined;
  return id !== 1001 && Boolean(it?.tags?.includes('Boots'));
};

/**
 * Short reasons for a build, from this draft: the enemy comp (AD / AP split, tanks, healing,
 * crowd control), why these boots, and why the top situational items. Works on any final build
 * (generator, or real meta items with the generator's situational blocks). Item names come from
 * the current patch's Data Dragon (proper names stay in English in both languages).
 */
export function explainBuild(build: Build, m: DraftAnalysis['matchup'], dd: DraftDD): Why[] {
  const why: Why[] = [];
  const name = (id: number) => (dd.item(id) as { name?: string } | undefined)?.name ?? `Item ${id}`;
  const b = m.enemyBalance;
  const e = m.enemy;
  const heavyCC = e.ccCount >= 3;
  const foes = m.enemies ?? [];
  const named = (pred: (p: TacticalProfile) => boolean) => foes.filter((x) => pred(x.profile)).map((x) => x.name);

  // 1) The enemy comp in one line.
  if (b.picked > 0) {
    const en = [`${Math.round(b.adPercent)}% AD`, `${Math.round(b.apPercent)}% AP`];
    const sr = [`${Math.round(b.adPercent)}% AD`, `${Math.round(b.apPercent)}% AP`];
    if (e.tankCount > 0) { en.push(`${e.tankCount} tank${e.tankCount > 1 ? 's' : ''}`); sr.push(`tenkova: ${e.tankCount}`); }
    if (e.healCount > 0) { en.push(`${e.healCount} healer${e.healCount > 1 ? 's' : ''}`); sr.push(`heal šampiona: ${e.healCount}`); }
    if (e.ccCount > 0) { en.push(`${heavyCC ? 'heavy CC' : 'CC'} (${e.ccCount})`); sr.push(`${heavyCC ? 'puno CC-a' : 'CC'} (${e.ccCount})`); }
    why.push({ en: `Enemy team (${b.picked}/5 picked): ${en.join(' · ')}.`, sr: `Protivnički tim (${b.picked}/5 izabrano): ${sr.join(' · ')}.` });
  } else {
    why.push({ en: 'No enemy picks yet: standard build, it adapts as they lock in.', sr: 'Protivnici još nisu izabrali: standardni build, prilagođava se čim zaključaju.' });
  }

  // 2) Boots (the first tier-2 boots of the build path).
  const boots = build.items.core.find((id) => isTier2Boots(dd, id));
  const adNames = named((p) => p.dmg[0] >= 60);
  const apNames = named((p) => p.dmg[1] >= 60);
  if (boots === I.steelcaps) {
    why.push({
      en: `${name(boots)}: armor and less basic-attack damage${adNames.length ? ` vs ${list(adNames)}` : ''}.`,
      sr: `${name(boots)}: armor i manje štete od osnovnih napada${adNames.length ? ` protiv ${list(adNames)}` : ''}.`,
    });
  } else if (boots === I.mercury) {
    const vs = apNames.length ? list(apNames) : null;
    why.push({
      en: `${name(boots)}: magic resist and tenacity${heavyCC ? ` vs heavy CC (${e.ccCount})` : ''}${vs ? `${heavyCC ? ' and' : ' vs'} ${vs}` : ''}.`,
      sr: `${name(boots)}: magic resist i tenacity${heavyCC ? ` protiv puno CC-a (${e.ccCount})` : ''}${vs ? `${heavyCC ? ' i' : ' protiv'} ${vs}` : ''}.`,
    });
  } else if (boots !== undefined) {
    why.push({
      en: `${name(boots)}: the usual boots for your champion, the enemy damage and CC don't call for a swap.`,
      sr: `${name(boots)}: uobičajene čizme za tvog šampiona, protivnička šteta i CC ne traže zamjenu.`,
    });
  }

  // 3) The two biggest situational answers.
  const order = [...(build.situationalOrder ?? []), ...(Object.keys(build.items.situational) as SituationalKey[])].filter((k, i, a) => a.indexOf(k) === i);
  for (const k of order.slice(0, 2)) {
    const ids = build.items.situational[k] ?? [];
    if (!ids.length) continue;
    const t = SIT_WHY[k];
    const who = build.situationalVs?.[k] ?? [];
    const items = ids.slice(0, 2).map(name).join(' / ');
    why.push({
      en: `${SIT_LABEL[k]} (${items}): ${t.en}${who.length ? ` (vs ${list(who)})` : ''}.`,
      sr: `${SIT_LABEL[k]} (${items}): ${t.sr}${who.length ? ` (protiv ${list(who)})` : ''}.`,
    });
  }
  return why;
}

/**
 * The meta item path (real games) keeps its boots unless the enemy draft made the generator swap
 * them (Plated Steelcaps vs AD, Mercury's Treads vs AP / CC): then the swap is applied to it too.
 */
export function withEnemyBoots(metaCore: number[], adaptiveCore: number[], standardCore: number[] | undefined, dd: DraftDD): number[] {
  const want = adaptiveCore.find((id) => isTier2Boots(dd, id));
  const usual = (standardCore ?? []).find((id) => isTier2Boots(dd, id));
  if (!want || want === usual || metaCore.includes(want)) return metaCore;
  const at = metaCore.findIndex((id) => isTier2Boots(dd, id));
  if (at < 0) return metaCore;
  const out = [...metaCore];
  out[at] = want;
  return out;
}
