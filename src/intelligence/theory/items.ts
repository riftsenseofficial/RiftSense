import { type Effect, type Helper, type Swing } from './engine.ts';
import { text, type Text, type Trust } from './types.ts';

export interface EffectDef { trust: Trust; note?: Text; make?: (h: Helper) => Omit<Effect, 'id'> }

const ok = (make: EffectDef['make'], note?: Text): EffectDef => ({ trust: 'verified', make, note });
const assumed = (en: string, sr: string, make: EffectDef['make']): EffectDef => ({ trust: 'assumed', note: text(en, sr), make });
/** The effect does nothing inside a one-on-one fight, so the item's stats are the whole item here. */
const stats = (en: string, sr: string): EffectDef => ({ trust: 'verified', note: text(en, sr) });
const no = (en: string, sr: string): EffectDef => ({ trust: 'unsupported', note: text(en, sr) });

/** Sheen effects: a spell arms the next attack. */
const spellblade = (label: string, extra?: (h: Helper, dealt: number) => void): EffectDef['make'] => (h) => {
  let armed = false;
  let readyAt = 0;
  return {
    onCast: (_key, slot) => { if (slot && h.sim.t >= readyAt) armed = true; },
    onHit: (s, share) => {
      if (!armed) return;
      armed = false;
      readyAt = h.sim.t + h.v('SpellbladeCooldown');
      const amount = h.c('SpellbladeDamage') * share;
      h.sim.hurt({ src: s.src, dst: s.dst, type: 'physical', amount, label, kind: 'onhit', cast: s.cast });
      extra?.(h, amount);
    },
  };
};
const onHit = (label: string, type: 'physical' | 'magic', amount: (h: Helper, s: Swing) => number): EffectDef['make'] => (h) => ({
  onHit: (s, share) => { h.sim.hurt({ src: s.src, dst: s.dst, type, amount: amount(h, s) * share, label, kind: 'onhit', cast: s.cast }); },
});
const wounds = (type: 'physical' | 'magic'): EffectDef['make'] => (h) => {
  const amount = h.v('GrievousAmount');
  const seconds = h.v('GrievousDuration');
  return { afterHit: (x) => { if (x.type === type) { h.sim.wound = amount; h.foe.woundedUntil = h.sim.t + seconds; } } };
};
/** Slash around the user: one instant hit on a cooldown. */
const slash = (label: string, calc: string, vamp = false): EffectDef['make'] => (h) => ({
  abilities: [{
    key: label, slot: null, castTime: 0, cooldown: h.v('Cooldown'), cost: 0, hostile: false, when: () => h.foe.untargetableUntil <= h.sim.t,
    run: () => { h.sim.hurt({ src: h.a, dst: h.foe, type: 'physical', amount: h.c(calc), label, kind: 'proc', cast: h.sim.newCast(), vamp }); },
  }],
});
/** First attack is charged. How fast energy comes back is not in the data, so it fires once. */
const energized = (label: string, amount: (h: Helper) => number): EffectDef['make'] => (h) => {
  let charged = true;
  return { onHit: (s) => { if (!charged) return; charged = false; h.sim.hurt({ src: s.src, dst: s.dst, type: 'magic', amount: amount(h), label, kind: 'proc', cast: s.cast }); } };
};
const ENERGY: [string, string] = ['The first attack is charged; the recharge rate is not in the game data, so it fires once.', 'Prvi napad je napunjen; brzina punjenja nije u podacima igre, pa se aktivira jednom.'];
const immolate: EffectDef['make'] = (h) => {
  let until = -1;
  let running = false;
  const tick = () => {
    if (h.sim.t > until + 1e-9) { running = false; return; }
    h.sim.hurt({ src: h.a, dst: h.foe, type: 'magic', amount: h.c('DamagePerTick'), label: 'Immolate', kind: 'proc', cast: 0 });
    h.sim.after(1 / h.v('TicksPerSecond'), tick);
  };
  const keep = (own: boolean) => {
    if (own) return;
    until = h.sim.t + h.v('AuraDuration');
    if (!running) { running = true; h.sim.after(1 / h.v('TicksPerSecond'), tick); }
  };
  return { afterHit: (x) => keep(x.label === 'Immolate'), afterTaken: () => keep(false) };
};

/** Every item effect this model knows. An item that is not here counts with its stats only and is listed as unsupported. */
export const ITEMS: Record<string, EffectDef> = {
  3153: ok(onHit('Blade of the Ruined King', 'physical', (h, s) => h.v(h.a.ranged ? 'RangedValue' : 'MeleeValue') * s.hpBefore), text('Reads the health the target had before the attack. The slow is not simulated.', 'Računa health koji je meta imala prije napada. Usporenje se ne simulira.')),
  6672: assumed('Bonus from missing health grows evenly from 0 to 75%.', 'Bonus od izgubljenog healtha raste ravnomjerno od 0 do 75%.', (h) => {
    let n = 0;
    let last = -1e9;
    let fire = false;
    return {
      onSwing: () => { if (h.sim.t - last > h.v('BuffDuration')) n = 0; last = h.sim.t; n++; fire = n >= h.v('AttackCount'); if (fire) n = 0; },
      onHit: (s, share) => {
        if (!fire) return;
        if (!s.viaAbility) fire = false;
        const missing = 1 - s.dst.share();
        h.sim.hurt({ src: s.src, dst: s.dst, type: 'physical', amount: h.c('DamageAmount') * (1 + (h.v('MaxAmpNumber') - 1) * missing) * share, label: 'Kraken Slayer', kind: 'onhit', cast: s.cast });
      },
    };
  }),
  6675: ok((h) => ({ onAttack: () => { for (const k of ['Q', 'W', 'E']) { const left = (h.a.ready[k] ?? 0) - h.sim.t; if (left > 0) h.a.hurry(k, left * h.v('CDRAmount')); } } })),
  3036: assumed('Bonus grows evenly with bonus health up to 1500.', 'Bonus raste ravnomjerno sa bonus healthom do 1500.', (h) => ({ amp: () => h.v('MaxBonusDamagePercent') * Math.min(1, Math.max(0, h.foe.live().bonusHp) / h.v('MaxBonusHealth')) })),
  3071: ok((h) => {
    let n = 0;
    let until = -1;
    let last = -1e9;
    const stack = () => {
      if (h.sim.t - last < h.v('InternalCD')) return;
      last = h.sim.t;
      n = Math.min(h.v('MaxStacks'), (h.sim.t > until ? 0 : n) + 1);
      until = h.sim.t + h.v('DebuffDuration');
      h.foe.cut('Black Cleaver', n * h.v('ShredPerStack'));
      const mark = until;
      h.sim.at(until + 1e-6, () => { if (until === mark) { n = 0; h.foe.cut('Black Cleaver', 0); } });
    };
    return {
      // An ability already benefits from the stack it adds; a basic attack does not.
      beforeHit: (x) => { if (x.type === 'physical' && x.kind !== 'attack' && x.kind !== 'pet') stack(); },
      afterHit: (x) => { if (x.type === 'physical' && x.kind === 'attack') stack(); },
    };
  }),
  3033: ok(wounds('physical')),
  6609: ok(wounds('physical')),
  3075: ok((h) => ({
    onStruck: (s) => {
      h.sim.hurt({ src: h.a, dst: s.src, type: 'magic', amount: h.c('TotalDamage'), label: 'Thornmail', kind: 'proc', cast: 0 });
      h.sim.wound = h.v('GrievousAmount');
      s.src.woundedUntil = h.sim.t + h.v('GrievousDuration');
    },
  })),
  3053: ok((h) => {
    let readyAt = 0;
    return {
      add: (l) => { l.bonusAd += l.baseAd * h.v('ADtoAD'); },
      beforeLoss: (x, amount) => {
        if (h.sim.t < readyAt || !h.a.wouldFallBelow(h.v('LowHealthThreshold'), x, amount)) return;
        readyAt = h.sim.t + h.v('Cooldown');
        h.a.shield(h.c('ShieldSize'), h.v('ShieldDuration'), "Sterak's Gage", { decayAfter: h.v('TimeBeforeDecay') });
      },
    };
  }),
  3156: ok((h) => {
    let readyAt = 0;
    let vamp = false;
    return {
      add: (l) => { if (vamp) l.omnivamp += h.v('BuffVamp'); },
      beforeLoss: (x, amount) => {
        if (x.type !== 'magic' || h.sim.t < readyAt || !h.a.wouldFallBelow(h.v('LowHealthThreshold'), x, amount)) return;
        readyAt = h.sim.t + h.v('Cooldown');
        vamp = true;
        h.a.shield(h.c(h.a.ranged ? 'RangedItemCalcValue' : 'MeleeItemCalcValue'), h.v('ShieldDuration'), 'Maw of Malmortius', { only: 'magic' });
      },
    };
  }),
  6673: ok((h) => {
    let readyAt = 0;
    return {
      beforeLoss: (x, amount) => {
        if (h.sim.t < readyAt || !h.a.wouldFallBelow(h.v('HealthThreshold'), x, amount)) return;
        readyAt = h.sim.t + h.v('Cooldown');
        h.a.shield(h.c('ShieldAmount'), h.v('ShieldDuration'), 'Immortal Shieldbow');
      },
    };
  }),
  3748: assumed('The active adds its 4% to the normal 1% of the next attack and resets the attack.', 'Aktivna dodaje svojih 4% na običnih 1% sljedećeg napada i resetuje napad.', (h) => {
    let big = false;
    return {
      onHit: (s, share) => {
        const amount = h.c('OnHitDamageCalc') + (big ? h.c('CalcValueC') : 0);
        big = false;
        h.sim.hurt({ src: s.src, dst: s.dst, type: 'physical', amount: amount * share, label: 'Titanic Hydra', kind: 'onhit', cast: s.cast });
      },
      abilities: [{ key: 'Titanic Hydra', slot: null, castTime: 0, cooldown: h.v('Cooldown'), cost: 0, hostile: false, when: () => h.a.nextAttack > h.sim.t, run: () => { big = true; h.a.nextAttack = h.sim.t; } }],
    };
  }),
  3074: assumed('Active used on cooldown, without a cast time.', 'Aktivna se koristi čim je spremna, bez vremena izvođenja.', slash('Ravenous Hydra', 'PrimaryDamage', true)),
  6698: assumed('Active used on cooldown, without a cast time.', 'Aktivna se koristi čim je spremna, bez vremena izvođenja.', slash('Profane Hydra', 'SlashDamageBase')),
  6631: assumed('Active used on cooldown, without a cast time. The slow is not simulated.', 'Aktivna se koristi čim je spremna, bez vremena izvođenja. Usporenje se ne simulira.', slash('Stridebreaker', 'SlashDamage')),
  6610: assumed('80% applies to the whole critical strike damage.', '80% se računa na ukupnu štetu kritičnog udarca.', (h) => {
    let readyAt = 0;
    let heal = false;
    return {
      onSwing: (s) => {
        if (h.sim.t < readyAt) return;
        readyAt = h.sim.t + h.v('Cooldown');
        heal = true;
        s.chance = 1;
        s.crit *= h.v('CritModifier');
      },
      onAttack: () => {
        if (!heal) return;
        heal = false;
        const mod = h.a.ranged ? h.v('RangedHealMod') : 1;
        const l = h.a.live();
        h.a.heal((l.baseAd * h.v('HealBaseADRatio') + (h.a.maxHp(l) - h.a.hp) * h.v('MissingHealthHeal')) * mod, 'Sundered Sky');
      },
    };
  }),
  3078: ok(spellblade('Trinity Force')),
  6662: ok(spellblade('Iceborn Gauntlet'), text('The slowing field is not simulated.', 'Polje koje usporava se ne simulira.')),
  3508: ok(spellblade('Essence Reaver', (h) => { h.a.mp += h.c('TotalManaRefund'); })),
  3091: ok(onHit("Wit's End", 'magic', (h) => h.c('OnHitDamage'))),
  3115: ok(onHit("Nashor's Tooth", 'magic', (h) => h.c('TotalOnHitDamage'))),
  3124: assumed('Counting to the third attack starts once all stacks are up.', 'Brojanje do trećeg napada počinje kada su svi stackovi puni.', (h) => {
    let n = 0;
    let until = -1;
    let count = 0;
    const stacks = () => (h.sim.t > until ? 0 : n);
    return {
      add: (l) => { l.bonusAs += stacks() * h.v('AttackSpeedPerStack'); },
      onHit: (s, share) => { h.sim.hurt({ src: s.src, dst: s.dst, type: 'magic', amount: h.v('OnHitDamage') * share, label: "Guinsoo's Rageblade", kind: 'onhit', cast: s.cast }); },
      onAttack: (s) => {
        const full = stacks() >= h.v('MaxStacks');
        n = Math.min(h.v('MaxStacks'), stacks() + 1);
        until = h.sim.t + h.v('BuffDuration');
        if (!full) { count = 0; return; }
        if (++count >= 3) { count = 0; h.sim.onHits(s.src, s.dst, s.cast, 1, false); }
      },
    };
  }),
  3302: assumed('The first attack is Light.', 'Prvi napad je Light.', (h) => {
    let light = 0;
    let dark = 0;
    let lightUntil = -1;
    let darkUntil = -1;
    let next: 'light' | 'dark' = 'light';
    const max = Math.round(h.v('PenMax') / h.v('PenPerHit'));
    // Depends on the level only, so it is read once (reading it inside `add` would ask for the stats being built).
    const resist = h.c('ARMRPerHitScaling');
    return {
      add: (l) => {
        if (h.sim.t <= lightUntil) { const r = light * resist; l.bonusArmor += r; l.bonusMr += r; }
        if (h.sim.t <= darkUntil) { l.armorPen.push(dark * h.v('PenPerHit')); l.magicPen.push(dark * h.v('PenPerHit')); }
      },
      onHit: (s, share) => { h.sim.hurt({ src: s.src, dst: s.dst, type: 'magic', amount: h.c('OnHitDamage') * share, label: 'Terminus', kind: 'onhit', cast: s.cast }); },
      onAttack: () => {
        const { t } = h.sim;
        if (next === 'light') { light = Math.min(max, (t > lightUntil ? 0 : light) + 1); lightUntil = t + h.v('BuffDuration'); next = 'dark'; }
        else { dark = Math.min(max, (t > darkUntil ? 0 : dark) + 1); darkUntil = t + h.v('DebuffDuration'); next = 'light'; }
      },
    };
  }),
  6333: assumed('The delayed damage arrives in three equal parts, one per second.', 'Odložena šteta stiže u tri jednaka dijela, po jedan svake sekunde.', (h) => ({
    defer: (x, amount) => {
      if (x.type === 'true') return 0;
      const later = amount * h.c(h.a.ranged ? 'RangedItemCalcValue' : 'MeleeItemCalcValue');
      const n = h.v('BleedDurationWorst');
      h.sim.every(1, n, () => h.sim.lose({ ...x, type: 'true', kind: 'dot' }, later / n));
      return later;
    },
  })),
  6692: ok((h) => {
    let last = -1e9;
    let cast = -1;
    let readyAt = 0;
    return {
      afterHit: (x) => {
        if ((x.kind !== 'attack' && x.kind !== 'ability') || h.sim.t < readyAt || x.cast === cast) return;
        if (h.sim.t - last > h.v('WindowDuration')) { last = h.sim.t; cast = x.cast; return; }
        readyAt = h.sim.t + h.v('Cooldown');
        last = -1e9;
        cast = -1;
        const r = h.a.ranged;
        h.a.shield((h.v('MeleeBaseShield') + h.v('MeleeBonusADShieldRatio') * h.a.live().bonusAd) * (r ? h.v('RangedShieldMult') : 1), h.v('ShieldDuration'), 'Eclipse');
        h.sim.hurt({ src: h.a, dst: h.foe, type: 'physical', amount: h.v('MeleePercMaxHP') * (r ? h.v('RangedPercMaxHPMult') : 1) * h.foe.maxHp(), label: 'Eclipse', kind: 'proc', cast: x.cast });
      },
    };
  }),
  3072: ok((h) => {
    let pool: { amount: number } | null = null;
    return {
      onOverheal: (amount, fromLifesteal) => {
        if (!fromLifesteal) return;
        const max = h.c('OvershieldCalc');
        const have = pool && h.a.shields.includes(pool as never) ? pool.amount : 0;
        const add = Math.min(amount, max - have);
        if (add <= 0) return;
        if (have > 0) { pool!.amount += add; return; }
        pool = { amount: add, until: h.sim.t + h.v('DecayTime'), at: h.sim.t } as never;
        h.a.shields.push(pool as never);
      },
    };
  }),
  3073: ok((h) => {
    let until = -1;
    let readyAt = 0;
    return {
      add: (l) => { l.ultHaste += h.v('UltimateHaste'); if (h.sim.t <= until) l.bonusAs += h.v(h.a.ranged ? 'BonusASRanged' : 'BonusASMelee') / 100; },
      onCast: (_k, slot) => { if (slot === 'R' && h.sim.t >= readyAt) { until = h.sim.t + h.v('HasteDuration'); readyAt = h.sim.t + h.v('Cooldown'); } },
    };
  }),
  2512: assumed('80% applies to the whole critical strike; the extra 15% true damage is counted before the target\'s armor.', '80% se računa na cijeli kritični udarac; dodatnih 15% true štete računa se prije armora mete.', (h) => {
    let left = 0;
    let until = -1;
    let readyAt = 0;
    let live = false;
    const on = () => left > 0 && h.sim.t <= until;
    return {
      add: (l) => { l.ultHaste += h.v('UltimateHaste'); if (on()) l.bonusAs += h.v('BonusAS'); },
      onCast: (_k, slot) => { if (slot === 'R' && h.sim.t >= readyAt) { left = h.v('NumberOfAttacks'); until = h.sim.t + h.v('Duration'); readyAt = h.sim.t + h.v('Cooldown'); } },
      // Without a natural critical strike the attack still crits, for 80%.
      onSwing: (s) => { live = on(); if (live) { left--; s.normal = s.crit * h.v('CritModifier'); } },
      onAttack: (s) => { if (live && s.chance > 0) h.sim.hurt({ src: s.src, dst: s.dst, type: 'true', amount: h.a.ad() * s.crit * s.chance * h.v('BonusTrueDamage'), label: 'Fiendhunter Bolts', kind: 'proc', cast: s.cast }); live = false; },
    };
  }),
  3032: ok((h) => {
    let until = -1;
    let readyAt = 0;
    return {
      add: (l) => { l.critChance += (h.v('CritMax') / 100) * h.a.loadout.progress.yunTal; if (h.sim.t <= until) l.bonusAs += h.v('ASMod'); },
      onAttack: (s) => {
        const { t } = h.sim;
        if (t >= readyAt) { until = t + h.v('ASDuration'); readyAt = t + h.v('Cooldown'); } else readyAt -= h.v('AACDR') + (h.v('CritCDR') - h.v('AACDR')) * s.chance;
      },
    };
  }),
  2520: ok((h) => {
    let readyAt = 0;
    return {
      afterHit: (x) => {
        if ((x.kind !== 'ability' && x.kind !== 'dot') || h.sim.t < readyAt) return;
        readyAt = h.sim.t + h.v('Cooldown');
        h.sim.hurt({ src: h.a, dst: h.foe, type: 'true', amount: h.c('AbilityDamageCalc'), label: 'Bastionbreaker', kind: 'proc', cast: x.cast });
      },
    };
  }),
  3095: assumed(...ENERGY, energized('Stormrazor', (h) => h.c('TotalProcDamage'))),
  3094: assumed(...ENERGY, energized('Rapid Firecannon', (h) => h.v('BonusDamage'))),
  3087: assumed(...ENERGY, energized('Statikk Shiv', (h) => h.v('ChainDamage'))),
  6699: assumed(...ENERGY, (h) => {
    let charged = true;
    let until = -1;
    const fire = (cast: number, hp: number) => {
      charged = false;
      until = h.sim.t + h.v('LethalityBonusDuration');
      h.sim.hurt({ src: h.a, dst: h.foe, type: 'physical', amount: (h.v(h.a.ranged ? 'PercentCurrentHPRanged' : 'PercentCurrentHPMelee') / 100) * hp, label: 'Voltaic Cyclosword', kind: 'proc', cast });
    };
    return {
      add: (l) => { if (h.sim.t <= until) l.lethality += h.v(h.a.ranged ? 'LethalityBonusModRanged' : 'LethalityBonusModMelee'); },
      onHit: (s) => { if (charged) fire(s.cast, s.hpBefore); },
      afterHit: (x) => { if (charged && x.kind === 'ability') fire(x.cast, h.foe.hp); },
    };
  }),
  3161: assumed('Passives of the champion that work through attacks are not amplified.', 'Pasivne sposobnosti šampiona koje rade kroz napade se ne pojačavaju.', (h) => {
    let n = 0;
    let until = -1;
    const casts = new Map<number, number>();
    return {
      add: (l) => { l.basicHaste += h.v('AHBase'); },
      amp: (x) => ((x.kind === 'ability' || x.kind === 'dot') && h.sim.t <= until ? n * h.v('SpellDamageIncrease') * (h.a.ranged ? h.v('RangedMod') : 1) : 0),
      afterHit: (x) => {
        if (x.kind !== 'ability' && x.kind !== 'dot') return;
        if (h.sim.t - (casts.get(x.cast) ?? -1e9) >= h.v('CastIDLockout')) { casts.set(x.cast, h.sim.t); n = Math.min(h.v('StackCount'), (h.sim.t > until ? 0 : n) + 1); }
        until = h.sim.t + h.v('StackDuration');
      },
    };
  }),
  3814: ok((h) => ({
    start: () => { h.a.spellShieldUntil = 1e9; },
    onBlockedAbility: () => { h.sim.after(h.v('Cooldown'), () => { h.a.spellShieldUntil = 1e9; }); },
  })),
  6695: ok((h) => ({
    beforeHit: () => {
      const cut = h.v(h.a.ranged ? 'ShieldShredRange' : 'ShieldShred') / 100;
      h.sim.shieldCut = cut;
      if (h.foe.reaverUntil <= h.sim.t) for (const s of h.foe.shields) s.amount *= 1 - cut;
      h.foe.reaverUntil = h.sim.t + h.v('DebuffDuration');
    },
  })),
  3110: ok((h) => ({ curse: (l) => { l.asSlow = 1 - (1 - l.asSlow) * (1 + h.v('ASPDSlow')); } })),
  8020: ok((h) => ({ amp: (x) => (x.type === 'magic' ? h.v('DamageAmp') : 0) })),
  3143: ok((h) => ({ onSwungAt: (s) => { s.crit *= 1 - h.v('PercentCritDamageReduction'); } }), text('The active slow is not simulated.', 'Aktivno usporenje se ne simulira.')),
  3047: ok((h) => {
    const cut = Number(/from Attacks by (\d+)%/.exec(h.text)?.[1] ?? NaN) / 100;
    return { taken: (x) => (x.kind === 'attack' && cut > 0 ? 1 - cut : 1) };
  }),
  6665: ok((h) => ({ late: (l) => { if (h.sim.t >= h.v('MaxStacks')) { l.bonusArmor *= 1 + h.v('BonusResistPercentage'); l.bonusMr *= 1 + h.v('BonusResistPercentage'); } } })),
  3065: ok((h) => ({ add: (l) => { l.healAmp += h.v('HealingIncrease'); } })),
  3068: assumed('The first tick comes one second after the first hit.', 'Prvi udar dolazi jednu sekundu nakon prve štete.', immolate),
  6664: assumed('The first tick comes one second after the first hit.', 'Prvi udar dolazi jednu sekundu nakon prve štete.', immolate),
  2504: ok((h) => ({ start: () => { h.a.shield(h.c('ShieldCalc'), 1e9, 'Kaenic Rookern', { only: 'magic' }); } }), text('The shield is up at the start of the fight.', 'Shield je aktivan na početku borbe.')),
  2501: assumed('Attack damage grows evenly with missing health, full at 70% missing.', 'Attack damage raste ravnomjerno sa izgubljenim healthom, pun na 70% izgubljenog.', (h) => ({
    late: (l) => {
      l.bonusAd += l.bonusHp * h.v('HPToADPercentage');
      const missing = h.a.hp > 0 ? 1 - h.a.hp / h.a.maxHp(l) : 0;
      l.bonusAd += (l.baseAd + l.bonusAd) * h.v('MissingHealthAD') * Math.min(1, Math.max(0, missing) / h.v('MissingHealthThreshold'));
    },
  })),
  2502: ok((h) => ({
    start: () => {
      const tick = () => {
        const dealt = h.sim.hurt({ src: h.a, dst: h.foe, type: 'magic', amount: h.c('DrainCalc'), label: 'Unending Despair', kind: 'proc', cast: 0 });
        h.a.heal(dealt * h.v('HealMultiplier'), 'Unending Despair');
        h.sim.after(h.v('Cooldown'), tick);
      };
      h.sim.after(h.v('Cooldown'), tick);
    },
  })),
  3084: assumed('Charging starts with the fight. Health collected earlier in the match is not counted.', 'Punjenje počinje sa borbom. Health skupljen ranije u meču se ne računa.', (h) => {
    let readyAt = h.v('NumTicksToTrigger') * h.v('TrackerTickRate');
    let gained = 0;
    return {
      add: (l) => { l.bonusHp += gained; },
      onHit: (s) => {
        if (h.sim.t < readyAt || s.viaAbility) return;
        readyAt = h.sim.t + h.v('PerTargetCooldown');
        const amount = h.c('DamageProcCalc');
        h.sim.hurt({ src: s.src, dst: s.dst, type: 'physical', amount, label: 'Heartsteel', kind: 'proc', cast: s.cast });
        gained += amount * h.v('DamageToMaxHealthRatio');
      },
    };
  }),
  3083: ok((h) => ({ add: (l) => { l.bonusHp += h.a.itemHp * h.v('HPAmp'); } }), text('The healing only works out of combat.', 'Liječenje radi samo van borbe.')),
  3181: ok((h) => {
    let n = 0;
    let last = -1e9;
    return {
      onAttack: (s) => {
        if (h.sim.t - last > h.v('SkipperStackDuration')) n = 0;
        last = h.sim.t;
        if (++n < 5) return;
        n = 0;
        h.sim.hurt({ src: s.src, dst: s.dst, type: 'physical', amount: h.c('MaxStackDamage'), label: 'Hullbreaker', kind: 'proc', cast: s.cast });
      },
    };
  }),
  6676: ok((h) => ({ afterHit: (x) => { if (h.foe.alive && h.foe.share() < h.v('ExecuteThreshold')) h.sim.lose({ ...x, type: 'true', label: 'The Collector', kind: 'proc' }, h.foe.hp + h.foe.shieldAgainst('true')); } })),
  3742: assumed('Fully charged at the start of the fight.', 'Potpuno napunjen na početku borbe.', (h) => {
    let charged = true;
    return { onHit: (s) => { if (!charged || s.viaAbility) return; charged = false; h.sim.hurt({ src: s.src, dst: s.dst, type: 'physical', amount: h.c('MaxDamageCalc'), label: "Dead Man's Plate", kind: 'proc', cast: s.cast }); } };
  }),
  3146: ok((h) => ({
    abilities: [{
      key: 'Hextech Gunblade', slot: null, castTime: 0, cooldown: h.v('Cooldown'), cost: 0, hostile: false, when: () => h.foe.untargetableUntil <= h.sim.t,
      run: () => { h.sim.hurt({ src: h.a, dst: h.foe, type: 'magic', amount: h.c('ActiveDamage'), label: 'Hextech Gunblade', kind: 'proc', cast: h.sim.newCast() }); },
    }],
  })),
  // Nothing more happens inside a one-on-one fight.
  3006: stats('', ''),
  3008: stats('Omnivamp from earlier takedowns is not counted.', 'Omnivamp od ranijih ubistava se ne računa.'),
  3009: stats('Slows are not simulated.', 'Usporenja se ne simuliraju.'),
  3158: stats('Only affects summoner spells.', 'Utiče samo na summoner spellove.'),
  3046: stats('Only affects movement.', 'Utiče samo na kretanje.'),
  3085: stats('Extra bolts need more targets.', 'Dodatne strijele traže više meta.'),
  6694: stats('The slow is not simulated.', 'Usporenje se ne simulira.'),
  6696: stats('Works after a kill.', 'Radi nakon ubistva.'),
  6697: stats('Works after a kill; earlier kills are not counted.', 'Radi nakon ubistva; ranija ubistva se ne računaju.'),
  3142: stats('Only affects movement.', 'Utiče samo na kretanje.'),
  3109: stats('Needs an ally.', 'Treba saveznika.'),
  // Known gaps.
  3026: no('The revive is not simulated.', 'Oživljavanje se ne simulira.'),
  2523: no('How the bonus grows with distance is not in the data.', 'Kako bonus raste sa udaljenošću nije u podacima.'),
  2517: no('The game data gives two formulas for the Ability Haste and does not name them.', 'Podaci igre daju dvije formule za Ability Haste i ne imenuju ih.'),
  2525: no('Lifeline of this item is not simulated.', 'Lifeline ovog itema se ne simulira.'),
  2510: no('The extra on-hit strike is not simulated.', 'Dodatni on-hit udarac se ne simulira.'),
  4401: no('The magic resist stacks are not simulated.', 'Stackovi magic resista se ne simuliraju.'),
  3004: no('The mana formula is not readable in the data.', 'Formula za manu nije čitljiva u podacima.'),
  3139: no('The active is not simulated.', 'Aktivna se ne simulira.'),
  3190: no('The active is not simulated.', 'Aktivna se ne simulira.'),
  3179: no('Needs time out of sight.', 'Traži vrijeme van vidokruga.'),
  3050: no('The storm is not simulated.', 'Oluja se ne simulira.'),
};

