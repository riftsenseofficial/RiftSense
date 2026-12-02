import type { Archetype, DmgProfile, Flag, Role, TacticalProfile } from './types';

/**
 * Curated tactical profiles. This is DATA, meant to be edited: scores, counters and synergies are
 * hand-made heuristics, not statistics. Keys are Data Dragon slugs (champion.json "id").
 * Champions missing here still work in the analysis (profile derived from Data Dragon tags) but
 * are never recommended or suggested as bans.
 */

const AD: DmgProfile = [88, 0, 12];
const AP: DmgProfile = [0, 92, 8];
const HY: DmgProfile = [48, 46, 6];
const VAYNE: DmgProfile = [76, 0, 24];

const T = 'TOP', J = 'JUNGLE', M = 'MIDDLE', B = 'BOTTOM', S = 'UTILITY';

function P(
  dmg: DmgProfile,
  engage: number,
  frontline: number,
  waveclear: number,
  scaling: number,
  roles: Role[],
  arch: Archetype,
  flags: Flag[] = [],
  counters: string[] = [],
  synergies: string[] = [],
  power = 3,
): TacticalProfile {
  return { dmg, engage, frontline, waveclear, scaling, roles, arch, flags, counters, synergies, power };
}

export const PROFILES: Record<string, TacticalProfile> = {
  // ---------------------------------------------------------------- TOP
  Aatrox: P(AD, 3, 3, 4, 4, [T], 'bruiser', ['melee', 'heal'], ['Darius', 'Sett'], [], 4),
  Camille: P(AD, 4, 3, 2, 4, [T], 'bruiser', ['melee', 'dive', 'cc'], ['Teemo', 'Gnar'], [], 3),
  Darius: P(AD, 3, 4, 3, 3, [T], 'bruiser', ['melee', 'heal'], ['Sett', 'Renekton'], [], 3),
  Fiora: P(AD, 2, 2, 2, 5, [T], 'bruiser', ['melee', 'heal'], ['Aatrox', 'Teemo'], [], 4),
  Garen: P(AD, 3, 4, 3, 3, [T], 'bruiser', ['melee', 'heal'], ['Teemo', 'Gnar'], [], 2),
  Gnar: P(AD, 4, 4, 3, 4, [T], 'bruiser', ['ranged', 'cc', 'poke'], ['Darius', 'Garen', 'Tryndamere'], [], 3),
  Gwen: P(AP, 3, 3, 3, 5, [T], 'bruiser', ['melee', 'heal'], ['Garen', 'Darius'], [], 3),
  Illaoi: P(AD, 3, 4, 3, 4, [T], 'bruiser', ['melee', 'heal'], ['Sett', 'Darius'], [], 3),
  Irelia: P(AD, 3, 3, 4, 4, [T, M], 'bruiser', ['melee', 'dive', 'heal'], ['Garen', 'Renekton'], [], 3),
  Jax: P(AD, 4, 3, 2, 5, [T, J], 'bruiser', ['melee', 'dive'], ['Darius', 'Garen'], [], 3),
  KSante: P(AD, 4, 5, 3, 4, [T], 'tank', ['melee', 'cc', 'tank'], ['Gnar', 'Fiora'], [], 3),
  Malphite: P(AP, 4, 5, 3, 3, [T, S], 'tank', ['melee', 'dive', 'cc', 'tank'], ['Yasuo', 'Tryndamere', 'MasterYi', 'Fiora'], ['Yasuo', 'Orianna', 'Kaisa'], 3),
  Mordekaiser: P(AP, 3, 4, 3, 3, [T], 'bruiser', ['melee', 'tank'], ['Darius', 'Garen'], [], 3),
  Ornn: P(HY, 5, 5, 3, 4, [T], 'tank', ['melee', 'cc', 'tank'], ['Garen', 'Mordekaiser'], ['Jinx', 'Kaisa'], 3),
  Renekton: P(AD, 4, 3, 3, 2, [T], 'bruiser', ['melee', 'dive', 'heal'], ['Teemo', 'Gnar'], [], 3),
  Sett: P(AD, 3, 4, 3, 3, [T], 'bruiser', ['melee', 'cc'], ['Renekton', 'Garen'], [], 3),
  Shen: P(HY, 4, 5, 2, 3, [T], 'tank', ['melee', 'cc', 'tank', 'peel'], ['Tryndamere', 'Yasuo'], [], 3),
  Teemo: P(AP, 1, 1, 3, 3, [T], 'controlMage', ['ranged', 'poke'], ['Darius', 'Garen', 'Tryndamere', 'Aatrox'], [], 2),
  Tryndamere: P(AD, 2, 2, 3, 5, [T], 'bruiser', ['melee'], ['Garen', 'Darius'], [], 3),
  Volibear: P(AD, 4, 4, 3, 3, [T, J], 'bruiser', ['melee', 'heal', 'dive', 'cc', 'tank'], ['Gnar', 'Fiora'], [], 3),

  // ---------------------------------------------------------------- JUNGLE
  Amumu: P(AP, 5, 5, 3, 3, [J], 'tank', ['melee', 'cc', 'tank', 'dive'], [], ['Orianna', 'MissFortune'], 3),
  Ekko: P(AP, 4, 3, 3, 3, [J, M], 'assassin', ['melee', 'burst', 'dive'], ['Zed', 'Katarina'], [], 3),
  Elise: P(AP, 4, 2, 2, 3, [J], 'burstMage', ['burst', 'dive', 'cc'], ['Khazix', 'LeeSin'], [], 3),
  Evelynn: P(AP, 4, 1, 3, 4, [J], 'assassin', ['melee', 'burst', 'dive'], ['Ahri', 'Syndra'], [], 3),
  Graves: P(AD, 2, 3, 4, 3, [J], 'assassin', ['ranged', 'burst'], ['Sejuani', 'Nocturne'], [], 3),
  Hecarim: P(AD, 5, 3, 3, 3, [J], 'bruiser', ['melee', 'dive', 'cc'], ['Elise', 'Graves'], [], 3),
  JarvanIV: P(AD, 5, 4, 2, 3, [J], 'bruiser', ['melee', 'dive', 'cc'], ['Graves', 'Khazix'], ['Yasuo', 'Orianna'], 3),
  Kayn: P(AD, 4, 3, 3, 4, [J], 'assassin', ['melee', 'heal', 'dive', 'burst'], ['Nocturne', 'Amumu'], [], 3),
  Khazix: P(AD, 3, 1, 2, 3, [J], 'assassin', ['melee', 'burst', 'dive'], ['Elise', 'Evelynn'], [], 3),
  LeeSin: P(AD, 4, 2, 2, 2, [J], 'bruiser', ['melee', 'dive'], ['Elise', 'Nidalee'], [], 3),
  MasterYi: P(AD, 1, 1, 3, 5, [J], 'assassin', ['melee'], ['Graves', 'Shen'], [], 3),
  Nidalee: P(AP, 1, 1, 2, 3, [J], 'burstMage', ['ranged', 'poke', 'burst'], ['Khazix', 'Evelynn'], [], 3),
  Nocturne: P(AD, 4, 2, 2, 3, [J], 'assassin', ['melee', 'dive', 'burst'], ['Elise', 'Evelynn'], [], 3),
  Rammus: P(AP, 4, 5, 1, 2, [J], 'tank', ['melee', 'cc', 'tank'], ['MasterYi', 'Tryndamere'], [], 2),
  Sejuani: P(HY, 5, 5, 3, 3, [J], 'tank', ['melee', 'cc', 'tank', 'dive'], ['Graves', 'Hecarim'], ['Jinx', 'Kaisa'], 3),
  Vi: P(AD, 5, 3, 2, 3, [J], 'bruiser', ['melee', 'dive', 'cc', 'burst'], ['Nidalee', 'Kayn'], [], 3),
  Viego: P(AD, 3, 3, 3, 4, [J], 'bruiser', ['melee', 'heal'], ['Elise', 'Evelynn'], [], 3),
  Warwick: P(AD, 4, 3, 3, 3, [J], 'bruiser', ['melee', 'dive', 'heal'], ['Nidalee', 'Elise'], [], 3),
  XinZhao: P(AD, 4, 3, 2, 3, [J], 'bruiser', ['melee', 'dive'], ['Nidalee', 'Elise'], [], 3),
  Zac: P(AP, 5, 5, 3, 3, [J], 'tank', ['melee', 'cc', 'tank', 'dive', 'heal'], ['Elise', 'Graves'], ['Orianna', 'Yasuo'], 3),

  // ---------------------------------------------------------------- MID
  Ahri: P(AP, 3, 1, 3, 3, [M], 'burstMage', ['ranged', 'burst', 'dive'], ['Cassiopeia', 'Viktor', 'Azir'], [], 3),
  Akali: P(AP, 3, 2, 3, 4, [M, T], 'assassin', ['melee', 'burst', 'dive'], ['Viktor', 'Xerath'], [], 3),
  Anivia: P(AP, 2, 2, 5, 5, [M], 'controlMage', ['ranged', 'cc'], ['Yasuo', 'Fizz'], [], 3),
  Annie: P(AP, 4, 1, 3, 3, [M, S], 'burstMage', ['ranged', 'burst', 'cc'], ['Syndra', 'Viktor'], [], 3),
  Azir: P(AP, 3, 1, 4, 5, [M], 'controlMage', ['ranged', 'poke'], ['Cassiopeia', 'Veigar'], [], 3),
  Cassiopeia: P(AP, 2, 1, 3, 5, [M], 'controlMage', ['ranged', 'poke'], ['Yasuo', 'Fizz', 'Kassadin'], [], 3),
  Fizz: P(AP, 4, 1, 3, 3, [M], 'assassin', ['melee', 'burst', 'dive'], ['Syndra', 'Veigar', 'Xerath'], [], 3),
  Galio: P(AP, 5, 5, 4, 3, [M], 'tank', ['melee', 'dive', 'cc', 'tank'], ['Ahri', 'Syndra', 'Leblanc', 'Fizz', 'Annie', 'Veigar', 'Zed', 'Katarina'], ['Yasuo', 'JarvanIV', 'Jinx'], 4),
  Hwei: P(AP, 1, 1, 4, 4, [M], 'controlMage', ['ranged', 'poke'], ['Cassiopeia', 'Azir'], [], 3),
  Kassadin: P(AP, 4, 2, 3, 5, [M], 'assassin', ['melee', 'dive'], ['Ahri', 'Lux'], [], 3),
  Katarina: P(AP, 4, 1, 4, 4, [M], 'assassin', ['melee', 'burst', 'dive'], ['Syndra', 'Veigar'], [], 3),
  Leblanc: P(AP, 3, 1, 3, 3, [M], 'assassin', ['ranged', 'burst'], ['Viktor', 'Xerath', 'Lux'], [], 3),
  Lissandra: P(AP, 4, 3, 3, 3, [M], 'controlMage', ['ranged', 'cc'], ['Zed', 'Katarina'], [], 3),
  Lux: P(AP, 2, 1, 4, 3, [M, S], 'controlMage', ['ranged', 'poke', 'burst'], ['Veigar', 'Xerath'], ['Caitlyn', 'Jhin'], 3),
  Malzahar: P(AP, 2, 2, 5, 3, [M], 'controlMage', ['ranged', 'cc'], ['Zed', 'Katarina', 'Fizz'], [], 3),
  Orianna: P(AP, 4, 2, 4, 4, [M], 'controlMage', ['ranged', 'cc', 'poke'], ['Fizz', 'Veigar'], ['Yasuo', 'JarvanIV', 'Malphite'], 3),
  Ryze: P(AP, 2, 3, 4, 5, [M], 'controlMage', ['ranged'], ['Vex', 'Lux'], [], 3),
  Sylas: P(AP, 4, 3, 3, 4, [M], 'assassin', ['melee', 'burst', 'dive', 'heal'], ['Zed', 'Katarina'], [], 3),
  Syndra: P(AP, 2, 1, 4, 4, [M], 'burstMage', ['ranged', 'burst'], ['Zed', 'Cassiopeia'], [], 3),
  Talon: P(AD, 3, 1, 3, 3, [M], 'assassin', ['melee', 'burst', 'dive'], ['Syndra', 'Lux'], [], 3),
  TwistedFate: P(AP, 3, 1, 4, 4, [M], 'controlMage', ['ranged', 'cc'], ['Zed', 'Katarina'], [], 3),
  Veigar: P(AP, 2, 1, 4, 5, [M], 'burstMage', ['ranged', 'burst'], ['Katarina', 'Zed', 'Fizz'], [], 3),
  Vex: P(AP, 3, 1, 4, 3, [M], 'burstMage', ['ranged', 'burst'], ['Zed', 'Fizz', 'Katarina'], [], 3),
  Viktor: P(AP, 2, 2, 5, 5, [M], 'controlMage', ['ranged', 'poke'], ['Zed', 'Katarina'], [], 4),
  Vladimir: P(AP, 1, 3, 4, 5, [M, T], 'controlMage', ['ranged', 'heal'], ['Ahri', 'Annie'], [], 3),
  Xerath: P(AP, 2, 1, 4, 4, [M, S], 'controlMage', ['ranged', 'poke'], ['Cassiopeia', 'Azir'], [], 3),
  Yasuo: P(AD, 3, 2, 4, 4, [M, B], 'bruiser', ['melee', 'dive'], ['Ahri', 'Syndra', 'Orianna'], ['Malphite', 'JarvanIV', 'Galio'], 3),
  Yone: P(AD, 3, 2, 3, 4, [M, T], 'bruiser', ['melee', 'dive'], ['Ahri', 'Syndra'], [], 3),
  Zed: P(AD, 3, 1, 3, 3, [M], 'assassin', ['melee', 'burst', 'dive'], ['Syndra', 'Cassiopeia', 'Xerath'], [], 4),
  Zoe: P(AP, 1, 1, 3, 3, [M], 'burstMage', ['ranged', 'poke', 'burst'], ['Azir', 'Cassiopeia'], [], 3),

  // ---------------------------------------------------------------- BOT
  Aphelios: P(AD, 1, 1, 3, 4, [B], 'marksman', ['ranged'], ['Caitlyn'], ['Leona', 'Nautilus'], 3),
  Ashe: P(AD, 3, 1, 3, 3, [B], 'marksman', ['ranged', 'cc', 'poke'], ['Draven', 'Sivir'], ['Leona', 'Nautilus'], 3),
  Caitlyn: P(AD, 1, 1, 4, 3, [B], 'marksman', ['ranged', 'poke'], ['Jinx', 'Aphelios'], ['Lux', 'Morgana'], 3),
  Draven: P(AD, 1, 1, 3, 3, [B], 'marksman', ['ranged', 'burst'], ['Jhin', 'Ashe'], ['Leona', 'Nautilus', 'Thresh'], 3),
  Ezreal: P(HY, 1, 1, 3, 4, [B], 'marksman', ['ranged', 'poke'], ['Jinx', 'Sivir'], [], 3),
  Jhin: P(AD, 1, 1, 3, 4, [B], 'marksman', ['ranged', 'poke'], ['Sivir', 'Ashe'], ['Lux', 'Morgana'], 3),
  Jinx: P(AD, 1, 1, 5, 5, [B], 'marksman', ['ranged'], ['Aphelios', 'Ezreal'], ['Lulu', 'Janna', 'Galio'], 4),
  Kaisa: P(HY, 3, 1, 3, 4, [B], 'marksman', ['ranged', 'burst'], ['Jinx', 'Ashe'], ['Nautilus', 'Leona'], 3),
  KogMaw: P(HY, 1, 1, 3, 5, [B], 'marksman', ['ranged'], ['Sivir', 'Aphelios'], ['Lulu', 'Janna'], 3),
  Lucian: P(AD, 2, 1, 3, 3, [B], 'marksman', ['ranged', 'burst'], ['Jinx', 'Aphelios'], ['Nami', 'Braum'], 3),
  MissFortune: P(AD, 1, 1, 4, 3, [B], 'marksman', ['ranged', 'poke'], ['Jinx', 'Aphelios'], ['Leona', 'Amumu'], 3),
  Samira: P(AD, 4, 1, 3, 4, [B], 'marksman', ['ranged', 'burst', 'dive'], ['Draven', 'Ashe'], ['Nautilus', 'Alistar'], 3),
  Sivir: P(AD, 1, 1, 5, 3, [B], 'marksman', ['ranged'], ['Jinx', 'Caitlyn'], ['Lulu', 'Janna'], 3),
  Smolder: P(AD, 1, 1, 4, 5, [B], 'marksman', ['ranged'], ['Aphelios', 'Ezreal'], [], 3),
  Tristana: P(AD, 3, 1, 3, 4, [B], 'marksman', ['ranged', 'burst', 'dive'], ['Draven', 'Jinx'], [], 3),
  Twitch: P(AD, 1, 1, 3, 5, [B], 'marksman', ['ranged', 'burst'], ['Sivir', 'Jinx'], ['Lulu', 'Yuumi'], 3),
  Varus: P(HY, 1, 1, 3, 3, [B], 'marksman', ['ranged', 'poke', 'burst'], ['Jinx', 'Aphelios'], ['Lux', 'Morgana'], 3),
  Vayne: P(VAYNE, 2, 1, 2, 5, [B], 'marksman', ['ranged'], ['Malphite', 'Ornn', 'Sejuani', 'Garen'], ['Lulu', 'Janna'], 3),
  Xayah: P(AD, 2, 1, 3, 4, [B], 'marksman', ['ranged', 'peel'], ['Jinx', 'Aphelios'], ['Rakan'], 3),
  Zeri: P(AD, 2, 1, 4, 4, [B], 'marksman', ['ranged'], ['Aphelios', 'Jinx'], ['Lulu', 'Yuumi'], 3),

  // ---------------------------------------------------------------- SUPPORT
  Alistar: P(AP, 5, 5, 1, 3, [S], 'engageSupport', ['melee', 'cc', 'tank', 'peel', 'dive'], ['Draven', 'Samira'], ['Samira', 'Tristana'], 3),
  Bard: P(AP, 3, 2, 1, 4, [S], 'enchanter', ['ranged', 'cc', 'peel'], [], [], 3),
  Blitzcrank: P(AP, 4, 2, 1, 2, [S], 'engageSupport', ['melee', 'cc'], ['Caitlyn', 'Jinx'], ['Draven', 'Lucian'], 3),
  Brand: P(AP, 2, 1, 4, 3, [S, M], 'burstMage', ['ranged', 'poke', 'burst'], ['Soraka', 'Yuumi'], [], 3),
  Braum: P(HY, 3, 5, 1, 3, [S], 'engageSupport', ['melee', 'cc', 'tank', 'peel'], ['Draven', 'Samira'], ['Lucian', 'Kaisa'], 3),
  Janna: P(AP, 1, 1, 2, 3, [S], 'enchanter', ['ranged', 'peel'], ['Samira', 'Tristana'], ['Jinx', 'Kaisa'], 3),
  Karma: P(AP, 1, 1, 3, 3, [S], 'enchanter', ['ranged', 'poke'], ['Soraka'], [], 3),
  Leona: P(AP, 5, 5, 1, 3, [S], 'engageSupport', ['melee', 'cc', 'tank', 'dive'], ['Caitlyn', 'Jhin'], ['Draven', 'Kaisa'], 3),
  Lulu: P(AP, 2, 1, 2, 4, [S], 'enchanter', ['ranged', 'peel'], ['Samira', 'Tristana'], ['Jinx', 'Kaisa', 'Vayne'], 3),
  Maokai: P(AP, 4, 5, 3, 3, [S, T, J], 'tank', ['melee', 'heal', 'cc', 'tank'], ['Fizz', 'Ahri'], [], 3),
  Morgana: P(AP, 2, 2, 2, 3, [S], 'controlMage', ['ranged', 'cc', 'poke'], ['Blitzcrank', 'Leona', 'Nautilus'], ['Jhin', 'Caitlyn'], 3),
  Nami: P(AP, 2, 1, 2, 3, [S], 'enchanter', ['ranged', 'heal', 'peel'], [], ['Lucian', 'Jhin'], 3),
  Nautilus: P(AP, 5, 5, 1, 3, [S], 'engageSupport', ['melee', 'cc', 'tank', 'dive'], ['Draven', 'Ashe'], ['Samira', 'Kaisa'], 3),
  Pyke: P(AD, 4, 1, 1, 3, [S], 'assassin', ['melee', 'burst', 'dive'], ['Soraka', 'Lux'], [], 3),
  Rakan: P(AP, 5, 2, 1, 3, [S], 'engageSupport', ['dive', 'cc'], [], ['Xayah'], 3),
  Rell: P(AP, 5, 5, 1, 3, [S], 'engageSupport', ['melee', 'cc', 'tank', 'dive'], ['Ashe'], [], 3),
  Renata: P(AP, 2, 1, 2, 4, [S], 'enchanter', ['ranged', 'cc', 'peel'], [], [], 3),
  Seraphine: P(AP, 2, 1, 4, 4, [S, M], 'enchanter', ['ranged', 'poke', 'heal'], [], [], 3),
  Sona: P(AP, 1, 1, 3, 5, [S], 'enchanter', ['ranged', 'heal', 'poke'], [], [], 3),
  Soraka: P(AP, 1, 1, 2, 4, [S], 'enchanter', ['ranged', 'heal'], ['Brand', 'Zyra'], [], 3),
  Thresh: P(AP, 4, 2, 1, 3, [S], 'engageSupport', ['ranged', 'cc', 'peel'], ['Ashe', 'Jhin'], ['Draven', 'Kaisa'], 3),
  Yuumi: P(AP, 1, 1, 1, 4, [S], 'enchanter', ['ranged', 'heal', 'peel'], [], ['Twitch', 'Zeri'], 2),
  Zyra: P(AP, 2, 1, 4, 3, [S], 'controlMage', ['ranged', 'cc', 'poke'], ['Soraka', 'Yuumi'], [], 3),
};

/** Fallback for champions without a curated entry: derived from Data Dragon tags. */
/**
 * Champions without a curated profile whose kit heals a lot. deriveProfile adds the 'heal' flag
 * for them so anti-heal advice also fires against e.g. Dr. Mundo, Swain or Fiddlesticks.
 */
const DERIVED_HEALERS = new Set([
  'DrMundo', 'Swain', 'Fiddlesticks', 'Briar', 'Olaf', 'Nasus', 'Trundle', 'Udyr', 'Yorick',
  'Senna', 'Milio', 'Taric', 'Kindred', 'Belveth',
]);

/** Healing so strong that a single one on the enemy team already calls for Grievous Wounds. */
export const HEAVY_HEALERS = new Set([
  'Soraka', 'Yuumi', 'Milio', 'Sona', 'Nami', 'Vladimir', 'Aatrox', 'Warwick', 'DrMundo', 'Swain', 'Briar', 'Sylas',
]);

export function deriveProfile(tags: string[], slug?: string): TacticalProfile {
  const p = deriveFromTags(tags);
  if (slug && DERIVED_HEALERS.has(slug) && !p.flags.includes('heal')) p.flags = [...p.flags, 'heal'];
  return p;
}

function deriveFromTags(tags: string[]): TacticalProfile {
  const has = (t: string) => tags.includes(t);
  const base = (
    dmg: DmgProfile,
    e: number,
    f: number,
    w: number,
    s: number,
    arch: Archetype,
    flags: Flag[],
  ): TacticalProfile => ({
    dmg, engage: e, frontline: f, waveclear: w, scaling: s, roles: [], arch, flags,
    counters: [], synergies: [], power: 3, derived: true,
  });

  if (has('Tank')) return base(has('Mage') ? AP : AD, 4, 5, 2, 3, 'tank', ['melee', 'tank', 'cc']);
  if (has('Marksman')) return base(AD, 1, 1, 3, 4, 'marksman', ['ranged']);
  if (has('Assassin')) return base(has('Mage') ? AP : AD, 3, 1, 3, 3, 'assassin', ['burst', 'dive']);
  if (has('Mage')) return base(AP, 2, 1, 4, 4, 'controlMage', ['ranged']);
  if (has('Support')) return base(AP, 2, 2, 2, 3, 'enchanter', ['peel']);
  if (has('Fighter')) return base(AD, 3, 3, 3, 3, 'bruiser', ['melee']);
  return base(HY, 2, 2, 3, 3, 'bruiser', []);
}
