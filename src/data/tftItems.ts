/**
 * TFT item components and the 36 standard completed items (component + component).
 * Recipes have been stable for many sets, but Riot renames / reworks items now and then:
 * if something drifts, edit the table below, nothing else depends on the names.
 */
export type Component = 'BF' | 'BOW' | 'VEST' | 'CLOAK' | 'ROD' | 'TEAR' | 'BELT' | 'GLOVES';

export const COMPONENTS: { id: Component; name: string; short: string; stat: string; color: string }[] = [
  { id: 'BF', name: 'B.F. Sword', short: 'BF', stat: 'Attack Damage', color: '#F97316' },
  { id: 'BOW', name: 'Recurve Bow', short: 'RB', stat: 'Attack Speed', color: '#EAB308' },
  { id: 'VEST', name: 'Chain Vest', short: 'CV', stat: 'Armor', color: '#94A3B8' },
  { id: 'CLOAK', name: 'Negatron Cloak', short: 'NC', stat: 'Magic Resist', color: '#A78BFA' },
  { id: 'ROD', name: 'Needlessly Large Rod', short: 'NR', stat: 'Ability Power', color: '#C084FC' },
  { id: 'TEAR', name: 'Tear of the Goddess', short: 'TG', stat: 'Mana', color: '#38BDF8' },
  { id: 'BELT', name: "Giant's Belt", short: 'GB', stat: 'Health', color: '#EF4444' },
  { id: 'GLOVES', name: 'Sparring Gloves', short: 'SG', stat: 'Crit / Dodge', color: '#10B981' },
];

export interface TftItem {
  id: string;
  name: string;
  components: [Component, Component];
}

const I = (id: string, name: string, a: Component, b: Component): TftItem => ({ id, name, components: [a, b] });

export const ITEMS: TftItem[] = [
  I('deathblade', 'Deathblade', 'BF', 'BF'),
  I('giant-slayer', 'Giant Slayer', 'BF', 'BOW'),
  I('guardian-angel', 'Guardian Angel', 'BF', 'VEST'),
  I('bloodthirster', 'Bloodthirster', 'BF', 'CLOAK'),
  I('hextech-gunblade', 'Hextech Gunblade', 'BF', 'ROD'),
  I('spear-of-shojin', 'Spear of Shojin', 'BF', 'TEAR'),
  I('sterraks-gage', "Sterak's Gage", 'BF', 'BELT'),
  I('infinity-edge', 'Infinity Edge', 'BF', 'GLOVES'),
  I('rapid-firecannon', 'Rapid Firecannon', 'BOW', 'BOW'),
  I('titans-resolve', "Titan's Resolve", 'BOW', 'VEST'),
  I('runaans-hurricane', "Runaan's Hurricane", 'BOW', 'CLOAK'),
  I('guinsoos-rageblade', "Guinsoo's Rageblade", 'BOW', 'ROD'),
  I('statikk-shiv', 'Statikk Shiv', 'BOW', 'TEAR'),
  I('red-buff', 'Red Buff', 'BOW', 'BELT'),
  I('last-whisper', 'Last Whisper', 'BOW', 'GLOVES'),
  I('bramble-vest', 'Bramble Vest', 'VEST', 'VEST'),
  I('gargoyle-stoneplate', 'Gargoyle Stoneplate', 'VEST', 'CLOAK'),
  I('crownguard', 'Crownguard', 'VEST', 'ROD'),
  I('frozen-heart', 'Frozen Heart', 'VEST', 'TEAR'),
  I('sunfire-cape', 'Sunfire Cape', 'VEST', 'BELT'),
  I('edge-of-night', 'Edge of Night', 'VEST', 'GLOVES'),
  I('dragons-claw', "Dragon's Claw", 'CLOAK', 'CLOAK'),
  I('ionic-spark', 'Ionic Spark', 'CLOAK', 'ROD'),
  I('adaptive-helm', 'Adaptive Helm', 'CLOAK', 'TEAR'),
  I('evenshroud', 'Evenshroud', 'CLOAK', 'BELT'),
  I('quicksilver', 'Quicksilver', 'CLOAK', 'GLOVES'),
  I('rabadons-deathcap', "Rabadon's Deathcap", 'ROD', 'ROD'),
  I('archangels-staff', "Archangel's Staff", 'ROD', 'TEAR'),
  I('morellonomicon', 'Morellonomicon', 'ROD', 'BELT'),
  I('jeweled-gauntlet', 'Jeweled Gauntlet', 'ROD', 'GLOVES'),
  I('blue-buff', 'Blue Buff', 'TEAR', 'TEAR'),
  I('redemption', 'Redemption', 'TEAR', 'BELT'),
  I('hand-of-justice', 'Hand of Justice', 'TEAR', 'GLOVES'),
  I('warmogs-armor', "Warmog's Armor", 'BELT', 'BELT'),
  I('protectors-vow', "Protector's Vow", 'BELT', 'GLOVES'),
  I('thiefs-gloves', "Thief's Gloves", 'GLOVES', 'GLOVES'),
];

export const ITEM_BY_ID: Record<string, TftItem> = Object.fromEntries(ITEMS.map((i) => [i.id, i]));

/** Which completed item two components make (order does not matter). */
export function craft(a: Component, b: Component): TftItem | undefined {
  return ITEMS.find((i) => (i.components[0] === a && i.components[1] === b) || (i.components[0] === b && i.components[1] === a));
}
