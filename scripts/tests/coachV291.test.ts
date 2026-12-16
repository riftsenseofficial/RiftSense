/**
 * v2.9.1 tests: item math (penetration / resist estimate), numbers in the coach's picks, and when
 * the voice coach may talk. Run: npm run test:coach. Item / champion stats below are test values.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coach, type Catalog, type CoachItem, type EnemyIn, type EnemyProfile, type MeIn } from '../../src/engine/coach/itemCoach.ts';
import { defenseGain, penGain, penetrationOf, resistsOf, statAtLevel } from '../../src/engine/coach/itemMath.ts';
import { calcPhrase, inFight, skillCallDue, talkAllowed, TALK_GAP_S } from '../../src/engine/coach/talk.ts';
import { macroCall, newMacroState, type MacroSnapshot } from '../../src/engine/coach/macro.ts';

// ------------------------------------------------------------------ math

test('penetration is read from the Data Dragon stat block, nothing found = 0', () => {
  const ldr = '<mainText><stats><attention>35</attention> Attack Damage<br><attention>25%</attention> Critical Strike Chance<br><attention>35%</attention> Armor Penetration</stats></mainText>';
  assert.deepEqual(penetrationOf(ldr), { armorPenPct: 0.35, magicPenPct: 0, lethality: 0, magicPenFlat: 0 });
  const vs = '<stats><attention>95</attention> Ability Power<br><attention>40%</attention> Magic Penetration</stats>';
  assert.equal(penetrationOf(vs).magicPenPct, 0.4);
  assert.equal(penetrationOf(vs).magicPenFlat, 0, '"40% Magic Penetration" is not flat pen');
  assert.equal(penetrationOf('<stats><attention>18</attention> Lethality</stats>').lethality, 18);
  assert.deepEqual(penetrationOf('<stats><attention>60</attention> Attack Damage</stats>'), { armorPenPct: 0, magicPenPct: 0, lethality: 0, magicPenFlat: 0 });
});

test('resist estimate: Riot level curve + item armor', () => {
  assert.equal(statAtLevel(30, 4, 1), 30);
  assert.equal(Math.round(statAtLevel(30, 4, 18)), Math.round(30 + 4 * 17 * (0.7025 + 0.0175 * 17)));
  const r = resistsOf({ armor: 30, armorPerLevel: 4, mr: 32, mrPerLevel: 2 }, 1, [{ armor: 60 }, { mr: 40 }]);
  assert.deepEqual(r, { armor: 90, mr: 72 });
  assert.equal(resistsOf(null, 10, []), null, 'unknown champion: no number');
});

test('damage formula: 35% pen vs 200 armor = +30% damage; 0 armor = no gain', () => {
  assert.equal(Math.round(penGain(200, 0.35) * 100), 30);
  assert.equal(penGain(0, 0.35), 0);
  assert.equal(Math.round(defenseGain(100, 50) * 100), 20);
  assert.equal(defenseGain(100, 0), 0);
});

// ------------------------------------------------------------------ coach with numbers

const ITEMS: CoachItem[] = [
  { id: 1036, name: 'Long Sword', gold: 350, from: [], tags: [] },
  { id: 1031, name: 'Chain Vest', gold: 800, from: [], tags: ['Armor'], armor: 40 },
  { id: 3036, name: "Lord Dominik's Regards", gold: 3100, from: [1036], tags: ['ArmorPenetration'], armorPenPct: 0.35 },
  { id: 6694, name: "Serylda's Grudge", gold: 3000, from: [1036], tags: ['ArmorPenetration'], armorPenPct: 0.3 },
  { id: 3071, name: 'Black Cleaver', gold: 3000, from: [1036], tags: ['ArmorPenetration'] },
  { id: 3075, name: 'Thornmail', gold: 2450, from: [1031], tags: ['Armor'], armor: 75 },
  { id: 6672, name: 'Kraken Slayer', gold: 3100, from: [1036], tags: [] },
  { id: 3031, name: 'Infinity Edge', gold: 3450, from: [1036], tags: [] },
  { id: 6333, name: "Death's Dance", gold: 3300, from: [1031], tags: ['Armor'], armor: 50 },
  { id: 3026, name: 'Guardian Angel', gold: 3200, from: [1031], tags: ['Armor'], armor: 40 },
];
const byId = new Map(ITEMS.map((i) => [i.id, i]));
const byName = new Map(ITEMS.map((i) => [i.name.toLowerCase(), i.id]));
const catalog: Catalog = { item: (id) => byId.get(id), idByName: (n) => byName.get(n.toLowerCase()) ?? null };
const P = (o: Partial<EnemyProfile> = {}): EnemyProfile => ({ ap: 0.1, heal: false, tank: false, burst: false, shielder: false, cc: false, ...o });
const TANK_BASE = { armor: 40, armorPerLevel: 5, mr: 32, mrPerLevel: 2 };
const E = (champion: string, profile: EnemyProfile, items: number[], level = 11): EnemyIn => ({
  champion, profile, items: items.map((id) => ({ id, count: 1 })), kills: 2, deaths: 1, assists: 2, level, base: TANK_BASE,
});
const BURST_ADC: MeIn = { cls: 'ad', marksman: true, bruiser: false, style: 'burst', gold: 3200, items: [], level: 11, base: { armor: 25, armorPerLevel: 4, mr: 30, mrPerLevel: 1 } };

test('armor stacker: the pen item says how much more damage it gives vs the biggest armor stacker', () => {
  const enemies = [
    E('Malphite', P({ tank: true }), [3075, 3075, 1031]),
    E('Ornn', P({ tank: true }), [3075, 1031]),
    E('Ahri', P({ ap: 0.9 }), []),
    E('Jinx', P(), []),
    E('Lulu', P({ ap: 0.9 }), []),
  ];
  const r = coach({ me: BURST_ADC, enemies, plan: { core: [6672, 3031], edges: {} }, survival: null, catalog });
  const pen = r.picks.find((p) => p.name === "Lord Dominik's Regards");
  const ser = r.picks.find((p) => p.name === "Serylda's Grudge");
  assert.ok(pen && ser, 'armor pen picks');
  assert.equal(pen.kind, 'armorPen');
  assert.equal(pen.calc?.type === 'pen' && pen.calc.target, 'Malphite');
  assert.ok((pen.calc?.gain ?? 0) > 0.3, `gain ${pen.calc?.gain}`);
  assert.ok((ser.calc?.gain ?? 1) < (pen.calc?.gain ?? 0), '30 % pen gives less than 35 %');
  assert.match(pen.reason, /\+\d+% physical damage vs Malphite \(~\d+ armor\)/);
  assert.match(pen.math, /physical damage vs Malphite/);
  // The curated order is the base (Serylda's first for a burst marksman); the numbers move an item
  // by at most 25 %, so LDR closes most of the gap but a 5 pp pen difference does not flip it.
  assert.ok(ser.score - pen.score < 0.5, `gap ${ser.score - pen.score}`);
});

test('items without numbers keep their curated place, and no number is ever invented', () => {
  const enemies = [E('Malphite', P({ tank: true }), [3075, 3075]), E('Ahri', P({ ap: 0.9 }), [])];
  const r = coach({ me: { ...BURST_ADC, base: null }, enemies, plan: { core: [], edges: {} }, survival: null, catalog });
  const bc = r.picks.find((p) => p.name === 'Black Cleaver');
  assert.ok(bc);
  assert.equal(bc.calc, null, 'Black Cleaver has no penetration number in the stat block');
  const noBase = coach({ me: BURST_ADC, enemies: enemies.map((e) => ({ ...e, base: null })), plan: { core: [], edges: {} }, survival: null, catalog });
  assert.ok(noBase.picks.every((p) => p.calc === null || p.calc.type === 'def'), 'unknown enemy stats: no pen number');
});

test('spoken number: Serbian and English, tiny gains are not spoken', () => {
  assert.equal(calcPhrase('sr', { type: 'pen', dmg: 'physical', target: 'Malphite', resist: 210, gain: 0.31 }), ' Malphite ima oko 210 oklopa, to je 31% više štete na njega.');
  assert.equal(calcPhrase('en', { type: 'def', dmg: 'magic', resist: 60, added: 50, gain: 0.24 }), ' You take 24% less magic damage.');
  assert.equal(calcPhrase('sr', { type: 'def', dmg: 'physical', resist: 300, added: 10, gain: 0.02 }), '');
  assert.equal(calcPhrase('sr', null), '');
});

// ------------------------------------------------------------------ when to talk

test('skill points: R after 10 s, others only when forgotten for 30 s, never in a fight', () => {
  assert.equal(skillCallDue(6, 400, 392, 'R'), false);
  assert.equal(skillCallDue(6, 400, 390, 'R'), true);
  assert.equal(skillCallDue(4, 400, 380, 'Q'), false, '20 s is not forgotten');
  assert.equal(skillCallDue(4, 400, 370, 'Q'), true);
  assert.equal(skillCallDue(4, 400, 300, 'Q', true), false, 'losing HP = fighting');
  assert.equal(skillCallDue(1, 60, 20, 'Q'), false);
  assert.equal(skillCallDue(1, 80, 20, 'Q'), true);
});

test('talk budget: at least TALK_GAP_S between two lines', () => {
  assert.equal(talkAllowed(-Infinity, 30), true);
  assert.equal(talkAllowed(100, 100 + TALK_GAP_S - 1), false);
  assert.equal(talkAllowed(100, 100 + TALK_GAP_S), true);
});

test('in a fight = 8 %+ of max HP lost in the last 4 s', () => {
  assert.equal(inFight([{ t: 10, hp: 1000 }, { t: 12, hp: 900 }], 1000, 12), true);
  assert.equal(inFight([{ t: 10, hp: 1000 }, { t: 12, hp: 950 }], 1000, 12), false);
  assert.equal(inFight([{ t: 2, hp: 1000 }, { t: 12, hp: 500 }], 1000, 12), false, 'old drop does not count');
  assert.equal(inFight([], undefined, 12), false);
});

// ------------------------------------------------------------------ map calls

const snap = (o: Partial<MacroSnapshot> = {}): MacroSnapshot => ({
  t: 900, meAlive: true, meHpPct: 0.9, myPosition: 'TOP', gold: 500,
  enemies: ['Garen', 'Lee Sin', 'Ahri', 'Jinx', 'Lux'].map((champion, i) => ({ champion, position: ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'][i], dead: i >= 3, respawn: i >= 3 ? 30 : 0 })),
  allies: [0, 1, 2, 3].map(() => ({ dead: false, respawn: 0 })),
  objectives: [], nextItem: null, ...o,
});

test('numbers call needs the HP to act on it, and 20 s on their timers to push towers', () => {
  assert.equal(macroCall(newMacroState(), snap({ meHpPct: 0.3 })), null, 'low HP: no "push together"');
  assert.equal(macroCall(newMacroState(), snap())?.rule, 'numbers');
  const short = snap();
  short.enemies = short.enemies.map((e) => (e.dead ? { ...e, respawn: 16 } : e));
  assert.equal(macroCall(newMacroState(), short), null, '16 s is not enough to push towers');
  assert.equal(macroCall(newMacroState(), { ...short, objectives: [{ kind: 'Baron', status: 'up', spawnAt: 1200 }] })?.rule, 'numbers', 'but enough for an objective that is up');
});
