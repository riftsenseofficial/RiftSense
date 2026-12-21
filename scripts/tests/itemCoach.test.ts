/**
 * v2.9.0 Live Item Coach tests. Run: npm run test:coach (node --test, no extra packages).
 * The catalog below is a test fixture: real item names, made-up ids / prices.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { coach, remainingCost, type Catalog, type CoachInput, type EnemyIn, type EnemyProfile, type MeIn } from '../../src/engine/coach/itemCoach.ts';
import { newSurvivalTracker, observeHp, survivalOf, burstLoss } from '../../src/engine/coach/survival.ts';
import { goldLine, macroCall, macroLines, newMacroState, type MacroSnapshot } from '../../src/engine/coach/macro.ts';
import { applyExtensions, MAX_EXTENSION_PP } from '../../src/engine/coach/extensions.ts';
import { buildGamePlan, planPhrase } from '../../src/engine/coach/gamePlan.ts';
import { correctedEdges } from '../../src/engine/itemScore.ts';

// ------------------------------------------------------------------ fixture

const ITEMS: [number, string, number, string[], number[]][] = [
  [1001, 'Boots', 300, ['Boots'], []],
  [1036, 'Long Sword', 350, [], []],
  [1037, 'Pickaxe', 875, [], []],
  [1052, 'Amplifying Tome', 400, [], []],
  [1057, 'Negatron Cloak', 900, ['SpellBlock'], []],
  [1029, 'Cloth Armor', 300, ['Armor'], []],
  [1031, 'Chain Vest', 800, ['Armor'], [1029]],
  [3123, "Executioner's Calling", 800, [], [1036]],
  [3033, 'Mortal Reminder', 3000, ['ArmorPenetration', 'CriticalStrike'], [3123, 1037]],
  [3916, 'Oblivion Orb', 800, [], [1052]],
  [3165, 'Morellonomicon', 2950, [], [3916, 1052]],
  [3031, 'Infinity Edge', 3450, ['CriticalStrike'], [1037]],
  [6672, 'Kraken Slayer', 3100, ['AttackSpeed'], [1036]],
  [3036, "Lord Dominik's Regards", 3100, ['ArmorPenetration', 'CriticalStrike'], [1036]],
  [3071, 'Black Cleaver', 3000, ['ArmorPenetration'], [1036]],
  [3157, "Zhonya's Hourglass", 3250, ['Armor'], [1031, 1052]],
  [3102, "Banshee's Veil", 3000, ['SpellBlock'], [1057, 1052]],
  [3156, 'Maw of Malmortius', 3100, ['SpellBlock'], [1057, 1036]],
  [3026, 'Guardian Angel', 3200, ['Armor'], [1031]],
  [6333, "Death's Dance", 3300, ['Armor'], [1031]],
  [3111, "Mercury's Treads", 1250, ['Boots', 'SpellBlock'], [1001]],
  [3047, 'Plated Steelcaps', 1200, ['Boots', 'Armor'], [1001]],
  [3135, 'Void Staff', 3000, ['MagicPenetration'], [1052]],
  [4645, 'Shadowflame', 3200, [], [1052]],
  [3089, "Rabadon's Deathcap", 3600, [], [1052]],
  [3072, 'Bloodthirster', 3400, ['LifeSteal'], [1036]],
  [3065, 'Spirit Visage', 2900, ['SpellBlock'], [1057]],
  [3075, 'Thornmail', 2450, ['Armor'], [1031]],
  [3143, "Randuin's Omen", 2700, ['Armor'], [1031]],
  [3041, "Mejai's Soulstealer", 1500, [], []],
];

const byId = new Map(ITEMS.map(([id, name, gold, tags, from]) => [id, { id, name, gold, tags, from }]));
const byName = new Map(ITEMS.map(([id, name]) => [name.toLowerCase(), id]));
const catalog: Catalog = { item: (id) => byId.get(id), idByName: (n) => byName.get(n.toLowerCase()) ?? null };

const P = (o: Partial<EnemyProfile> = {}): EnemyProfile => ({ ap: 0.2, heal: false, tank: false, burst: false, shielder: false, cc: false, ...o });
const E = (champion: string, profile: EnemyProfile, items: number[] = [], kda: [number, number, number] = [1, 1, 1]): EnemyIn => ({
  champion,
  profile,
  items: items.map((id) => ({ id, count: 1 })),
  kills: kda[0],
  deaths: kda[1],
  assists: kda[2],
});
const ADC: MeIn = { cls: 'ad', marksman: true, bruiser: false, style: 'sustained', gold: 0, items: [] };
const MAGE: MeIn = { cls: 'ap', marksman: false, bruiser: false, style: 'burst', gold: 0, items: [] };

const balanced = (): EnemyIn[] => [
  E('Garen', P({ ap: 0.1 }), [1036]),
  E('Ahri', P({ ap: 0.9 }), [1052]),
  E('Jinx', P({ ap: 0.1 }), [1036]),
  E('Lux', P({ ap: 0.9 }), [1052]),
  E('Vi', P({ ap: 0.1 }), [1036]),
];

const run = (over: Partial<CoachInput>) =>
  coach({ me: ADC, enemies: balanced(), plan: { core: [6672, 3031, 3036], edges: {} }, survival: null, catalog, ...over });

// ------------------------------------------------------------------ plan is the default

test('no real threat: the next item of the plan, in plan order', () => {
  const r = run({});
  assert.equal(r.picks[0].itemId, 6672);
  assert.equal(r.picks[0].kind, 'core');
  assert.equal(r.picks[0].priority, 10);
  assert.match(r.picks[0].reason, /plan/);
  assert.deepEqual(r.picks.filter((p) => p.kind === 'core').map((p) => p.itemId), [6672, 3031, 3036]);
});

test('owned plan items are skipped, the plan goes on', () => {
  const r = run({ me: { ...ADC, items: [6672] } });
  assert.equal(r.picks[0].itemId, 3031);
  assert.ok(!r.picks.some((p) => p.itemId === 6672));
});

// ------------------------------------------------------------------ enemy healers

test('enemy healers (fed Aatrox with lifesteal + Soraka): Mortal Reminder for a marksman, with the reason', () => {
  const enemies = [
    E('Aatrox', P({ ap: 0, heal: true }), [3072, 3072, 3071], [9, 1, 2]),
    E('Soraka', P({ ap: 0.9, heal: true }), [1052], [0, 2, 8]),
    E('Garen', P({ ap: 0.1 }), [1036]),
    E('Lux', P({ ap: 0.9 }), [1052]),
    E('Vi', P({ ap: 0.1 }), [1036]),
  ];
  const r = run({ enemies });
  const top = r.picks[0];
  assert.equal(top.name, 'Mortal Reminder');
  assert.equal(top.kind, 'antiHeal');
  assert.ok(top.priority >= 70, `priority ${top.priority}`);
  assert.deepEqual(top.who, ['Aatrox', 'Soraka']);
  assert.match(top.reason, /Grievous Wounds/);
  assert.match(top.reason, /Aatrox: healing kit \+ 2 healing items/);
  assert.match(top.math, /anti-heal need \d+%/);
  assert.ok(top.alts.some((a) => a.name === "Executioner's Calling"));
});

test('anti-heal does not stack: owning Mortal Reminder removes the need', () => {
  const enemies = [E('Aatrox', P({ ap: 0, heal: true }), [3072, 3072], [9, 1, 2]), E('Soraka', P({ ap: 0.9, heal: true })), E('Garen', P()), E('Lux', P({ ap: 0.9 })), E('Vi', P())];
  const r = run({ enemies, me: { ...ADC, items: [3033] } });
  assert.equal(r.needs.antiHeal.w, 0);
  assert.ok(!r.picks.some((p) => p.kind === 'antiHeal'));
});

test('one healer with no items is not enough to leave the plan', () => {
  const enemies = [E('Soraka', P({ ap: 0.9, heal: true })), E('Garen', P()), E('Ahri', P({ ap: 0.9 })), E('Jinx', P()), E('Vi', P())];
  const r = run({ enemies });
  assert.equal(r.picks[0].itemId, 6672);
});

// ------------------------------------------------------------------ AP team

test('AP team for a mage: magic resist (Banshee\'s Veil) before the plan', () => {
  const enemies = [
    E('Syndra', P({ ap: 1, burst: true }), [3089], [6, 1, 2]),
    E('Brand', P({ ap: 1 }), [3165], [3, 2, 4]),
    E('Lillia', P({ ap: 0.9 }), [1052]),
    E('Ahri', P({ ap: 0.9, burst: true }), [1052]),
    E('Jinx', P({ ap: 0.1 }), [1036]),
  ];
  const r = run({ me: { ...MAGE, items: [3111] }, enemies, plan: { core: [3089, 3135], edges: {} } });
  assert.ok(r.needs.mr.w > 0.7, `mr need ${r.needs.mr.w}`);
  const top = r.picks[0];
  assert.equal(top.name, "Banshee's Veil");
  assert.equal(top.kind, 'vsAp');
  assert.match(top.reason, /magic damage/);
  assert.equal(top.who[0], 'Syndra');
});

test('AP team for an AD bruiser: Maw of Malmortius; already 2 MR items lowers the need', () => {
  const enemies = [E('Syndra', P({ ap: 1 }), [3089], [6, 1, 2]), E('Brand', P({ ap: 1 }), [3165]), E('Lillia', P({ ap: 0.9 })), E('Ahri', P({ ap: 0.9 })), E('Jinx', P({ ap: 0.1 }))];
  const bruiser: MeIn = { ...ADC, marksman: false, bruiser: true };
  const r = run({ me: bruiser, enemies, plan: { core: [3071], edges: {} } });
  assert.equal(r.picks[0].name, 'Maw of Malmortius');
  const r2 = run({ me: { ...bruiser, items: [3065, 3156] }, enemies, plan: { core: [3071], edges: {} } });
  assert.ok(r2.needs.mr.w < r.needs.mr.w * 0.5);
});

// ------------------------------------------------------------------ low HP / deaths

function hitBy(champion: string, ap: number, burst: boolean, deaths: number[]) {
  const tr = newSurvivalTracker();
  // 1,500 max HP, dropping from full to 15 % in 4 s at 290 s
  for (let t = 280; t <= 290; t++) observeHp(tr, t, 1500, 1500, false);
  [1200, 800, 450, 225].forEach((hp, i) => observeHp(tr, 291 + i, hp, 1500, false));
  return survivalOf(tr, 295, deaths.map((time) => ({ time, by: [{ champion, ap, burst }] })), 0.5);
}

test('low HP vs a fed AD assassin: the mage is told Zhonya\'s first, before the plan item', () => {
  const s = hitBy('Zed', 0, true, [200, 260]);
  assert.equal(s.deaths, 2);
  assert.ok(s.pressure >= 0.75);
  assert.equal(s.killers[0], 'Zed');
  const enemies = [E('Zed', P({ ap: 0, burst: true }), [6333, 3071], [8, 1, 1]), E('Lux', P({ ap: 0.9 })), E('Garen', P()), E('Jinx', P()), E('Vi', P())];
  const r = run({ me: { ...MAGE, gold: 900 }, enemies, plan: { core: [3089, 3135], edges: {} }, survival: s });
  const top = r.picks[0];
  assert.equal(top.name, "Zhonya's Hourglass");
  assert.equal(top.kind, 'survive');
  assert.ok(top.priority >= 70);
  assert.match(top.reason, /You died 2x in the last 5 min to Zed, mostly physical damage burst/);
  assert.match(top.reason, /Buy it before Rabadon's Deathcap/);
  assert.match(top.reason, /Now: Chain Vest \(800g\)/);
});

test('low HP vs magic damage: the defensive item is magic resist, not armor', () => {
  const s = hitBy('Syndra', 1, true, [250]);
  const r = run({ enemies: balanced(), survival: s });
  assert.equal(r.picks[0].kind, 'survive');
  assert.equal(r.picks[0].name, 'Maw of Malmortius');
});

test('normal trading (25 % HP in 10 s, no deaths) does not trigger survival', () => {
  const tr = newSurvivalTracker();
  [1500, 1400, 1300, 1150].forEach((hp, i) => observeHp(tr, 300 + i, hp, 1500, false));
  const s = survivalOf(tr, 303, [], 0.5);
  assert.equal(s.pressure, 0);
});

test('respawn at full HP is not read as damage; a clock going back starts a new game', () => {
  const tr = newSurvivalTracker();
  observeHp(tr, 100, 200, 1500, false);
  observeHp(tr, 101, 0, 1500, true);
  observeHp(tr, 130, 1500, 1500, false);
  observeHp(tr, 131, 1500, 1500, false);
  assert.equal(burstLoss(tr.samples), 0);
  observeHp(tr, 5, 1000, 1500, false);
  assert.equal(tr.samples.length, 1);
});

// ------------------------------------------------------------------ gold

test('gold: the whole item when affordable, else the best component you can buy now', () => {
  const enemies = [E('Aatrox', P({ ap: 0, heal: true }), [3072, 3072], [9, 1, 2]), E('Soraka', P({ ap: 0.9, heal: true })), E('Garen', P()), E('Lux', P({ ap: 0.9 })), E('Vi', P())];
  const poor = run({ enemies, me: { ...ADC, gold: 850 } }).picks[0];
  assert.equal(poor.cost, 3000);
  assert.deepEqual(poor.buyNow, { itemId: 3123, name: "Executioner's Calling", gold: 800 });
  const rich = run({ enemies, me: { ...ADC, gold: 3100 } }).picks[0];
  assert.equal(rich.buyNow, null);
  assert.equal(remainingCost(catalog, 3033, new Map([[3123, 1]])), 2200, 'owned component credited');
  assert.equal(remainingCost(catalog, 3033, new Map([[1036, 1]])), 2650, 'component of a component credited');
});

// ------------------------------------------------------------------ win-rate bias correction

test('bias correction removes the shared "finished an item" lift and zeroes snowball items', () => {
  const raw = { 3031: { delta: 0.03, games: 9000 }, 6672: { delta: 0.02, games: 9000 }, 3041: { delta: 0.12, games: 500 }, 1036: { delta: 0.01, games: 100 } };
  const { edges, lift } = correctedEdges(raw, (id) => (catalog.item(id)?.gold ?? 0) >= 2000);
  assert.equal(lift, 0.025);
  assert.equal(edges[3031].corrected, 0.005);
  assert.equal(edges[6672].corrected, -0.005);
  assert.equal(edges[3041].corrected, 0);
  assert.equal(edges[1036].corrected, 0.01, 'components are not legendary: unchanged');
});

test('a real need beats an inflated plan item; a weak need does not', () => {
  const edges = correctedEdges({ 6672: { delta: 0.04, games: 9000 }, 3031: { delta: 0.01, games: 9000 } }, () => true).edges;
  const healers = [E('Aatrox', P({ ap: 0, heal: true }), [3072, 3072], [9, 1, 2]), E('Soraka', P({ ap: 0.9, heal: true })), E('Garen', P()), E('Lux', P({ ap: 0.9 })), E('Vi', P())];
  assert.equal(run({ enemies: healers, plan: { core: [6672, 3031], edges } }).picks[0].name, 'Mortal Reminder');
  assert.equal(run({ plan: { core: [6672, 3031], edges } }).picks[0].name, 'Kraken Slayer');
});

// ------------------------------------------------------------------ honesty

test('deterministic: the same game gives the same answer', () => {
  const s = hitBy('Zed', 0, true, [200]);
  const data = { me: MAGE, enemies: balanced(), plan: { core: [3089], edges: {} }, survival: s };
  assert.deepEqual(coach({ ...data, catalog }), coach({ ...structuredClone(data), catalog }));
});

test('no randomness anywhere in the coach', () => {
  for (const f of readdirSync('src/engine/coach')) assert.doesNotMatch(readFileSync(`src/engine/coach/${f}`, 'utf8'), /Math\.random|crypto\.getRandom/, f);
});

test('only plan items or answers to a real need are ever suggested', () => {
  const enemies = [E('Aatrox', P({ ap: 0, heal: true }), [3072, 3072], [9, 1, 2]), E('Syndra', P({ ap: 1, burst: true }), [3089], [5, 0, 1]), E('Malphite', P({ ap: 0.6, tank: true, cc: true }), [3075, 3143]), E('Jinx', P(), [3031]), E('Lulu', P({ ap: 0.8, shielder: true }))];
  const r = run({ enemies, survival: hitBy('Syndra', 1, true, [250]) });
  for (const p of r.picks) assert.ok(p.kind !== 'core' || [6672, 3031, 3036].includes(p.itemId), p.name);
  for (const p of r.picks) assert.ok(p.math.length > 0 && p.reason.length > 0, p.name);
});

test('items missing from the patch (removed / renamed) are skipped, never invented', () => {
  const r = run({ plan: { core: [999999, 6672], edges: {} } });
  assert.ok(!r.picks.some((p) => p.itemId === 999999));
});

// ------------------------------------------------------------------ plan before the match

test('game plan: core kept, bias-corrected edges, contingency for the healers of this draft', () => {
  const plan = buildGamePlan({
    key: 'x',
    core: [6672, 3031, 3036],
    edges: { 6672: { delta: 0.03, games: 5000 }, 3031: { delta: 0.01, games: 5000 } },
    me: { cls: 'ad', marksman: true, bruiser: false, style: 'sustained' },
    enemies: [{ champion: 'Soraka', profile: P({ ap: 0.9, heal: true }) }, { champion: 'Aatrox', profile: P({ heal: true }) }, { champion: 'Garen', profile: P() }, { champion: 'Lux', profile: P({ ap: 0.9 }) }, { champion: 'Vi', profile: P() }],
    catalog,
  });
  assert.deepEqual(plan.core, [6672, 3031, 3036]);
  assert.equal(plan.lift, 0.02);
  assert.equal(plan.contingencies[0].need, 'antiHeal');
  assert.equal(plan.contingencies[0].name, 'Mortal Reminder');
  assert.equal(planPhrase(plan, catalog, 'sr'), "Plan: Kraken Slayer, pa Infinity Edge, pa Lord Dominik's Regards. Ako Aatrox i Soraka počnu mnogo da se leče, Mortal Reminder.");
});

// ------------------------------------------------------------------ map calls

const snap = (o: Partial<MacroSnapshot> = {}): MacroSnapshot => ({
  t: 900,
  meAlive: true,
  meHpPct: 0.9,
  myPosition: 'TOP',
  gold: 500,
  enemies: [
    { champion: 'Garen', position: 'TOP', dead: false, respawn: 0 },
    { champion: 'Vi', position: 'JUNGLE', dead: false, respawn: 0 },
    { champion: 'Ahri', position: 'MIDDLE', dead: false, respawn: 0 },
    { champion: 'Jinx', position: 'BOTTOM', dead: false, respawn: 0 },
    { champion: 'Lux', position: 'UTILITY', dead: false, respawn: 0 },
  ],
  allies: [{ dead: false, respawn: 0 }, { dead: false, respawn: 0 }, { dead: false, respawn: 0 }, { dead: false, respawn: 0 }],
  objectives: [],
  nextItem: null,
  ...o,
});
const dead = (s: MacroSnapshot, names: string[], respawn: number) => s.enemies.map((e) => (names.includes(e.champion) ? { ...e, dead: true, respawn } : e));

test('numbers: 2 enemies down with Baron up -> a fact, never an order; then the cooldown holds it', () => {
  const st = newMacroState();
  const base = snap({ objectives: [{ kind: 'Baron', status: 'up', spawnAt: 1200 }] });
  const c = macroCall(st, { ...base, enemies: dead(base, ['Jinx', 'Ahri'], 30) });
  assert.equal(c?.rule, 'numbers');
  assert.equal(c?.sr, '2 protivnika mrtva. Baron je gore.');
  assert.equal(c?.en, '2 enemies dead. Baron is up.');
  assert.equal(macroCall(st, { ...base, t: 960, enemies: dead(base, ['Jinx', 'Ahri'], 30) }), null);
});

test('Riot policy: no split-push call any more, and no line tells you what to do', () => {
  const s = snap();
  assert.equal(macroCall(newMacroState(), { ...s, enemies: dead(s, ['Garen'], 30) }), null, 'lane opponent dead is not a call');
  const lines = [...macroLines('sr'), ...macroLines('en'), goldLine('sr', 'X'), goldLine('en', 'X')];
  for (const l of lines) assert.doesNotMatch(l, /uzmi|guraj|vrati|ne ulazi|idi |take |push|go |back|don't/i, l);
});

test('every spoken map fact is in macroLines, so its voice can be fetched before the match', () => {
  const all = new Set(macroLines('sr'));
  const st = newMacroState();
  const base = snap({ objectives: [{ kind: 'Dragon', status: 'up', spawnAt: 900 }] });
  assert.ok(all.has(macroCall(st, { ...base, enemies: dead(base, ['Jinx', 'Ahri', 'Lux'], 30) })!.sr));
  const s2 = snap({ allies: [{ dead: true, respawn: 25 }, { dead: true, respawn: 30 }, { dead: false, respawn: 0 }, { dead: false, respawn: 0 }] });
  assert.ok(all.has(macroCall(newMacroState(), s2)!.sr));
});

test('teammates down; your HP + gold for the next item', () => {
  const st = newMacroState();
  const s = snap({ allies: [{ dead: true, respawn: 25 }, { dead: true, respawn: 30 }, { dead: false, respawn: 0 }, { dead: false, respawn: 0 }] });
  assert.equal(macroCall(st, s)?.sr, '2 saigrača mrtva.');
  const g = macroCall(newMacroState(), snap({ meHpPct: 0.2, gold: 3100, nextItem: { name: 'Mortal Reminder', cost: 3000 } }));
  assert.equal(g?.rule, 'back');
  assert.equal(g?.sr, 'Imaš gold za Mortal Reminder.');
  assert.equal(macroCall(newMacroState(), snap({ meHpPct: 0.2, gold: 2000, nextItem: { name: 'Mortal Reminder', cost: 3000 } })), null);
});

test('map calls: never before 3:00, never while dead, 40 s between any two', () => {
  const s = snap({ allies: [{ dead: true, respawn: 25 }, { dead: true, respawn: 30 }, { dead: false, respawn: 0 }, { dead: false, respawn: 0 }] });
  assert.equal(macroCall(newMacroState(), { ...s, t: 120 }), null);
  assert.equal(macroCall(newMacroState(), { ...s, meAlive: false }), null);
  const st = newMacroState();
  assert.ok(macroCall(st, s));
  assert.equal(macroCall(st, { ...snap({ meHpPct: 0.2, gold: 3100, nextItem: { name: 'X', cost: 3000 } }), t: 920 }), null);
});

// ------------------------------------------------------------------ Phase 3 hook

test('extensions (Phase 3 hook) are clamped and can only touch rule candidates', () => {
  const ctx = { me: ADC, enemies: [], needs: {} as never, survival: null, candidates: [6672] };
  const out = applyExtensions(
    [
      { id: 'a', adjust: () => [{ itemId: 6672, pp: 9, why: 'past games' }, { itemId: 3031, pp: 1, why: 'not a candidate' }] },
      { id: 'b', adjust: () => { throw new Error('broken'); } },
    ],
    ctx,
  );
  assert.equal(out.get(6672)?.pp, MAX_EXTENSION_PP);
  assert.equal(out.has(3031), false);
});
