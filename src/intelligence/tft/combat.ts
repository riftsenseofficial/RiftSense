import { fieldHex, hexDistance, neighbors, realDistance, type Board, type Hex } from './board.ts';
import { coverageOf } from './coverage.ts';
import { itemStats, mitigated, roleClass, sheet, type RoleClass, type Sheet } from './items.ts';
import { meanOf, seeded, wilson, type Interval } from './random.ts';
import { activeTraits, type TftSet } from './sets.ts';

/**
 * A fight between two typed boards, for training. Every action is an event in a queue ordered by time; the
 * only randomness (critical strikes, order of simultaneous actions) comes from the seed. Rules and sources:
 * docs/TFT_INTELLIGENCE.md. It never reads a running game.
 */
export const COMBAT_RULES = {
  hexUnits: 180, moveSpeed: 500, overtimeSpeed: 700, tick: 0.25, overtime: 30, end: 45, overtimeGrowth: 1.1, healCut: 0.1, healCutMax: 0.7, ccImmuneAfter: 8,
  manaLock: 1, attackSpeedCap: 5, abilityDefault: 0, tankManaPre: 0.01, tankManaPost: 0.03, tankManaCap: 42.5, assassinDodge: 0.15,
  manaPerAttack: { Tank: 5, Fighter: 10, Assassin: 10, Marksman: 10, Caster: 7, Specialist: 0 } satisfies Record<RoleClass, number>,
};
const K = COMBAT_RULES;
const CAST_TIME: Record<string, number> = { TFT17_Leona: 0.468, TFT17_Chogath: 0.1, TFT17_Ezreal: 0.25, TFT17_Talon: 0.1 };

type DamageType = 'physical' | 'magic' | 'true';
interface Shield { left: number; until: number; decay: number; tag: string }
interface Fighter {
  key: string; side: 0 | 1; unitId: string; name: string; role: RoleClass; stars: number; items: Set<string>; vars: Record<string, number[]>; traits: Set<string>; row: number;
  base: Sheet; baseAd: number; hex: Hex; hp: number; maxHp: number; mana: number; dead: number | null;
  target: Fighter | null; shields: Shield[];
  stunned: number; untargetable: number; ccImmune: number; manaLock: number; castUntil: number;
  slow: number; sunder: number; shred: number; wound: number; burn: number; burnBy: Fighter | null;
  stacks: Record<string, number>; until: Record<string, number>; once: Set<string>;
  flatDr: number; flatDrUntil: number; bleeds: { by: Fighter; perSecond: number; until: number }[]; hots: { perSecond: number; until: number }[];
  morde: { left: number; next: number } | null;
  amp: number; bonus: { armor: number; mr: number; earlyArmor: number; earlyMr: number; shieldedDr: number; manaRegen: number; manaGain: number; sniper: [number, number] | null };
  stats: UnitTotals;
}
export interface UnitTotals { physical: number; magic: number; trueDamage: number; received: number; absorbed: number; mitigated: number; healed: number; shielded: number; casts: number; attacks: number; kills: number }
export type LogKind = 'cast' | 'death' | 'item' | 'overtime' | 'end';
export interface LogEntry { t: number; kind: LogKind; side: 0 | 1 | null; unit: string | null; by: string | null; item: string | null; value: number | null }
export interface FightUnit { key: string; side: 0 | 1; unitId: string; name: string; row: number; hpLeft: number; diedAt: number | null; stats: UnitTotals; firstTarget: string | null }
export interface Fight { winner: 0 | 1 | null; duration: number; units: FightUnit[]; log: LogEntry[] }

const zero = (): UnitTotals => ({ physical: 0, magic: 0, trueDamage: 0, received: 0, absorbed: 0, mitigated: 0, healed: 0, shielded: 0, casts: 0, attacks: 0, kills: 0 });
const has = (u: Fighter, id: string): boolean => u.items.has(`TFT_Item_${id}`);

/** Fights once. Throws when something on the boards is not simulated: call coverageOf first. */
export function fight(set: TftSet, boards: [Board, Board], seed: number, withLog = true): Fight {
  const problems = coverageOf(set, boards).blocking;
  if (problems.length) throw new Error(problems.map((p) => p.en).join(' '));
  return run(set, boards, seed, withLog);
}

function run(set: TftSet, boards: [Board, Board], seed: number, withLog: boolean): Fight {
  const rnd = seeded(seed);
  const rows = boards[0].rows * 2, cols = boards[0].cols;
  const itemVar = (id: string, k: string): number => set.item(`TFT_Item_${id}`)!.vars[k]!;
  const log: LogEntry[] = [];
  const note = (kind: LogKind, u: Fighter | null, x: Partial<LogEntry> = {}) => { if (withLog) log.push({ t: now, kind, side: u?.side ?? null, unit: u?.name ?? null, by: null, item: null, value: null, ...x }); };
  let now = 0;

  // ---------------------------------------------------------------- setup
  const all: Fighter[] = [];
  const at = new Map<number, Fighter>();
  const cell = (h: Hex): number => h.row * cols + h.col;
  for (const side of [0, 1] as const) {
    const b = boards[side];
    const active = new Map(activeTraits(set, b.units).filter((t) => t.level > 0).map((t) => [t.id, set.trait(t.id)!.levels[t.level - 1]!]));
    for (const p of b.units) {
      const d = set.unit(p.unitId)!, s = sheet(set, d, p.stars, p.items)!, role = roleClass(d.role)!;
      const traits = new Set([...d.traits, ...p.items.flatMap((i) => (set.item(i)?.kind === 'emblem' ? set.item(i)!.traits : []))]);
      const u: Fighter = {
        key: `${side}:${p.key}`, side, unitId: d.id, name: d.name, role, stars: p.stars, items: new Set(p.items), traits, row: p.row,
        vars: d.ability!.vars, base: s, baseAd: s.ad / (1 + s.bonusAd), hex: fieldHex(b, p, side), hp: 0, maxHp: s.hp, mana: s.startMana, dead: null,
        target: null, shields: [], stunned: 0, untargetable: 0, ccImmune: 0, manaLock: 0, castUntil: 0, slow: 0, sunder: 0, shred: 0, wound: 0, burn: 0, burnBy: null,
        stacks: {}, until: {}, once: new Set(), flatDr: 0, flatDrUntil: 0, bleeds: [], hots: [], morde: null, amp: 0,
        bonus: { armor: 0, mr: 0, earlyArmor: 0, earlyMr: 0, shieldedDr: 0, manaRegen: 0, manaGain: 1, sniper: null }, stats: zero(),
      };
      // Health % from traits adds up with Health % from items.
      const brawler = active.get('TFT17_HPTank')?.vars;
      if (brawler) {
        const pct = p.items.reduce((a, i) => a + (itemStats(set.item(i)!).hpPct ?? 0), 0);
        u.maxHp = (s.hp / (1 + pct)) * (1 + pct + (traits.has('TFT17_HPTank') ? brawler.HealthBonus! : brawler.TeamwideBonus!));
      }
      const bastion = active.get('TFT17_ResistTank');
      if (bastion) {
        const v = bastion.vars;
        if (traits.has('TFT17_ResistTank')) { u.bonus.armor += v.BonusArmor!; u.bonus.mr += v.BonusMR!; u.bonus.earlyArmor += v.BonusArmor!; u.bonus.earlyMr += v.BonusMR!; }
        else { const r = v.TeamwideResists! + (bastion.min >= 6 ? v.EnhancedTeamwideArmor! : 0); u.bonus.armor += r; u.bonus.mr += r; }
      }
      const vanguard = active.get('TFT17_ShieldTank');
      if (vanguard && traits.has('TFT17_ShieldTank')) { u.bonus.shieldedDr = vanguard.min >= 6 ? vanguard.vars.EnhancedDurability! : vanguard.vars.DamageReductionPct!; u.stacks.vanguard = vanguard.vars.ShieldPercentAmount!; }
      const sniper = active.get('TFT17_RangedTrait')?.vars;
      if (sniper && traits.has('TFT17_RangedTrait')) u.bonus.sniper = [sniper.PercentDamageIncrease! / 100, sniper.PerHexIncrease! / 100];
      const voyager = active.get('TFT17_FlexTrait')?.vars;
      if (voyager) {
        const twice = traits.has('TFT17_FlexTrait') ? 2 : 1;
        if (role === 'Tank') u.stacks.voyager = voyager.ShieldHP! * twice; else u.amp += voyager.BonusDA! * twice;
      }
      if (traits.has('TFT17_ManaTrait')) u.bonus.manaGain += set.trait('TFT17_ManaTrait')!.levels[0]!.vars.InnateManaGain!;
      const conduit = active.get('TFT17_ManaTrait')?.vars;
      if (conduit) u.bonus.manaRegen += traits.has('TFT17_ManaTrait') ? conduit.ChannelerManaRegen! : conduit.TeamManaRegen!;
      u.hp = u.maxHp;
      all.push(u); at.set(cell(u.hex), u);
    }
  }
  const alive = (u: Fighter): boolean => u.dead === null;
  const enemies = (u: Fighter): Fighter[] => all.filter((x) => x.side !== u.side && alive(x));

  // ---------------------------------------------------------------- stats now
  const over = (): number => Math.max(0, now - K.overtime);
  const growth = (): number => K.overtimeGrowth ** Math.floor(over());
  const healing = (): number => 1 - Math.min(K.healCutMax, K.healCut * Math.floor(over()));
  const shieldOf = (u: Fighter): number => u.shields.reduce((a, s) => a + worth(s), 0);
  const worth = (s: Shield): number => (s.until <= now ? 0 : s.decay ? Math.max(0, Math.min(s.left, s.decay * (s.until - now))) : s.left);
  const near = (u: Fighter, id: string, hexes: number): boolean => all.some((x) => x.side !== u.side && alive(x) && has(x, id) && hexDistance(x.hex, u.hex) <= hexes);
  const early = (u: Fighter): boolean => has(u, 'SpectralGauntlet') && now < itemVar('SpectralGauntlet', 'BonusResistDuration');
  const stone = (u: Fighter): number => (has(u, 'GargoyleStoneplate') ? all.filter((x) => x.side !== u.side && alive(x) && x.target === u).length * itemVar('GargoyleStoneplate', 'ArmorPerEnemy') : 0);
  function armor(u: Fighter): number {
    const a = u.base.armor + u.bonus.armor + (now < 10 ? u.bonus.earlyArmor : 0) + (early(u) ? itemVar('SpectralGauntlet', 'BonusResists') : 0) + stone(u);
    return a * (u.sunder > now || near(u, 'SpectralGauntlet', 2) ? 0.7 : 1);
  }
  function resist(u: Fighter): number {
    const r = u.base.mr + u.bonus.mr + (now < 10 ? u.bonus.earlyMr : 0) + (early(u) ? itemVar('SpectralGauntlet', 'BonusResists') : 0) + stone(u);
    return r * (u.shred > now || near(u, 'IonicSpark', 2) ? 0.7 : 1);
  }
  const justice = (u: Fighter): number => (has(u, 'UnstableConcoction') ? itemVar('UnstableConcoction', 'AD_NotStatBar') * (u.hp > u.maxHp / 2 ? 2 : 1) : 0);
  const titan = (u: Fighter): number => (u.stacks.titan ?? 0) * 0.02;
  const bonusAd = (u: Fighter): number => u.base.bonusAd + justice(u) + titan(u) + (u.stacks.kraken ?? 0) * 0.035;
  const ap = (u: Fighter): number => (u.base.ap + justice(u) * 100 + titan(u) * 100 + (u.stacks.archangel ?? 0) * 20 + (u.stacks.crownguard ?? 0)) / 100;
  function attackSpeed(u: Fighter): number {
    const raw = set.unit(u.unitId)!.stats!.as;
    let bonus = u.base.as / raw - 1 + (u.stacks.rageblade ?? 0) * 0.07 + (u.stacks.quicksilver ?? 0) * 0.03 + ((u.stacks.kraken ?? 0) >= 15 ? 0.15 : 0);
    if (u.unitId === 'TFT17_Briar') bonus += (1 - u.hp / u.maxHp) * val(u, 'AS') * ap(u);
    if (u.slow > now) bonus -= 0.3;
    return Math.min(K.attackSpeedCap, Math.max(0.1, raw * (1 + bonus) * growth()));
  }
  function ampOf(u: Fighter, t: Fighter): number {
    let a = u.base.amp + u.amp;
    if (u.bonus.sniper) a += u.bonus.sniper[0] + u.bonus.sniper[1] * hexDistance(u.hex, t.hex);
    if (has(u, 'MadredsBloodrazor') && t.role === 'Tank') a += itemVar('MadredsBloodrazor', 'DamageAmp');
    if (has(u, 'PowerGauntlet') && (u.until.flail ?? 0) > now) a += (u.stacks.flail ?? 0) * itemVar('PowerGauntlet', 'BuffDamageAmp');
    if ((u.stacks.titan ?? 0) >= 25) a += itemVar('TitansResolve', 'StackedAmp');
    return 1 + a;
  }
  const omnivamp = (u: Fighter): number => u.base.omnivamp + (has(u, 'UnstableConcoction') ? itemVar('UnstableConcoction', 'StatOmnivamp_NotStatBar') * (u.hp > u.maxHp / 2 ? 1 : 2) : 0);
  const val = (u: Fighter, k: string): number => u.vars[k]![u.stars - 1]!;

  // ---------------------------------------------------------------- effects
  function gainMana(u: Fighter, x: number): void {
    if (now < u.manaLock || !alive(u)) return;
    u.mana += x * (u.base.manaGain + u.bonus.manaGain - 1);
  }
  function heal(u: Fighter, x: number): void {
    if (!alive(u)) return;
    const real = Math.min(u.maxHp - u.hp, x * (u.wound > now ? 0.67 : 1) * healing());
    if (real > 0) { u.hp += real; u.stats.healed += real; }
  }
  function shield(u: Fighter, x: number, seconds: number, tag: string, decay = false): void {
    const real = x * healing();
    u.shields.push({ left: real, until: now + seconds, decay: decay ? real / seconds : 0, tag });
    u.stats.shielded += real;
  }
  function stun(u: Fighter, seconds: number): void {
    if (!alive(u) || u.ccImmune > now || (u.stacks.titan ?? 0) >= 25 || over() >= K.ccImmuneAfter) return;
    u.stunned = Math.max(u.stunned, now + seconds * healing());
  }
  function die(u: Fighter, by: Fighter): void {
    u.dead = now; u.hp = 0; at.delete(cell(u.hex)); by.stats.kills++;
    note('death', u, { by: by.name });
  }
  const used = (u: Fighter, id: string, pct: number): boolean => { if (!has(u, id) || u.once.has(id) || u.hp > u.maxHp * pct) return false; u.once.add(id); note('item', u, { item: `TFT_Item_${id}` }); return true; };
  /** Everything that watches the holder's Health. */
  function thresholds(u: Fighter): void {
    if (!alive(u)) return;
    if (used(u, 'Bloodthirster', 0.4)) shield(u, u.maxHp * 0.25, 5, 'item');
    if (used(u, 'SteraksGage', 0.6)) shield(u, u.maxHp * itemVar('SteraksGage', 'PercentHealthShield'), 4, 'item', true);
    if (used(u, 'FrozenHeart', 0.4)) { shield(u, u.maxHp * 0.2, 60, 'item'); gainMana(u, itemVar('FrozenHeart', 'TriggerMana')); }
    if (used(u, 'GuardianAngel', 0.6)) {
      u.untargetable = now + 1; u.sunder = u.shred = u.wound = u.burn = u.slow = u.stunned = 0; u.bleeds = [];
      for (const x of all) if (x.target === u) x.target = null;
      heal(u, (u.maxHp - u.hp) * itemVar('GuardianAngel', 'MissingHealthRestore'));
    }
    if (u.stacks.vanguard && !u.once.has('vanguard') && u.hp <= u.maxHp / 2) { u.once.add('vanguard'); shield(u, u.maxHp * u.stacks.vanguard, 10, 'trait'); }
  }

  interface Hit { type: DamageType; attack?: boolean; ability?: boolean; proc?: boolean; crit?: boolean }
  function damage(u: Fighter, t: Fighter, raw: number, h: Hit): number {
    if (!alive(t) || raw <= 0 || t.untargetable > now) return 0;
    let x = raw;
    if (!h.proc) x *= ampOf(u, t) * growth();
    if (h.crit) x *= u.base.critDamage;
    const before = x;
    if (h.type !== 'true') {
      x *= mitigated(h.type === 'physical' ? armor(t) : resist(t));
      x *= 1 - t.base.durability;
      if (has(t, 'NightHarvester')) x *= 1 - itemVar('NightHarvester', t.hp > t.maxHp / 2 ? 'EmpoweredDurability' : 'BaseDurability');
      if (t.bonus.shieldedDr && shieldOf(t) > 0) x *= 1 - t.bonus.shieldedDr;
      if (h.attack && has(t, 'BrambleVest')) x *= 1 - itemVar('BrambleVest', 'AutoDamageReduction');
      if (t.role === 'Assassin' && t.target !== u) x *= 1 - K.assassinDodge;
      if (t.flatDrUntil > now) x = Math.max(0, x - t.flatDr);
    }
    t.stats.mitigated += before - x;
    // The shield that ends first is used first.
    let rest = x;
    t.shields = t.shields.filter((s) => s.until > now).sort((a, b) => a.until - b.until);
    for (const s of t.shields) { const w = worth(s), use = Math.min(w, rest); s.left = w - use; if (s.decay && s.until > now) s.decay = s.left / (s.until - now); rest -= use; t.stats.absorbed += use; if (rest <= 0) break; }
    const dealt = Math.min(t.hp, rest);
    t.hp -= rest;
    t.stats.received += dealt + (x - rest);
    u.stats[h.type === 'true' ? 'trueDamage' : h.type] += dealt + (x - rest);
    if (t.role === 'Tank' && t.hp > 0) gainMana(t, Math.min(K.tankManaCap, before * K.tankManaPre + x * K.tankManaPost));
    if (has(t, 'TitansResolve') && (h.attack || h.ability)) t.stacks.titan = Math.min(25, (t.stacks.titan ?? 0) + 1);
    if (!h.proc && alive(u)) {
      heal(u, x * omnivamp(u));
      if (has(u, 'HextechGunblade')) {
        const low = all.filter((a) => a.side === u.side && alive(a)).sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0]!;
        const was = low.stats.healed; heal(low, x * itemVar('HextechGunblade', 'AllyHealing')); if (low !== u) { u.stats.healed += low.stats.healed - was; low.stats.healed = was; }
      }
      if (t.hp > 0) {
        // Applied after the damage: the hit that sunders is not helped by it.
        if (has(u, 'LastWhisper')) t.sunder = Math.max(t.sunder, now + 3);
        if (has(u, 'StatikkShiv')) t.shred = Math.max(t.shred, now + 5);
        if (has(u, 'Morellonomicon')) ignite(u, t, 10);
        if (has(u, 'RapidFireCannon')) ignite(u, t, 5);
      }
    }
    if (t.hp <= 1e-9) die(t, u); else thresholds(t);
    return x;
  }
  function ignite(u: Fighter, t: Fighter, seconds: number): void { if (now + seconds > t.burn) { t.burn = now + seconds; t.burnBy = u; } t.wound = Math.max(t.wound, now + seconds); }
  const rollCrit = (u: Fighter, ability: boolean): boolean => {
    if (ability && !u.base.precision) return false;
    const yes = rnd() < u.base.crit;
    if (yes && has(u, 'PowerGauntlet')) { u.stacks.flail = (u.until.flail ?? 0) > now ? Math.min(4, (u.stacks.flail ?? 0) + 1) : 1; u.until.flail = now + 5; }
    return yes;
  };
  const spell = (u: Fighter, t: Fighter, raw: number, type: DamageType = 'magic') => damage(u, t, raw, { type, ability: true, crit: rollCrit(u, true) });
  const around = (u: Fighter, h: Hex, r = 1): Fighter[] => enemies(u).filter((x) => hexDistance(x.hex, h) <= r);

  // ---------------------------------------------------------------- abilities
  const later = (dt: number, u: Fighter, run: () => void) => push(now + dt, () => { if (alive(u)) run(); });
  const ABILITIES: Record<string, (u: Fighter, t: Fighter) => void> = {
    TFT17_Leona: (u, t) => { shield(u, val(u, 'ShieldAmount') * ap(u), 4, 'ability'); spell(u, t, val(u, 'Damage') + val(u, 'DefenseToDamageRatio') * (armor(u) + resist(u))); stun(t, val(u, 'StunDuration')); },
    TFT17_RekSai: (u) => { heal(u, val(u, 'PercentMaximumHealthHealing') * u.maxHp + val(u, 'APHealing') * ap(u)); for (const x of around(u, u.hex)) { spell(u, x, val(u, 'Damage') * ap(u)); stun(x, val(u, 'StunDuration')); } },
    TFT17_Chogath: (u, t) => {
      const low = enemies(u).filter((x) => x.untargetable <= now && hexDistance(x.hex, u.hex) <= u.base.range).sort((a, b) => a.hp - b.hp)[0] ?? t;
      spell(u, low, val(u, 'PercentMaximumHealthDamage') * u.maxHp + val(u, 'BonusDamage') * ap(u));
      const more = val(u, alive(low) ? 'BonusHealthPerCast' : 'BonusHealthOnKill'); u.maxHp += more; u.hp += more;
    },
    TFT17_Jax: (u) => {
      const s = val(u, 'Duration');
      u.flatDr = val(u, 'FlatDR'); u.flatDrUntil = now + s; shield(u, val(u, 'ShieldAP') * ap(u), s, 'ability'); u.castUntil = now + s; u.manaLock = now + s + K.manaLock;
      later(s, u, () => { for (const x of around(u, u.hex, val(u, 'AttackRadius'))) { spell(u, x, val(u, 'ArmorMRScale') * (armor(u) + resist(u))); stun(x, val(u, 'StunDuration')); } });
    },
    TFT17_Gragas: (u, t) => {
      const s = val(u, 'DURATION'), total = val(u, 'HealingPercentHealth') * u.maxHp + val(u, 'HEALING') * ap(u);
      u.hots.push({ perSecond: total / s, until: now + s }); u.castUntil = now + s; u.manaLock = now + s + K.manaLock;
      later(s, u, () => { const aim = alive(t) ? t : u.target; if (aim) for (const x of around(u, aim.hex)) { spell(u, x, val(u, 'Damage') * ap(u)); x.slow = Math.max(x.slow, now + val(u, 'CCDuration')); } });
    },
    TFT17_Mordekaiser: (u) => { shield(u, val(u, 'InitialShield') * ap(u), 60, 'morde'); u.morde = { left: val(u, 'Duration'), next: now + 1 }; u.manaLock = now + val(u, 'Duration') + K.manaLock; },
    TFT17_Ezreal: (u, t) => { spell(u, t, val(u, 'ADDamage') * (1 + bonusAd(u)) + val(u, 'APDamage') * ap(u), 'physical'); },
    TFT17_Lissandra: (u, t) => { const h = t.hex, next = around(u, h).filter((x) => x !== t); spell(u, t, val(u, 'Damage') * ap(u)); for (const x of next) spell(u, x, val(u, 'SecondaryDamage') * ap(u)); },
    TFT17_Veigar: (u, t) => { spell(u, t, val(u, 'Damage') * ap(u)); },
    TFT17_Briar: (u, t) => { spell(u, t, (val(u, 'ADDamage') * (1 + bonusAd(u)) + val(u, 'APDamage') * ap(u)) * (t.role === 'Tank' ? 1 + val(u, 'PercentBonusDamage') : 1), 'physical'); },
    TFT17_Talon: (u, t) => {
      const s = val(u, 'BleedDuration'), crit = rollCrit(u, true) ? u.base.critDamage : 1;
      t.bleeds.push({ by: u, perSecond: ((val(u, 'ADBleedDamage') * (1 + bonusAd(u)) + val(u, 'APBleedDamage') * ap(u)) * crit) / s, until: now + s });
      const best = around(u, u.hex, val(u, 'HexDistance')).filter((x) => x.untargetable <= now).sort((a, b) => b.hp / b.maxHp - a.hp / a.maxHp)[0];
      const free = best && neighbors(best.hex, rows, cols).filter((h) => !at.has(cell(h)) || at.get(cell(h)) === u).sort((a, b) => realDistance(a, u.hex) - realDistance(b, u.hex))[0];
      if (best && free) { at.delete(cell(u.hex)); u.hex = free; at.set(cell(free), u); u.target = best; }
    },
    TFT17_Karma: (u, t) => {
      const next = enemies(u).filter((x) => x !== t).sort((a, b) => realDistance(a.hex, t.hex) - realDistance(b.hex, t.hex)).slice(0, val(u, 'NumEnemies'));
      const share = (val(u, 'Damage') * ap(u)) / (next.length + 1);
      spell(u, t, share + val(u, 'SecondaryDamage') * ap(u)); for (const x of next) spell(u, x, share);
    },
  };

  // ---------------------------------------------------------------- targets and movement
  const steps = new Int16Array(rows * cols), from = new Int16Array(rows * cols), queue = new Int16Array(rows * cols);
  function flood(u: Fighter): number {
    steps.fill(-1);
    let head = 0, tail = 0;
    const s = cell(u.hex); steps[s] = 0; queue[tail++] = s;
    while (head < tail) {
      const c = queue[head++]!;
      for (const n of neighbors({ row: Math.floor(c / cols), col: c % cols }, rows, cols)) { const k = cell(n); if (steps[k] === -1 && !at.has(k)) { steps[k] = steps[c]! + 1; from[k] = c; queue[tail++] = k; } }
    }
    return tail;
  }
  const PRIORITY: Partial<Record<RoleClass, number>> = { Tank: 0, Assassin: 2 };
  /** Fewest steps, then hexes, then real distance, then Tanks before and Assassins after the others, then straight ahead. */
  function rank(u: Fighter, x: Fighter, walk: number): number[] {
    return [walk, hexDistance(u.hex, x.hex), Math.round(realDistance(u.hex, x.hex) * 1000), PRIORITY[x.role] ?? 1, Math.abs((u.hex.col + (u.hex.row & 1) / 2) - (x.hex.col + (x.hex.row & 1) / 2)), x === u.target ? 0 : 1];
  }
  const less = (a: number[], b: number[]): boolean => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i]! < b[i]!; return false; };
  function pick(u: Fighter): { target: Fighter; step: Hex | null } | null {
    const can = enemies(u).filter((x) => x.untargetable <= now);
    if (u.target && can.includes(u.target) && hexDistance(u.hex, u.target.hex) <= u.base.range) return { target: u.target, step: null };
    let best: { x: Fighter; r: number[]; goal: number } | null = null;
    for (const x of can) if (hexDistance(u.hex, x.hex) <= u.base.range) { const r = rank(u, x, 0); if (!best || less(r, best.r)) best = { x, r, goal: -1 }; }
    if (best) return { target: best.x, step: null };
    const n = flood(u);
    for (const x of can) {
      let goal = -1;
      for (let i = 0; i < n; i++) { const c = queue[i]!; if (hexDistance({ row: Math.floor(c / cols), col: c % cols }, x.hex) <= u.base.range) { goal = c; break; } }
      if (goal < 0) continue;
      const r = rank(u, x, steps[goal]!);
      if (!best || less(r, best.r)) best = { x, r, goal };
    }
    if (!best) return null;
    let c = best.goal; while (steps[c]! > 1) c = from[c]!;
    return { target: best.x, step: { row: Math.floor(c / cols), col: c % cols } };
  }

  // ---------------------------------------------------------------- events
  // A binary heap ordered by time, then by the order in which events were added.
  interface Event { t: number; n: number; run: () => void }
  const heap: Event[] = [];
  let serial = 0;
  const first = (a: Event, b: Event) => a.t < b.t || (a.t === b.t && a.n < b.n);
  function push(t: number, run: () => void): void {
    heap.push({ t, n: serial++, run });
    let i = heap.length - 1;
    while (i) { const p = (i - 1) >> 1; if (!first(heap[i]!, heap[p]!)) break; [heap[i], heap[p]] = [heap[p]!, heap[i]!]; i = p; }
  }
  function pop(): Event {
    const top = heap[0]!, last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ;) { let m = i; for (const c of [2 * i + 1, 2 * i + 2]) if (c < heap.length && first(heap[c]!, heap[m]!)) m = c; if (m === i) break; [heap[i], heap[m]] = [heap[m]!, heap[i]!]; i = m; }
    }
    return top;
  }
  const firstTarget = new Map<Fighter, string>();
  function act(u: Fighter): void {
    if (!alive(u)) return;
    const busy = Math.max(u.stunned, u.castUntil, u.untargetable);
    if (busy > now) return push(busy, () => act(u));
    const p = pick(u);
    if (!p) { u.target = null; return push(now + 0.1, () => act(u)); }
    u.target = p.target;
    if (p.step) {
      at.delete(cell(u.hex)); u.hex = p.step; at.set(cell(p.step), u);
      return push(now + K.hexUnits / (over() > 0 ? K.overtimeSpeed : K.moveSpeed), () => act(u));
    }
    if (!firstTarget.has(u)) firstTarget.set(u, p.target.key);
    if (u.mana >= u.base.mana && now >= u.manaLock) return cast(u, p.target);
    attack(u, p.target);
    push(now + 1 / attackSpeed(u), () => act(u));
  }
  function attack(u: Fighter, t: Fighter): void {
    u.stats.attacks++;
    const crit = rollCrit(u, false);
    gainMana(u, K.manaPerAttack[u.role] + (has(u, 'SpearOfShojin') ? itemVar('SpearOfShojin', 'FlatManaRestore') : 0) + (has(u, 'Leviathan') ? itemVar('Leviathan', crit ? 'ManaOnCrit' : 'BaseManaOnHit') : 0));
    if (has(u, 'TitansResolve')) u.stacks.titan = Math.min(25, (u.stacks.titan ?? 0) + 1);
    damage(u, t, u.baseAd * (1 + bonusAd(u)), { type: 'physical', attack: true, crit });
    if (has(u, 'RunaansHurricane')) u.stacks.kraken = Math.min(15, (u.stacks.kraken ?? 0) + 1);
    if (alive(t) && has(t, 'BrambleVest') && (t.until.bramble ?? 0) <= now) { t.until.bramble = now + 2; for (const x of around(t, t.hex)) damage(t, x, 100, { type: 'magic', proc: true }); }
  }
  function cast(u: Fighter, t: Fighter): void {
    const wait = CAST_TIME[u.unitId] ?? K.abilityDefault, spent = u.base.mana;
    u.mana -= spent; u.manaLock = now + wait + K.manaLock; u.castUntil = now + wait; u.stats.casts++;
    note('cast', u, { by: t.name });
    for (const x of enemies(u)) if (has(x, 'IonicSpark') && hexDistance(x.hex, u.hex) <= 2) damage(x, u, spent * itemVar('IonicSpark', 'ManaRatio') / 100, { type: 'magic', proc: true });
    push(now + wait, () => {
      if (!alive(u)) return;
      const again = alive(t) ? null : pick(u);
      ABILITIES[u.unitId]!(u, again && !again.step ? again.target : t);
      push(Math.max(now + 1 / attackSpeed(u), u.castUntil), () => act(u));
    });
  }

  const beats = (k: number, every: number): boolean => k % Math.round(every / K.tick) === 0;
  function tick(k: number): void {
    for (const u of all) {
      if (!alive(u)) continue;
      gainMana(u, (u.base.manaRegen + u.bonus.manaRegen) * K.tick);
      for (const h of u.hots) if (h.until >= now - 1e-9) heal(u, h.perSecond * K.tick);
      if (u.burn >= now - 1e-9 && u.burn > 0 && u.burnBy) damage(u.burnBy, u, u.maxHp * 0.01 * K.tick, { type: 'true', proc: true });
      for (const b of u.bleeds) if (b.until >= now - 1e-9) { if (!alive(u)) break; damage(b.by, u, b.perSecond * K.tick * ampOf(b.by, u) * growth(), { type: 'physical', proc: true }); }
      if (!alive(u)) continue;
      if (beats(k, 1)) {
        if (has(u, 'GuinsoosRageblade')) u.stacks.rageblade = (u.stacks.rageblade ?? 0) + 1;
        if (has(u, 'Quicksilver')) u.stacks.quicksilver = (u.stacks.quicksilver ?? 0) + 1;
        if (has(u, 'Redemption')) heal(u, Math.min(itemVar('Redemption', 'MaxHeal'), (u.maxHp - u.hp) * itemVar('Redemption', 'MissingHealthHeal')));
      }
      if (beats(k, 2)) {
        if (has(u, 'DragonsClaw')) heal(u, u.maxHp * itemVar('DragonsClaw', 'PercentHealthDamage') / 100);
        if (has(u, 'RedBuff')) { const x = around(u, u.hex, 2).sort((a, b) => Number(a.burn > now) - Number(b.burn > now) || realDistance(a.hex, u.hex) - realDistance(b.hex, u.hex))[0]; if (x) ignite(u, x, 10); }
      }
      if (beats(k, 5) && has(u, 'ArchangelsStaff')) u.stacks.archangel = (u.stacks.archangel ?? 0) + 1;
      if (now === 8 && has(u, 'Crownguard')) u.stacks.crownguard = itemVar('Crownguard', 'ShieldBonusAP');
      if (u.morde && now >= u.morde.next) {
        const s = u.shields.find((x) => x.tag === 'morde'), more = val(u, 'ShieldPerProc') * ap(u) * healing();
        if (s) { s.left += more; u.stats.shielded += more; }
        for (const x of around(u, u.hex)) spell(u, x, val(u, 'DamagePerProc') * ap(u));
        u.morde.left--; u.morde.next += 1;
        if (u.morde.left <= 0) { u.morde = null; const rest = u.shields.filter((x) => x.tag === 'morde').reduce((a, x) => a + worth(x), 0); u.shields = u.shields.filter((x) => x.tag !== 'morde'); heal(u, rest * val(u, 'HealRefund')); }
      }
    }
    if (now === K.overtime) note('overtime', null);
    push((k + 1) * K.tick, () => tick(k + 1));
  }

  for (const u of all) {
    if (has(u, 'Crownguard')) shield(u, u.maxHp * itemVar('Crownguard', 'ShieldSize') / 100, 8, 'item');
    if (has(u, 'Quicksilver')) u.ccImmune = itemVar('Quicksilver', 'SpellShieldDuration');
    if (u.stacks.vanguard) shield(u, u.maxHp * u.stacks.vanguard, 10, 'trait');
    if (u.stacks.voyager) shield(u, u.stacks.voyager, 15, 'trait');
  }
  // Everyone acts first at 0; the seed decides the order.
  const order = all.map((u) => ({ u, r: rnd() })).sort((a, b) => a.r - b.r);
  for (const { u } of order) push(0, () => act(u));
  push(K.tick, () => tick(1));
  const left = (side: 0 | 1): boolean => all.some((u) => u.side === side && alive(u));
  while (heap.length && left(0) && left(1)) {
    const e = pop();
    if (e.t >= K.end) { now = K.end; break; }
    now = e.t; e.run();
  }
  const winner = left(0) && left(1) ? null : left(0) ? 0 : left(1) ? 1 : null;
  note('end', null, { side: winner });
  return { winner, duration: now, log, units: all.map((u) => ({ key: u.key, side: u.side, unitId: u.unitId, name: u.name, row: u.row, hpLeft: Math.max(0, u.hp / u.maxHp), diedAt: u.dead, stats: u.stats, firstTarget: firstTarget.get(u) ?? null })) };
}

// ------------------------------------------------------------------ many fights

export const FIGHT_RUNS = [100, 1000, 10000] as const;
export type FightRuns = (typeof FIGHT_RUNS)[number];
export interface UnitAverage { key: string; side: 0 | 1; unitId: string; name: string; row: number; damage: number; received: number; absorbed: number; healed: number; casts: number; survival: number; survived: number }
export interface FightReport {
  runs: number; seed: number;
  win: { share: number; interval: Interval };
  loss: number; undecided: number;
  survivors: [number, number]; duration: { mean: number } & Interval;
  units: UnitAverage[];
  carry: { key: string; name: string; survival: number } | null;
  frontline: number | null;
  /** The first fight, event by event. */
  example: Fight;
}
/** My carry: the champion holding most items that is not a tank; then the most expensive. */
export function carryOf(set: TftSet, b: Board): string | null {
  const c = b.units.filter((u) => { const r = roleClass(set.unit(u.unitId)?.role ?? null); return r !== 'Tank'; })
    .sort((x, y) => y.items.length - x.items.length || (set.unit(y.unitId)?.cost ?? 0) * 3 ** y.stars - (set.unit(x.unitId)?.cost ?? 0) * 3 ** x.stars || y.row - x.row)[0];
  return c?.key ?? null;
}

/** Runs the fights with the seeds seed, seed+1, ... `pause` lets the screen breathe between blocks; return false to stop. */
export async function simulateFights(set: TftSet, boards: [Board, Board], runs: FightRuns, seed: number, pause: (done: number) => Promise<boolean> = async () => true): Promise<FightReport | null> {
  if (!FIGHT_RUNS.includes(runs)) throw new Error('unknown number of runs');
  const example = fight(set, boards, seed);
  const n = example.units.length, sum = example.units.map(() => ({ damage: 0, received: 0, absorbed: 0, healed: 0, casts: 0, survival: 0, survived: 0 }));
  let wins = 0, losses = 0; const alive: [number, number] = [0, 0], times: number[] = [];
  for (let r = 0; r < runs; r++) {
    if (r && r % 20 === 0 && !(await pause(r))) return null;
    const f = r ? run(set, boards, seed + r, false) : example;
    if (f.winner === 0) wins++; else if (f.winner === 1) losses++;
    times.push(f.duration);
    for (let i = 0; i < n; i++) {
      const u = f.units[i]!, s = sum[i]!;
      s.damage += u.stats.physical + u.stats.magic + u.stats.trueDamage; s.received += u.stats.received; s.absorbed += u.stats.absorbed; s.healed += u.stats.healed; s.casts += u.stats.casts;
      s.survival += u.diedAt ?? f.duration;
      if (u.diedAt === null) { s.survived++; alive[u.side]++; }
    }
  }
  const units = example.units.map((u, i): UnitAverage => { const s = sum[i]!; return { key: u.key, side: u.side, unitId: u.unitId, name: u.name, row: u.row, damage: s.damage / runs, received: s.received / runs, absorbed: s.absorbed / runs, healed: s.healed / runs, casts: s.casts / runs, survival: s.survival / runs, survived: s.survived / runs }; });
  const c = carryOf(set, boards[0]), carry = units.find((u) => u.key === `0:${c}`), front = units.filter((u) => u.side === 0 && u.row === 0);
  return {
    runs, seed, win: { share: wins / runs, interval: wilson(wins, runs) }, loss: losses / runs, undecided: (runs - wins - losses) / runs,
    survivors: [alive[0] / runs, alive[1] / runs], duration: meanOf(times), units, example,
    carry: carry ? { key: c!, name: carry.name, survival: carry.survival } : null, frontline: front.length ? front.reduce((a, u) => a + u.survival, 0) / front.length : null,
  };
}
