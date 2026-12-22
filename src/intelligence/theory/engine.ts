import { attackSpeed, AS_CAP, atLevel, effectiveResist, evalNamed, growth, mitigation, perLevel, stackPercent, Unsupported, withHaste, type FormulaContext } from './formula.ts';
import { championKit } from './champions.ts';
import { ITEMS } from './items.ts';
import { RUNES } from './runes.ts';
import { mechanicOk } from './coverage.ts';
import type { Calc, Loadout, PatchData, Scenario, Slot, StatName } from './types.ts';

/**
 * Event-based fight between two champions. Everything happens at a point in time (an attack lands,
 * a cast ends, a damage-over-time tick), every rule is an `Effect`, every number comes from the
 * patch data. No randomness except critical strikes, and those only in the 'random' mode with a seed.
 */

export type DamageType = 'physical' | 'magic' | 'true';
/** attack: the attack itself · onhit: added to an attack · ability / dot: spells · proc: runes and items · pet: packmates. */
export type HitKind = 'attack' | 'onhit' | 'ability' | 'dot' | 'proc' | 'pet';
export type CritMode = 'expected' | 'min' | 'max' | 'random';

export interface Live {
  baseAd: number; bonusAd: number; ap: number;
  bonusAs: number; asSlow: number; asCap: number;
  critChance: number; critDamage: number;
  lethality: number; armorPen: number[]; magicPen: number[]; magicPenFlat: number;
  baseArmor: number; bonusArmor: number; baseMr: number; bonusMr: number; baseHp: number; bonusHp: number;
  haste: number; basicHaste: number; ultHaste: number;
  lifesteal: number; omnivamp: number; healAmp: number;
  /** Increases healing but not shields. */
  healOnlyAmp: number; tenacity: number; ms: number;
}
export interface Hit {
  src: Actor; dst: Actor; type: DamageType; amount: number; label: string; kind: HitKind; cast: number;
  /** Part of the ultimate. */
  ult?: boolean;
  /** Life steal applies although this is not a basic attack. */
  vamp?: boolean;
}
export interface Swing {
  src: Actor; dst: Actor;
  /** Share of attack damage without and with a critical strike. */
  normal: number; crit: number;
  /** Critical strike chance of this attack; after the roll the share that did crit (0-1). */
  chance: number;
  /** Target health when the attack lands, before any of its damage. */
  hpBefore: number;
  cast: number;
  /** Ability that applies on-hit effects instead of a real attack. */
  viaAbility: boolean;
  /** Extra damage that cannot critically strike but is part of the attack. */
  flat: number;
  /** Ability that empowers this attack. */
  by?: Slot;
}
export interface Ability {
  key: string; slot: Slot | null; castTime: number; cooldown: number; cost: number;
  /** Aimed at the enemy: needs a target and can be stopped by a spell shield. */
  hostile: boolean;
  when?: () => boolean;
  /** Ability haste does not shorten the cooldown. */
  fixedCooldown?: boolean;
  /** At the start of the cast. */
  begin?: () => void;
  run: (blocked: boolean) => void;
}
export interface Effect {
  id: string;
  add?(l: Live): void;
  /** After every `add`: effects that convert one stat into another. */
  late?(l: Live): void;
  /** Changes the enemy's stats while the fight lasts. */
  curse?(l: Live): void;
  /** Before the damage of a hit is worked out. */
  beforeHit?(h: Hit): void;
  /** Extra outgoing damage as a share; shares of several effects are added. */
  amp?(h: Hit): number;
  /** Incoming damage multiplier; several effects multiply. */
  taken?(h: Hit): number;
  /** Flat amount taken off a hit after resistances. */
  block?(h: Hit): number;
  /** Share of a hit that is dealt later instead. */
  defer?(h: Hit, amount: number): number;
  /** Before health is lost (Lifeline shields). */
  beforeLoss?(h: Hit, amount: number): void;
  /** True: this attack of the enemy misses. */
  dodge?(): boolean;
  onSwing?(s: Swing): void;
  onSwungAt?(s: Swing): void;
  /** After an attack of the enemy landed. */
  onStruck?(s: Swing): void;
  onAttack?(s: Swing): void;
  onHit?(s: Swing, share: number): void;
  afterHit?(h: Hit, dealt: number): void;
  afterTaken?(h: Hit, dealt: number): void;
  onCast?(key: string, slot: Slot | null): void;
  onControl?(): void;
  onBlockedAbility?(): void;
  /** Buffs stop running for this many seconds (Master Yi during Alpha Strike). */
  onPause?(seconds: number): void;
  onOverheal?(amount: number, fromLifesteal: boolean): void;
  start?(): void;
  abilities?: Ability[];
}

export interface Helper {
  a: Actor; foe: Actor; sim: Sim;
  /** Named value of this effect; a missing name switches the effect off. */
  v: (name: string) => number;
  /** Named formula of this effect with the owner's current stats. */
  c: (name: string) => number;
  scale: (min: number, max: number) => number;
  /** The game's own description with the numbers filled in. */
  text: string;
}
export interface Shield { amount: number; until: number; only?: 'magic' | 'physical'; decayFrom?: number; decayPerSec?: number; at: number }
export interface ShieldOptions { only?: 'magic' | 'physical'; /** Starts to shrink after this many seconds. */ decayAfter?: number }

export interface LogEntry { t: number; side: 'A' | 'B'; label: string; kind: HitKind | 'heal' | 'shield' | 'cast' | 'control'; type?: DamageType; amount: number }
export interface SideResult {
  damage: number; healing: number; shielding: number;
  byLabel: Record<string, number>; byType: Record<DamageType, number>;
  healByLabel: Record<string, number>;
  attacks: number; casts: Record<string, number>;
  hpLeft: number; hpMax: number;
  /** When this side died, or null. */
  diedAt: number | null;
  /** [time, total so far] after every change. */
  damageCurve: [number, number][]; healCurve: [number, number][]; hpCurve: [number, number][];
}
export interface FightResult { seconds: number; endedAt: number; A: SideResult; B: SideResult; log: LogEntry[]; off: string[] }

export class Actor {
  readonly effects: Effect[] = [];
  abilities: Ability[] = [];
  readonly fixed: Live;
  hp = 0; mp = 0;
  shields: Shield[] = [];
  ready: Record<string, number> = {};
  busyUntil = 0; ccUntil = 0; nextAttack = 0; untargetableUntil = 0; spellShieldUntil = -1;
  dashedAt = -1e9; impairedUntil = -1; woundedUntil = -1; reaverUntil = -1;
  /** Times that two abilities of one kit share. */
  readonly memo: Record<string, number> = {};
  /** Naafiri: her pack is larger until this time. */
  packUntil = -1; packExtra = 0;
  /** Maximum health when it was last worked out (safe to read while stats are being built). */
  maxHpNow = 1;
  /** Percent reductions of armor and magic resist by source; different sources multiply. */
  armorCut = 0; mrCut = 0;
  private readonly cuts: Record<string, [armor: number, mr: number]> = {};
  cut(key: string, armor: number, mr = 0) {
    this.cuts[key] = [armor, mr];
    const all = Object.values(this.cuts);
    this.armorCut = stackPercent(all.map((c) => c[0]));
    this.mrCut = stackPercent(all.map((c) => c[1]));
  }
  token = 0;
  readonly out: SideResult;
  readonly windup: number;
  readonly ranged: boolean;
  foe!: Actor;
  readonly side: 'A' | 'B'; readonly sim: Sim; readonly loadout: Loadout; readonly fights: boolean;
  readonly itemHp: number;
  private readonly fixedHp: number | null;

  constructor(side: 'A' | 'B', sim: Sim, loadout: Loadout, fights: boolean, target?: Scenario['target']) {
    this.side = side; this.sim = sim; this.loadout = loadout; this.fights = fights;
    const c = sim.patch.champions[loadout.champion];
    if (!c) throw new Error(`Unknown champion ${loadout.champion}`);
    this.windup = c.windup ?? 0.3;
    this.ranged = c.range > 300;
    this.fixed = fixedStats(sim.patch, loadout);
    this.itemHp = loadout.items.reduce((s, i) => s + (sim.patch.items[i]?.stats.hp ?? 0), 0);
    // Numbers typed in by the user replace the champion's own.
    const f = this.fixed;
    this.fixedHp = target?.hp ?? null;
    if (target?.bonusHp != null) f.bonusHp = target.bonusHp;
    if (target?.hp != null) f.baseHp = target.hp - f.bonusHp;
    if (target?.armor != null) { f.baseArmor = target.armor; f.bonusArmor = 0; }
    if (target?.mr != null) { f.baseMr = target.mr; f.bonusMr = 0; }
    this.out = { damage: 0, healing: 0, shielding: 0, byLabel: {}, byType: { physical: 0, magic: 0, true: 0 }, healByLabel: {}, attacks: 0, casts: {}, hpLeft: 0, hpMax: 0, diedAt: null, damageCurve: [[0, 0]], healCurve: [[0, 0]], hpCurve: [] };
  }

  setup() {
    const { sim, loadout } = this;
    const p = sim.patch;
    const attach = (id: string, src: { values: Record<string, number>; calcs: Record<string, Calc>; text: string }, make: (h: Helper) => Omit<Effect, 'id'> & { id?: string }) => {
      if (!mechanicOk(p, id)) { sim.off.add(id); return; }
      try { this.effects.push({ ...make(this.helper((n) => src.values[n], src.calcs, src.text)), id }); } catch (e) { if (!(e instanceof Unsupported)) throw e; sim.off.add(id); }
    };
    for (const id of loadout.items) {
      const it = p.items[id];
      const def = ITEMS[id];
      if (it && def?.make) attach(`item:${id}`, it, def.make);
    }
    const r = loadout.runes;
    if (r) for (const id of [r.keystone, ...r.minors, ...r.secondaryMinors]) {
      const rune = p.runes[id];
      const def = RUNES[id];
      if (rune && def?.make) attach(`rune:${id}`, rune, def.make);
    }
    const kit = this.fights || this.side === 'A' ? championKit(p, this) : null;
    if (kit) { this.effects.push(...kit.effects); this.abilities = kit.abilities; }
    for (const e of this.effects) if (e.abilities) this.abilities.push(...e.abilities);
    const l = this.live();
    this.hp = this.maxHp(l);
    const c = p.champions[loadout.champion];
    this.mp = atLevel(c.mp, c.mpG, loadout.level) + loadout.items.reduce((s, i) => s + (p.items[i]?.stats.mana ?? 0), 0);
    this.out.hpCurve.push([0, this.hp]);
    for (const a of this.abilities) this.ready[a.key] = 0;
  }

  helper(values: (n: string) => number | undefined, calcs: Record<string, Calc>, text = ''): Helper {
    const v = (name: string) => {
      const x = values(name);
      if (x === undefined) throw new Unsupported(`no value ${name}`);
      return x;
    };
    return {
      a: this, foe: this.foe, sim: this.sim, v, text,
      c: (name) => evalNamed(name, this.formula(v, calcs)),
      scale: (min, max) => perLevel(min, max, this.loadout.level),
    };
  }
  formula(value: (n: string) => number, calcs: Record<string, Calc>): FormulaContext {
    const l = this.live();
    return { level: this.loadout.level, ranged: this.ranged, value, calc: (n) => calcs[n], stat: (s, f) => liveStat(l, s, f) };
  }

  live(): Live {
    const l: Live = { ...this.fixed, armorPen: [...this.fixed.armorPen], magicPen: [...this.fixed.magicPen] };
    for (const e of this.effects) e.add?.(l);
    for (const e of this.foe.effects) e.curse?.(l);
    for (const e of this.effects) e.late?.(l);
    return l;
  }
  maxHp(l = this.live()) { return (this.maxHpNow = this.fixedHp ?? l.baseHp + l.bonusHp); }
  ad(l = this.live()) { return l.baseAd + l.bonusAd; }
  attackSpeed(l = this.live()) {
    const c = this.sim.patch.champions[this.loadout.champion];
    return attackSpeed(c.as, c.asRatio, l.bonusAs, l.asSlow, l.asCap);
  }
  get alive() { return this.hp > 0; }
  share() { return Math.max(0, this.hp) / this.maxHp(); }
  rank(slot: Slot) { return this.loadout.ranks[slot] ?? 0; }

  /** Takes seconds off a cooldown that is running. */
  hurry(key: string, seconds: number) { if (this.ready[key] > this.sim.t) this.ready[key] = Math.max(this.sim.t, this.ready[key] - seconds); }

  heal(amount: number, label: string, fromLifesteal = false) {
    if (!this.alive || amount <= 0) return;
    const l = this.live();
    let v = amount * (1 + l.healAmp + l.healOnlyAmp);
    if (this.woundedUntil > this.sim.t) v *= 1 - this.sim.wound;
    const max = this.maxHp(l);
    const got = Math.min(v, Math.max(0, max - this.hp));
    this.hp += got;
    if (got > 0) {
      const o = this.out;
      o.healing += got;
      o.healByLabel[label] = (o.healByLabel[label] ?? 0) + got;
      this.sim.note(this, label, 'heal', got);
      if (this.sim.curves) { o.healCurve.push([this.sim.t, o.healing]); o.hpCurve.push([this.sim.t, this.hp]); }
    }
    if (v - got > 1e-9) for (const e of this.effects) e.onOverheal?.(v - got, fromLifesteal);
  }
  shield(amount: number, seconds: number, label: string, opt: ShieldOptions = {}) {
    if (!this.alive || amount <= 0) return;
    let v = amount * (1 + this.live().healAmp);
    if (this.reaverUntil > this.sim.t) v *= 1 - this.sim.shieldCut;
    const { t } = this.sim;
    const decay = opt.decayAfter === undefined ? {} : { decayFrom: t + opt.decayAfter, decayPerSec: v / (seconds - opt.decayAfter) };
    this.shields.push({ amount: v, until: t + seconds, at: t, only: opt.only, ...decay });
    this.sim.note(this, label, 'shield', v);
  }
  /** Health and shields that a hit of this type has to get through. */
  shieldAgainst(type: DamageType) { return this.shields.reduce((s, x) => s + (x.until > this.sim.t && (!x.only || x.only === type) ? x.amount : 0), 0); }
  /** Lifeline rule: would this hit leave less than `share` of maximum health? */
  wouldFallBelow(share: number, h: Hit, amount: number) { return this.hp - Math.max(0, amount - this.shieldAgainst(h.type)) < share * this.maxHp(); }
}

export function liveStat(l: Live, s: StatName, f: 'total' | 'base' | 'bonus'): number {
  const pick = (base: number, bonus: number) => (f === 'base' ? base : f === 'bonus' ? bonus : base + bonus);
  switch (s) {
    case 'ad': return pick(l.baseAd, l.bonusAd);
    case 'hp': return pick(l.baseHp, l.bonusHp);
    case 'armor': return pick(l.baseArmor, l.bonusArmor);
    case 'mr': return pick(l.baseMr, l.bonusMr);
    case 'ap': return l.ap;
    case 'bonusAs': return l.bonusAs;
    case 'critChance': return Math.min(1, l.critChance);
    case 'critDamage': return l.critDamage;
    case 'lethality': return l.lethality;
    case 'ms': return l.ms;
  }
}

/** Stats that do not change during the fight: level, items, shards. */
export function fixedStats(patch: PatchData, lo: Loadout): Live {
  const c = patch.champions[lo.champion];
  const n = lo.level;
  const l: Live = {
    baseAd: atLevel(c.ad, c.adG, n), bonusAd: 0, ap: 0, bonusAs: (c.asG / 100) * growth(n), asSlow: 0, asCap: AS_CAP,
    critChance: 0, critDamage: c.crit || 2, lethality: 0, armorPen: [], magicPen: [], magicPenFlat: 0,
    baseArmor: atLevel(c.armor, c.armorG, n), bonusArmor: 0, baseMr: atLevel(c.mr, c.mrG, n), bonusMr: 0, baseHp: atLevel(c.hp, c.hpG, n), bonusHp: 0,
    haste: 0, basicHaste: 0, ultHaste: 0, lifesteal: 0, omnivamp: 0, healAmp: 0, healOnlyAmp: 0, tenacity: 0, ms: c.ms,
  };
  const tenacity: number[] = [];
  for (const id of lo.items) {
    const s = patch.items[id]?.stats;
    if (!s) continue;
    l.bonusAd += s.ad ?? 0; l.ap += s.ap ?? 0; l.bonusAs += s.as ?? 0; l.bonusHp += s.hp ?? 0; l.bonusArmor += s.armor ?? 0; l.bonusMr += s.mr ?? 0;
    l.critChance += s.critChance ?? 0; l.critDamage += s.critDamage ?? 0; l.haste += s.haste ?? 0; l.lifesteal += s.lifesteal ?? 0; l.omnivamp += s.omnivamp ?? 0;
    l.lethality += s.lethality ?? 0; l.magicPenFlat += s.magicPenFlat ?? 0; l.ms += s.ms ?? 0;
    if (s.armorPen) l.armorPen.push(s.armorPen);
    if (s.magicPen) l.magicPen.push(s.magicPen);
    if (s.tenacity) tenacity.push(s.tenacity);
  }
  (lo.runes?.shards ?? []).forEach((id) => {
    const v = patch.runes[id]?.values ?? {};
    if (id === 5008) { if (l.ap > l.bonusAd) l.ap += v.StatGain2; else l.bonusAd += v.StatGain2 * AD_PER_FORCE; }
    if (id === 5005) l.bonusAs += v.StatGain / 100;
    if (id === 5007) l.haste += v.HasteGain;
    if (id === 5011) l.bonusHp += v.StatGain;
    if (id === 5001) l.bonusHp += perLevel(v.StatGainMin, v.StatGainMax, n);
    if (id === 5013) tenacity.push(v.StatGain / 100);
  });
  l.tenacity = stackPercent(tenacity);
  return l;
}
/** One point of Adaptive Force: 0.6 attack damage or 1 ability power (the shard's own two values: 5.4 and 9). */
export const AD_PER_FORCE = 0.6;
export const adaptiveIsAp = (l: Live) => l.ap > l.bonusAd;
export const addForce = (l: Live, force: number) => { if (adaptiveIsAp(l)) l.ap += force; else l.bonusAd += force * AD_PER_FORCE; };
export const adaptiveType = (l: Live): DamageType => (adaptiveIsAp(l) ? 'magic' : 'physical');

export interface SimOptions { crit?: CritMode; seed?: number; log?: boolean; curves?: boolean; /** Side B never runs out: when it dies, the same enemy stands there again with full health. For measuring damage only. */ endless?: boolean }

export class Sim {
  t = 0;
  readonly A: Actor; readonly B: Actor;
  readonly off = new Set<string>();
  readonly log: LogEntry[] = [];
  readonly curves: boolean;
  private readonly endless: boolean;
  /** Healing taken away by Grievous Wounds / shields taken away by Serpent's Fang; set by the item that applies them. */
  wound = 0; shieldCut = 0;
  over = false;
  readonly patch: PatchData; readonly scenario: Scenario;
  private readonly crit: CritMode;
  private readonly wantLog: boolean;
  private rng: number;
  private seq = 0; private castNo = 0; private depth = 0;
  private heap: { t: number; n: number; fn: () => void }[] = [];

  constructor(patch: PatchData, scenario: Scenario, o: SimOptions = {}) {
    this.patch = patch; this.scenario = scenario;
    this.crit = o.crit ?? 'expected'; this.rng = (o.seed ?? 1) >>> 0; this.wantLog = o.log ?? false; this.curves = o.curves ?? false; this.endless = o.endless ?? false;
    this.A = new Actor('A', this, scenario.attacker, true);
    this.B = new Actor('B', this, scenario.enemy, scenario.enemyFights, scenario.target);
    this.A.foe = this.B; this.B.foe = this.A;
    this.A.setup(); this.B.setup();
  }

  // -------------------------------------------------------------- time
  at(t: number, fn: () => void) {
    const h = this.heap;
    const e = { t, n: this.seq++, fn };
    let i = h.push(e) - 1;
    while (i > 0) { const p = (i - 1) >> 1; if (h[p].t < t || (h[p].t === t && h[p].n < e.n)) break; h[i] = h[p]; i = p; }
    h[i] = e;
  }
  private pop() {
    const h = this.heap;
    const top = h[0];
    const last = h.pop()!;
    if (h.length) {
      let i = 0;
      for (;;) {
        let k = 2 * i + 1;
        if (k >= h.length) break;
        if (k + 1 < h.length && (h[k + 1].t < h[k].t || (h[k + 1].t === h[k].t && h[k + 1].n < h[k].n))) k++;
        if (last.t < h[k].t || (last.t === h[k].t && last.n < h[k].n)) break;
        h[i] = h[k]; i = k;
      }
      h[i] = last;
    }
    return top;
  }
  after(seconds: number, fn: () => void) { this.at(this.t + seconds, fn); }
  every(step: number, times: number, fn: (i: number) => void) { for (let i = 1; i <= times; i++) this.after(step * i, () => fn(i)); }
  newCast() { return ++this.castNo; }
  note(a: Actor, label: string, kind: LogEntry['kind'], amount: number, type?: DamageType) { if (this.wantLog) this.log.push({ t: this.t, side: a.side, label, kind, amount, type }); }

  run(): FightResult {
    const end = this.scenario.seconds;
    for (const a of [this.A, this.B]) for (const e of a.effects) e.start?.();
    this.at(0, () => this.think(this.A));
    if (this.B.fights) this.at(0, () => this.think(this.B));
    const regen = () => {
      for (const a of [this.A, this.B]) {
        const c = this.patch.champions[a.loadout.champion];
        a.mp += atLevel(c.mpReg, c.mpRegG, a.loadout.level) / 5;
        const pct = a.loadout.items.reduce((s, i) => s + (this.patch.items[i]?.stats.hpRegen ?? 0), 0);
        a.heal((atLevel(c.hpReg, c.hpRegG, a.loadout.level) * (1 + pct)) / 5, 'regen');
      }
      this.after(1, regen);
    };
    this.at(1, regen);
    while (this.heap.length && !this.over) {
      const e = this.pop();
      if (e.t > end + 1e-9) break;
      this.t = e.t;
      e.fn();
    }
    const endedAt = this.over ? this.t : end;
    for (const a of [this.A, this.B]) { a.out.hpLeft = Math.max(0, a.hp); a.out.hpMax = a.maxHp(); }
    return { seconds: end, endedAt, A: this.A.out, B: this.B.out, log: this.log, off: [...this.off] };
  }

  // -------------------------------------------------------------- decisions
  private wake(a: Actor, t: number) { const token = ++a.token; this.at(t, () => { if (token === a.token) this.think(a); }); }
  private think(a: Actor) {
    const { t } = this;
    if (this.over || !a.alive) return;
    const wait = Math.max(a.ccUntil, a.busyUntil);
    if (wait > t + 1e-9) return this.wake(a, wait);
    const d = a.foe;
    const reach = d.untargetableUntil <= t + 1e-9;
    let next = t + 0.25;
    for (const ab of a.abilities) {
      if (a.ready[ab.key] > t + 1e-9) { next = Math.min(next, a.ready[ab.key]); continue; }
      if (ab.cost > a.mp || (ab.hostile && !reach) || (ab.when && !ab.when())) continue;
      return this.cast(a, ab);
    }
    if (reach && a.nextAttack <= t + 1e-9) {
      const period = 1 / a.attackSpeed();
      const windup = period * a.windup;
      a.busyUntil = t + windup;
      a.nextAttack = t + period / (a.side === 'A' ? Math.max(0.01, this.scenario.uptime) : 1);
      this.at(t + windup, () => {
        if (!a.alive || this.over) return;
        if (a.ccUntil > this.t) a.nextAttack = a.ccUntil;
        else if (d.untargetableUntil <= this.t) this.attack(a, d);
        this.think(a);
      });
      return;
    }
    if (reach) next = Math.min(next, a.nextAttack);
    this.wake(a, Math.max(t + 1e-6, next));
  }
  private cast(a: Actor, ab: Ability) {
    const l = a.live();
    const haste = l.haste + (ab.slot === 'R' ? l.ultHaste : ab.slot ? l.basicHaste : 0);
    a.ready[ab.key] = this.t + (ab.slot && !ab.fixedCooldown ? withHaste(ab.cooldown, haste) : ab.cooldown);
    a.mp -= ab.cost;
    a.busyUntil = this.t + ab.castTime;
    ab.begin?.();
    const go = () => {
      if (!a.alive || this.over) return;
      if (ab.castTime > 0 && a.ccUntil > this.t) return this.think(a);
      const blocked = ab.hostile && a.foe.spellShieldUntil > this.t;
      if (blocked) { a.foe.spellShieldUntil = -1; for (const e of a.foe.effects) e.onBlockedAbility?.(); }
      a.out.casts[ab.key] = (a.out.casts[ab.key] ?? 0) + 1;
      this.note(a, ab.key, 'cast', 0);
      for (const e of a.effects) e.onCast?.(ab.key, ab.slot);
      ab.run(blocked);
      this.think(a);
    };
    if (ab.castTime > 0) this.at(this.t + ab.castTime, go); else go();
  }

  // -------------------------------------------------------------- attacks
  private roll(p: number): number {
    const chance = Math.min(1, Math.max(0, p));
    if (this.crit === 'expected') return chance;
    if (this.crit === 'min') return chance >= 1 ? 1 : 0;
    if (this.crit === 'max') return chance > 0 ? 1 : 0;
    // mulberry32
    this.rng = (this.rng + 0x6d2b79f5) >>> 0;
    let x = this.rng;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296 < chance ? 1 : 0;
  }
  /** One basic attack that connects. `share` below 1: a partial extra strike (Master Yi). */
  attack(a: Actor, d: Actor, share = 1, label = 'attack') {
    if (!d.alive || !a.alive) return;
    for (const e of d.effects) if (e.dodge?.()) return;
    const l = a.live();
    const s: Swing = { src: a, dst: d, normal: share, crit: share * l.critDamage, chance: l.critChance, hpBefore: d.hp, cast: this.newCast(), viaAbility: false, flat: 0 };
    for (const e of a.effects) e.onSwing?.(s);
    for (const e of d.effects) e.onSwungAt?.(s);
    s.chance = this.roll(s.chance);
    a.out.attacks++;
    const ad = a.ad();
    this.hurt({ src: a, dst: d, type: 'physical', amount: ad * (s.chance * s.crit + (1 - s.chance) * s.normal) + s.flat, label, kind: 'attack', cast: s.cast });
    for (const e of a.effects) e.onHit?.(s, 1);
    for (const e of a.effects) e.onAttack?.(s);
    for (const e of d.effects) e.onStruck?.(s);
  }
  /** On-hit effects carried by an ability, at a share of their damage. */
  onHits(a: Actor, d: Actor, cast: number, share: number, alsoOnAttack: boolean, crit = 0) {
    if (!d.alive) return;
    const s: Swing = { src: a, dst: d, normal: 1, crit: 1, chance: crit, hpBefore: d.hp, cast, viaAbility: true, flat: 0 };
    for (const e of a.effects) e.onHit?.(s, share);
    if (alsoOnAttack) for (const e of a.effects) e.onAttack?.(s);
  }
  /** Critical strike share for abilities that can crit. */
  rollCrit(a: Actor) { return this.roll(a.live().critChance); }

  // -------------------------------------------------------------- damage
  hurt(h: Hit): number {
    const { src, dst } = h;
    if (!dst.alive || h.amount <= 0 || this.over) return 0;
    for (const e of src.effects) e.beforeHit?.(h);
    let amp = 1;
    for (const e of src.effects) amp += e.amp?.(h) ?? 0;
    let v = h.amount * amp;
    if (h.type !== 'true') {
      const s = src.live();
      const d = dst.live();
      const resist = h.type === 'physical'
        ? effectiveResist(d.baseArmor + d.bonusArmor, { percentReduction: dst.armorCut, percentPen: stackPercent(s.armorPen), flatPen: s.lethality })
        : effectiveResist(d.baseMr + d.bonusMr, { percentReduction: dst.mrCut, percentPen: stackPercent(s.magicPen), flatPen: s.magicPenFlat });
      v *= mitigation(resist);
    }
    for (const e of dst.effects) v *= e.taken?.(h) ?? 1;
    for (const e of dst.effects) if (e.block) v = Math.max(0, v - e.block(h));
    const full = v;
    for (const e of dst.effects) if (e.defer) v -= e.defer(h, v);
    for (const e of dst.effects) e.beforeLoss?.(h, v);
    this.lose(h, v);
    if (h.kind !== 'pet') {
      const s = src.live();
      if (s.omnivamp) src.heal(full * s.omnivamp, 'omnivamp');
      if (s.lifesteal && (h.vamp || h.kind === 'attack' || h.kind === 'onhit')) src.heal(full * s.lifesteal, 'lifesteal', true);
    }
    if (this.depth < 6) {
      this.depth++;
      for (const e of src.effects) e.afterHit?.(h, full);
      for (const e of dst.effects) e.afterTaken?.(h, full);
      this.depth--;
    }
    return full;
  }
  /** Takes shields and health away; counts the damage for the source. No other effect reacts to it. */
  lose(h: Hit, v: number) {
    const { src, dst } = h;
    if (!dst.alive || this.over) return;
    let left = v;
    for (const sh of dst.shields) {
      if (left <= 0) break;
      if (sh.until <= this.t || (sh.only && sh.only !== h.type)) continue;
      if (sh.decayPerSec) { const from = Math.max(sh.at, sh.decayFrom ?? sh.at); if (this.t > from) { sh.amount = Math.max(0, sh.amount - sh.decayPerSec * (this.t - from)); sh.at = this.t; } }
      const use = Math.min(sh.amount, left);
      sh.amount -= use; left -= use;
      dst.out.shielding += use;
    }
    dst.shields = dst.shields.filter((s) => s.amount > 1e-9 && s.until > this.t);
    const counted = Math.min(v, v - left + dst.hp);
    dst.hp -= left;
    const o = src.out;
    o.damage += counted;
    o.byLabel[h.label] = (o.byLabel[h.label] ?? 0) + counted;
    o.byType[h.type] += counted;
    this.note(src, h.label, h.kind, counted, h.type);
    if (this.curves) { o.damageCurve.push([this.t, o.damage]); dst.out.hpCurve.push([this.t, Math.max(0, dst.hp)]); }
    if (dst.hp <= 1e-9) this.kill(dst);
  }
  kill(a: Actor) {
    if (this.endless && a.side === 'B') {
      a.out.diedAt ??= this.t;
      a.hp = a.maxHp();
      return;
    }
    a.hp = 0;
    a.out.diedAt = this.t;
    this.over = true;
  }
  /** Stops an enemy for a while. Airborne and suppression ignore tenacity. */
  control(src: Actor, dst: Actor, seconds: number, label: string, tenacity = true) {
    if (!dst.alive) return;
    const d = tenacity ? seconds * (1 - dst.live().tenacity) : seconds;
    dst.impairedUntil = Math.max(dst.impairedUntil, this.t + d);
    if (this.scenario.crowdControl) dst.ccUntil = Math.max(dst.ccUntil, this.t + d);
    this.note(src, label, 'control', d);
    for (const e of src.effects) e.onControl?.();
  }
}

export const fight = (patch: PatchData, scenario: Scenario, o?: SimOptions): FightResult => new Sim(patch, scenario, o).run();
