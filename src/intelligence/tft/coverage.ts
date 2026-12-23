import { effectOf, keyOf, roleClass } from './items.ts';
import REVIEWED from './reviewed.ts';
import type { Board } from './board.ts';
import { activeTraits, type TftSet } from './sets.ts';
import { text, type ItemData, type Text, type TraitData, type Trust, type UnitData } from './types.ts';

/** What the fight simulator can do. Everything that is not listed is refused or named as missing, never approximated in silence. */
export interface Coverage { trust: Trust; note: Text }
const cover = (trust: Trust, en: string, sr: string): Coverage => ({ trust, note: text(en, sr) });

/** Champions whose whole ability is calculated from the formulas in the game files (set 17, 16.24). */
export const UNITS: Record<string, Coverage> = {
  TFT17_Leona: cover('verified', 'Shield, damage from Armor and Magic Resist, stun.', 'Shield, šteta iz Armor-a i Magic Resist-a, stun.'),
  TFT17_RekSai: cover('assumed', 'Heal and damage around it. The knock-up counts as a stun for its 1 second.', 'Liječenje i šteta oko sebe. Knock-up se računa kao stun od 1 sekunde.'),
  TFT17_Chogath: cover('verified', 'Damage to the lowest Health enemy in range, permanent Health in this fight only.', 'Šteta protivniku sa najmanje Health-a u dometu, trajni Health samo za ovu borbu.'),
  TFT17_Jax: cover('verified', 'Three seconds of flat damage reduction and a shield, then damage and a stun around it.', 'Tri sekunde fiksnog smanjenja štete i shield, pa šteta i stun oko sebe.'),
  TFT17_Gragas: cover('assumed', 'Heal over 2 seconds, damage and Chill at the end. Chill counts as 30% less Attack Speed.', 'Liječenje kroz 2 sekunde, na kraju šteta i Chill. Chill se računa kao 30% manje Attack Speed-a.'),
  TFT17_Mordekaiser: cover('assumed', 'Growing shield, damage around it each second for 4 seconds, 40% of the rest healed. No mana is gained meanwhile.', 'Shield koji raste, šteta oko sebe svake sekunde tokom 4 sekunde, 40% ostatka se liječi. Za to vrijeme ne dobija manu.'),
  TFT17_Ezreal: cover('assumed', 'The shot. The drone from 7 takedowns in earlier rounds is left out.', 'Hitac. Dron koji traži 7 takedowna iz ranijih rundi nije uračunat.'),
  TFT17_Lissandra: cover('assumed', 'The shard hits the current target, enemies next to it take the explosion.', 'Krhotina pogađa trenutnu metu, a protivnici pored nje primaju eksploziju.'),
  TFT17_Veigar: cover('verified', 'One Meepteor on the target. The mini Meepteors need the Meeple trait, which is not simulated.', 'Jedan Meepteor na metu. Mini Meepteori traže Meeple trait, koji se ne simulira.'),
  TFT17_Briar: cover('verified', 'Attack Speed from missing Health, more damage to tanks.', 'Attack Speed iz izgubljenog Health-a, više štete tenkovima.'),
  TFT17_Talon: cover('assumed', 'The bleed runs evenly for 18 seconds and several bleeds add up. The leap goes to a free hex next to the enemy.', 'Bleed ide ravnomjerno 18 sekundi i više njih se sabira. Skok je na slobodan hex pored protivnika.'),
  TFT17_Karma: cover('assumed', 'The damage is split evenly between the target and the two closest enemies.', 'Šteta se dijeli jednako između mete i dva najbliža protivnika.'),
};
export const TRAITS: Record<string, Coverage> = {
  TFT17_HPTank: cover('assumed', 'Health for the team; Brawlers get their own value instead of the team value.', 'Health za tim; Brawleri dobijaju svoju vrijednost umjesto timske.'),
  TFT17_ResistTank: cover('assumed', 'Resists for the team; Bastions get their own value instead, doubled for 10 seconds.', 'Otpornosti za tim; Bastioni dobijaju svoju vrijednost umjesto timske, duplo prvih 10 sekundi.'),
  TFT17_ShieldTank: cover('verified', 'Shield at the start and at 50% Health, Durability while shielded.', 'Shield na početku i na 50% Health-a, Durability dok traje shield.'),
  TFT17_RangedTrait: cover('verified', 'Damage Amp that grows with the distance to the target.', 'Damage Amp koji raste sa udaljenošću mete.'),
  TFT17_FlexTrait: cover('verified', 'Shield for tanks, Damage Amp for the others, double for Voyagers.', 'Shield za tenkove, Damage Amp za ostale, duplo za Voyagere.'),
  TFT17_ManaTrait: cover('assumed', '20% more mana for Conduits, also below the first level, and Mana Regen for the team.', '20% više mane za Conduite, i ispod prvog nivoa, i Mana Regen za tim.'),
};
export const isSimulated = (unitId: string): boolean => unitId in UNITS;

/**
 * Same safety as in the build simulator (theory/coverage.ts): `reviewed.ts` holds the fingerprint of every
 * mechanic as it was described when its rule was written. New numbers are fine, a new description or a new
 * value name switches the mechanic off until a person has read it.
 */
export function fingerprintOf(x: UnitData | TraitData | ItemData): string {
  const [words, names] = 'ability' in x ? [x.ability?.text, Object.keys(x.ability?.vars ?? {})] : 'levels' in x ? [x.text, Object.keys(x.levels[0]?.vars ?? {})] : [x.text, Object.keys(x.vars)];
  const t = `${(words ?? '').replace(/\d+(\.\d+)?/g, '#').replace(/\s+/g, ' ').trim()}|${names.sort().join()}`;
  // Two FNV-1a sums: a check for changes, not for secrecy.
  return [0x811c9dc5, 0x9747b28c].map((seed) => { let h = seed; for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 0x01000193) >>> 0; return h.toString(16).padStart(8, '0'); }).join('');
}
export const mechanicIdOf = (x: UnitData | TraitData | ItemData): string => ('ability' in x ? `unit:${x.id}` : 'levels' in x ? `trait:${x.id}` : `item:${keyOf(x)}`);
export function mechanicOk(set: TftSet, x: UnitData | TraitData | ItemData): boolean {
  const id = mechanicIdOf(x), now = fingerprintOf(x);
  return !set.review?.disabled.includes(id) && (REVIEWED[id] === now || set.review?.approved[id] === now);
}
/** Every mechanic of this set that the fight simulator has a rule for. */
export const simulatedMechanics = (set: TftSet): (UnitData | TraitData | ItemData)[] => [
  ...set.data.units.filter((u) => u.id in UNITS), ...set.data.traits.filter((t) => t.id in TRAITS),
  ...set.data.items.filter((i) => { const e = effectOf(i); return e && e.trust !== 'unsupported'; }),
];

export interface Report {
  /** The fight is not calculated while there is one of these. */
  blocking: Text[];
  /** Calculated without them: the result says so. */
  missing: Text[];
  assumed: Text[];
}
const changed = (name: string): Text => text(`${name}: the description changed on this patch. It is switched off until it is reviewed.`, `${name}: opis je promijenjen na ovom patchu. Isključeno je dok se ne pregleda.`);
export function coverageOf(set: TftSet, boards: [Board, Board]): Report {
  const out: Report = { blocking: [], missing: [], assumed: [] };
  const add = (l: Text[], t: Text) => { if (!l.some((x) => x.en === t.en)) l.push(t); };
  if (boards[0].set !== set.set || boards[1].set !== set.set) add(out.blocking, text('Both boards must be from the same set as the rules.', 'Obje table moraju biti iz istog seta kao i pravila.'));
  if (boards[0].rows !== boards[1].rows || boards[0].cols !== boards[1].cols || boards[0].rows % 2) add(out.blocking, text('Both boards need the same size and an even number of rows.', 'Obje table moraju biti iste veličine i sa parnim brojem redova.'));
  for (const b of boards) {
    if (!b.units.length) add(out.blocking, text('Put at least one champion on both boards.', 'Stavi bar jednog šampiona na obje table.'));
    for (const u of b.units) {
      const d = set.unit(u.unitId);
      if (!d?.stats) { add(out.blocking, text(`${d?.name ?? u.unitId}: no public stats in this set.`, `${d?.name ?? u.unitId}: nema javnih brojeva u ovom setu.`)); continue; }
      const c = UNITS[u.unitId];
      if (c && !mechanicOk(set, d)) add(out.blocking, changed(d.name));
      else if (!c) add(out.blocking, text(`${d.name}: the ability is not simulated.`, `${d.name}: sposobnost se ne simulira.`));
      else if (c.trust === 'assumed') add(out.assumed, text(`${d.name}: ${c.note.en}`, `${d.name}: ${c.note.sr}`));
      if (!roleClass(d.role)) add(out.blocking, text(`${d.name}: role not known.`, `${d.name}: uloga nije poznata.`));
      for (const id of u.items) {
        const i = set.item(id), e = i && effectOf(i);
        if (!i || !e || e.trust === 'unsupported') add(out.blocking, text(`${i?.name ?? id}: the item is not simulated.`, `${i?.name ?? id}: item se ne simulira.`));
        else if (!mechanicOk(set, i)) add(out.blocking, changed(i.name));
        else if (e.trust === 'assumed') add(out.assumed, text(`${i.name}: ${e.note!.en}`, `${i.name}: ${e.note!.sr}`));
      }
    }
    for (const t of activeTraits(set, b.units).filter((x) => x.level > 0)) {
      const trait = set.trait(t.id)!, name = trait.name, c = TRAITS[t.id];
      if (c && !mechanicOk(set, trait)) add(out.blocking, changed(name));
      else if (!c) add(out.missing, text(`${name} (${t.min}): the trait is not simulated.`, `${name} (${t.min}): trait se ne simulira.`));
      else if (c.trust === 'assumed') add(out.assumed, text(`${name}: ${c.note.en}`, `${name}: ${c.note.sr}`));
    }
  }
  return out;
}

export const RULE_ASSUMPTIONS: Text[] = [
  text('An attack and an ability without a known cast time land at once: wind-up and missile flight are left out.', 'Napad i sposobnost bez poznatog cast time-a pogađaju odmah: zamah i let projektila nijesu uračunati.'),
  text('Both teams start at the same moment. In the game the start is a little uneven.', 'Oba tima kreću u istom trenutku. U igri početak nije sasvim ujednačen.'),
  text('Damage from Attack Damage grows only with bonus Attack Damage; the star level is already in the ability numbers.', 'Šteta iz Attack Damage raste samo sa bonus Attack Damage; nivo zvjezdica je već u brojevima sposobnosti.'),
  text('Mana Regen, burns and healing over time run in steps of a quarter of a second.', 'Mana Regen, burn i postepeno liječenje idu u koracima od četvrt sekunde.'),
  text('Augments, set mechanics, champions from earlier rounds and the extra Attack Speed of Fighters by stage are left out.', 'Augmenti, mehanike seta, efekti iz ranijih rundi i dodatni Attack Speed Fightera po stage-u nijesu uračunati.'),
];
