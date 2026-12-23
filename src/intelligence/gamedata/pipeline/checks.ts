import { KITS } from '../../theory/champions.ts';
import { coverage } from '../../theory/coverage.ts';
import { evaluate } from '../../theory/evaluate.ts';
import { newLoadout, NOCTURNE_PREFERRED, NOCTURNE_RUNES } from '../../theory/scenarios.ts';
import type { PatchData, Scenario } from '../../theory/types.ts';
import { buildProblems } from '../../theory/legality.ts';
import { emptyBoard, place, type Board } from '../../tft/board.ts';
import { fight } from '../../tft/combat.ts';
import { UNITS } from '../../tft/coverage.ts';
import { TftSet } from '../../tft/sets.ts';
import type { LolPack, Pack, TftPack } from '../schema.ts';
import { changesOf, same, type Diff } from './diff.ts';

/** fail = the update cannot be published. warn = a person has to look at it. */
export interface Check { id: string; name: string; status: 'pass' | 'warn' | 'fail'; detail: string }

const list = (l: string[], max = 8) => (l.length > max ? `${l.slice(0, max).join(', ')} and ${l.length - max} more` : l.join(', '));
const result = (id: string, name: string, bad: string[], ok: string, status: 'warn' | 'fail' = 'fail'): Check => ({ id, name, status: bad.length ? status : 'pass', detail: bad.length ? list(bad) : ok });
/** A step that breaks is a failed check with its reason, never a pipeline without an answer. */
const guarded = (id: string, name: string, f: () => Check): Check => { try { return f(); } catch (e) { return { id, name, status: 'fail', detail: `The check stopped: ${e instanceof Error ? e.message : String(e)}` }; } };
const finite = (x: unknown): boolean => (typeof x === 'number' ? Number.isFinite(x) : typeof x !== 'object' || x === null ? true : Object.values(x).every(finite));

/** A much smaller list than before is a broken download, not a patch. */
const shrunk = (name: string, before: number, after: number, keep: number) => (after < before * keep ? [`${name}: ${before} before, ${after} now`] : []);

// ------------------------------------------------------------------ League of Legends

/** Fixed fights that use every implemented kit, with and without items. */
export function lolScenarios(p: PatchData): { id: string; champions: string[]; items: number[]; runes: number[]; scenario: Scenario }[] {
  const champs = Object.keys(KITS).filter((c) => p.champions[c]), out = [];
  for (const [i, c] of champs.entries()) {
    const enemy = champs[(i + 1) % champs.length]!;
    for (const [tag, items, runes, level] of [['bare', [], null, 9], ['build', NOCTURNE_PREFERRED, NOCTURNE_RUNES, 16]] as const) {
      if (items.length && buildProblems(p, [...items], c).length) continue;
      const scenario: Scenario = { attacker: newLoadout(c, level, { items: [...items], runes }), enemy: newLoadout(enemy, level), target: {}, seconds: 10, enemyFights: tag === 'build', crowdControl: true, uptime: 1, useUltimate: true };
      const page = runes ? [runes.keystone, ...runes.minors, ...runes.secondaryMinors, ...runes.shards] : [];
      out.push({ id: `${c} against ${enemy}, ${tag === 'bare' ? 'no items' : 'full build'}`, champions: [c, enemy], items: [...items], runes: page, scenario });
    }
  }
  return out;
}
const numbers = (p: PatchData, s: Scenario) => { const e = evaluate(p, s); return { dps: e.dps, burst: e.burst, hps: e.hps, ttk: e.ttk.expected, physical: e.survival.ehpPhysical, magic: e.survival.ehpMagic, hpLeft: e.survival.hpLeft, cost: e.cost }; };

export function lolChecks(before: LolPack, after: LolPack, diff: Diff): Check[] {
  const A = before.theory, B = after.theory, count = (o: object) => Object.keys(o).length;
  const changed = new Set(diff.entries.filter((e) => e.kind !== 'icon').map((e) => e.tag));
  const checks: Check[] = [
    guarded('complete', 'Nothing is missing', () => result('complete', 'Nothing is missing', [
      ...shrunk('champions', count(A.champions), count(B.champions), 0.97), ...shrunk('items', count(A.items), count(B.items), 0.8), ...shrunk('runes', count(A.runes), count(B.runes), 0.85), ...shrunk('summoner spells', count(before.spells), count(after.spells), 0.8),
      ...shrunk('jungle camps', count(before.jungle), count(after.jungle), 0.8), ...Object.keys(KITS).filter((c) => !B.kits[c]).map((c) => `abilities of ${c}`),
      ...Object.entries(B.champions).filter(([c]) => !B.kits[c]).slice(0, 3).map(([, c]) => `abilities of ${c.name}`), ...(count(after.icons.files) < count(B.champions) + count(B.items) ? ['icons'] : []),
    ], `${count(B.champions)} champions, ${count(B.items)} items, ${count(B.runes)} runes, ${count(after.spells)} summoner spells, ${count(after.jungle) + count(after.objectives)} monsters`)),
    guarded('range', 'Values are possible', () => result('range', 'Values are possible', [
      ...Object.values(B.champions).filter((c) => c.hp < 300 || c.hp > 1200 || c.ad < 20 || c.ad > 120 || c.armor < 0 || c.armor > 100 || c.as <= 0 || c.as > 1.2 || c.ms < 250 || c.ms > 450 || c.range < 100 || c.range > 800 || c.hpG < 0).map((c) => `${c.name} base stats`),
      ...Object.values(B.items).filter((i) => i.total <= 0 || i.total > 6000 || i.base > i.total).map((i) => `${i.name} price`),
      ...Object.values(after.spells).filter((s) => s.cooldown <= 0 || s.cooldown > 900).map((s) => `${s.name} cooldown`),
      ...[...Object.values(after.jungle), ...Object.values(after.objectives)].filter((m) => !(m.stats.hp! > 0 && m.stats.hp! < 50_000)).map((m) => `${m.name} health`),
    ], 'Base stats, prices, cooldowns and monsters are inside wide limits')),
    guarded('recipes', 'Item recipes', () => result('recipes', 'Item recipes', Object.values(B.items).filter((i) => i.from.length && i.base !== i.total - i.from.reduce((s, x) => s + (B.items[x]?.total ?? NaN), 0) && i.from.every((x) => B.items[x])).map((i) => i.name), 'Every price is the recipe plus its parts', 'warn')),
    guarded('levels', 'Experience and respawn time', () => result('levels', 'Experience and respawn time', [
      ...(after.experience.total.some((x, i, l) => i > 0 && x <= l[i - 1]!) ? ['experience does not grow with the level'] : []), ...(after.experience.total.length < 17 ? ['fewer than 18 levels'] : []),
      ...(after.experience.respawn.seconds.some((x, i, l) => x <= 0 || (i > 0 && x < l[i - 1]!)) ? ['respawn time does not grow with the level'] : []),
    ], 'Both grow with every level')),
  ];
  const scenarios = lolScenarios(B), shifts: string[] = [], wrong: string[] = [], broken: string[] = [], moved: string[] = [];
  let compared = 0;
  for (const s of scenarios) {
    let now: ReturnType<typeof numbers>;
    try { now = numbers(B, s.scenario); if (!finite(now) || now.dps < 0) broken.push(s.id); else if (!same(now, numbers(B, s.scenario))) wrong.push(s.id); } catch (e) { broken.push(`${s.id} (${e instanceof Error ? e.message : String(e)})`); continue; }
    const missing = s.champions.some((c) => !A.champions[c] || !A.kits[c]) || s.items.some((i) => !A.items[i]) || s.runes.some((r) => !A.runes[r]);
    if (missing) continue;
    const old = numbers(A, s.scenario), touched = [...s.champions.map((c) => `lol:champion:${c}`), ...s.items.map((i) => `lol:item:${i}`), ...s.runes.map((r) => `lol:rune:${r}`)].some((t) => changed.has(t));
    compared++;
    if (!touched) { if (!same(old, now)) moved.push(s.id); } else if (old.dps > 0 && Math.abs(now.dps / old.dps - 1) > 0.25) shifts.push(`${s.id}: damage ${now.dps > old.dps ? '+' : ''}${Math.round((now.dps / old.dps - 1) * 100)}%`);
  }
  checks.push(
    { ...result('engine', 'Every simulated champion runs', broken, `${scenarios.length} fights without an error`), ...(scenarios.length ? {} : { status: 'fail' as const, detail: 'No fight could be set up' }) },
    result('deterministic', 'Same input, same result', wrong, 'Every fight gives the same numbers twice'),
    result('unchanged', 'Untouched fights keep their numbers', moved, compared ? `${compared} fights compared with the version before` : 'Nothing to compare'),
    result('shift', 'No surprising jump', shifts, 'No fight moved by more than a quarter', 'warn'),
  );
  return checks;
}

// ------------------------------------------------------------------ Teamfight Tactics

/** Every simulated champion once against the next one, without items. */
export function tftScenarios(set: TftSet, rules: TftPack['rules']): { id: string; units: string[]; boards: [Board, Board] }[] {
  if (!rules) return [];
  const ids = Object.keys(UNITS).filter((u) => set.unit(u)?.stats);
  return ids.map((u, i) => {
    const v = ids[(i + 1) % ids.length]!, put = (x: string) => place(emptyBoard(rules), x, { row: 0, col: 3 });
    return { id: `${set.unit(u)!.name} against ${set.unit(v)!.name}`, units: [u, v], boards: [put(u), put(v)] };
  });
}
const outcome = (set: TftSet, boards: [Board, Board]) => { const f = fight(set, boards, 7, false); return { winner: f.winner, duration: f.duration, units: f.units.map((u) => ({ id: u.unitId, hp: u.hpLeft, stats: u.stats })) }; };

export function tftChecks(before: TftPack | null, after: TftPack, diff: Diff | null): Check[] {
  const set = new TftSet(after.set), old = before && new TftSet(before.set), d = after.set, ids = new Set(d.items.map((i) => i.id)), traits = new Set(d.traits.map((t) => t.id));
  const twice = (l: { id: string }[]) => l.filter((x, i) => l.findIndex((y) => y.id === x.id) !== i).map((x) => x.id);
  const checks: Check[] = [
    guarded('complete', 'Nothing is missing', () => result('complete', 'Nothing is missing', [
      ...(before ? [...shrunk('units', before.set.units.length, d.units.length, 0.9), ...shrunk('traits', before.set.traits.length, d.traits.length, 0.85), ...shrunk('items', before.set.items.length, d.items.length, 0.8), ...shrunk('augments', before.augments.length, after.augments.length, 0.7)] : []),
      ...(before?.set.detail === 'full' && d.detail !== 'full' ? ['the stats of the champions'] : []), ...twice(d.units).map((x) => `${x} is there twice`), ...twice(d.items).map((x) => `${x} is there twice`),
    ], `${d.units.length} units, ${d.traits.length} traits, ${d.items.length} items, ${after.augments.length} augments`)),
    guarded('links', 'Units, traits and recipes fit together', () => result('links', 'Units, traits and recipes fit together', [
      ...d.units.flatMap((u) => u.traits.filter((t) => !traits.has(t)).map((t) => `${u.name}: trait ${t}`)), ...d.items.flatMap((i) => (i.recipe ?? []).filter((r) => !ids.has(r)).map((r) => `${i.name}: part ${r}`)),
      ...d.traits.filter((t) => t.levels.some((l, i) => i > 0 && l.min <= t.levels[i - 1]!.min)).map((t) => `${t.name}: levels`), ...d.units.filter((u) => u.cost < 1 || u.cost > 7).map((u) => `${u.name}: cost ${u.cost}`),
    ], 'Every trait and every part exists')),
    guarded('odds', 'Shop odds', () => {
      const o = after.odds ?? after.rules?.odds.value;
      if (!o) return { id: 'odds', name: 'Shop odds', status: 'warn', detail: 'Not known for this set' };
      return result('odds', 'Shop odds', Object.entries(o).filter(([, r]) => r.some((x) => x < 0) || Math.abs(r.reduce((s, x) => s + x, 0) - 100) > 0.01).map(([l]) => `level ${l} does not add up to 100%`), `${Object.keys(o).length} levels, each adds up to 100%${after.odds ? ', from the game file' : ''}`);
    }),
    guarded('economy', 'Economy rules', () => {
      if (!after.rules) return { id: 'economy', name: 'Economy rules', status: 'warn', detail: 'Nobody has written down the XP, pool sizes and gold of this set yet. Shop and economy tools stay on the last set that has them.' };
      const file = after.streak?.win ?? null, ours = after.rules.streak.value;
      return result('economy', 'Economy rules', file && !same(file, ours) ? [`streak gold: the game file pays from ${file[0]?.from} rounds, the app counts from ${ours[0]?.from}`] : [], 'The rules match what the files say', 'warn');
    }),
  ];
  if (d.detail !== 'full') return [...checks, { id: 'fights', name: 'Fights', status: 'pass', detail: 'The game files do not publish the stats of this set, so no fight is calculated' }];
  const scenarios = tftScenarios(set, after.rules), broken: string[] = [], wrong: string[] = [], moved: string[] = [], tags = new Set(diff?.entries.map((e) => e.tag) ?? []);
  let compared = 0;
  for (const s of scenarios) {
    let now: ReturnType<typeof outcome>;
    try { now = outcome(set, s.boards); if (!finite(now)) broken.push(s.id); else if (!same(now, outcome(set, s.boards))) wrong.push(s.id); } catch (e) { broken.push(`${s.id} (${e instanceof Error ? e.message : String(e)})`); continue; }
    if (!old || s.units.some((u) => !old.unit(u)?.stats)) continue;
    const uses = [...s.units.map((u) => `tft:${d.set}:unit:${u}`), ...s.units.flatMap((u) => set.unit(u)!.traits.map((t) => `tft:${d.set}:trait:${t}`))];
    compared++;
    if (!uses.some((t) => tags.has(t)) && !same(now, outcome(old, s.boards))) moved.push(s.id);
  }
  return [...checks,
    result('engine', 'Every simulated champion fights', broken, scenarios.length ? `${scenarios.length} fights without an error` : 'None of the simulated champions is in this set'), result('deterministic', 'Same seed, same result', wrong, 'Every fight gives the same result twice'),
    result('unchanged', 'Untouched fights keep their result', moved, compared ? `${compared} fights compared with the version before` : 'Nothing to compare'),
  ];
}

/** The diff itself is checked too: if it lists nothing, the data has to be equal, and the other way round. */
export function diffCheck(before: Pack, after: Pack, diff: Diff): Check {
  return guarded('diff', 'The list of changes is complete', () => {
    const body = (p: Pack) => (p.kind === 'lol' ? { champions: p.theory.champions, items: p.theory.items, runes: p.theory.runes } : { units: p.set.units, traits: p.set.traits, items: p.set.items });
    const names = new Set(diff.entries.map((e) => e.id)), missed: string[] = [];
    for (const [part, now] of Object.entries(body(after))) {
      const was = (body(before) as Record<string, unknown>)[part] as Record<string, { id?: string; text?: string }>;
      for (const [k, v] of Object.entries(now as Record<string, { id?: string }>)) {
        const id = v.id ?? k, old = v.id ? Object.values(was).find((x) => x.id === id) : was[k];
        const real = old ? changesOf(old, v).filter((c) => !/(^|\.)text$/.test(c.path)) : [null];
        if (real.length && !names.has(id)) missed.push(id);
      }
    }
    return result('diff', 'The list of changes is complete', missed, `${diff.entries.length} changes listed`);
  });
}
/** Mechanics the simulator can use on this data, for the comparison in the report. */
export const simulated = (p: LolPack) => coverage(p.theory).count;
