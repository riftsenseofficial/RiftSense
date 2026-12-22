import { adaptiveType, addForce, type Actor, type HitKind } from './engine.ts';
import type { EffectDef } from './items.ts';
import { text } from './types.ts';

const ok = (make: EffectDef['make'], note?: EffectDef['note']): EffectDef => ({ trust: 'verified', make, note });
const assumed = (en: string, sr: string, make: EffectDef['make']): EffectDef => ({ trust: 'assumed', note: text(en, sr), make });
const stats = (en: string, sr: string): EffectDef => ({ trust: 'verified', note: text(en, sr) });
const no = (en: string, sr: string): EffectDef => ({ trust: 'unsupported', note: text(en, sr) });

const strikes = (k: HitKind) => k === 'attack' || k === 'ability';
const legend = (a: Actor) => a.loadout.progress.legend;
const OUT = stats('Has no effect inside a fight.', 'Nema efekta unutar borbe.');

/** Every rune effect this model knows, by rune id. */
export const RUNES: Record<string, EffectDef> = {
  // -------------------------------------------------------------- keystones
  8005: ok((h) => {
    let n = 0;
    let last = -1e9;
    let readyAt = 0;
    let amplified = false;
    return {
      amp: (x) => (amplified && x.label !== 'Press the Attack' ? h.v('AmpPotencyMaxSelf') : 0),
      onAttack: (s) => {
        const { t } = h.sim;
        if (t < readyAt) return;
        n = t - last > h.v('TimeBetweenHits') ? 1 : n + 1;
        last = t;
        if (n < h.v('HitsRequired')) return;
        n = 0;
        readyAt = t + h.v('Cooldown');
        h.sim.hurt({ src: s.src, dst: s.dst, type: adaptiveType(h.a.live()), amount: h.scale(h.v('MinDamage'), h.v('MaxDamage')), label: 'Press the Attack', kind: 'proc', cast: s.cast });
        amplified = true;
      },
    };
  }),
  8008: assumed('The bonus damage starts with the first attack made at full stacks.', 'Dodatna šteta počinje sa prvim napadom na punim stackovima.', (h) => {
    let n = 0;
    let mark = 0;
    const per = () => h.v(h.a.ranged ? 'TTASPerStackRanged' : 'TTASPerStackMelee');
    // Out of time: one stack goes, then another every 0.3 seconds.
    const drop = (m: number) => { if (m !== mark || n === 0) return; n--; h.sim.after(0.3, () => drop(m)); };
    return {
      add: (l) => { l.bonusAs += n * per(); },
      onAttack: (s) => {
        if (n >= h.v('MaxStacks')) h.sim.hurt({ src: s.src, dst: s.dst, type: adaptiveType(h.a.live()), amount: h.c('NoteDamage'), label: 'Lethal Tempo', kind: 'proc', cast: s.cast });
        n = Math.min(h.v('MaxStacks'), n + 1);
        const m = ++mark;
        h.sim.after(h.v('Duration'), () => drop(m));
      },
    };
  }),
  8010: ok((h) => {
    let n = 0;
    let until = -1;
    const seen = new Map<number, number>();
    const now = () => (h.sim.t > until ? 0 : n);
    const max = h.v('MaxStacks');
    return {
      add: (l) => { const s = now(); if (s) addForce(l, s * h.scale(h.v('MinAdaptivePerStack'), h.v('MaxAdaptivePerStack'))); },
      afterHit: (x, dealt) => {
        if (x.kind === 'pet') return;
        if (now() >= max) h.a.heal(dealt * h.v(h.a.ranged ? 'RangedHealingPercent' : 'HealingPercent'), 'Conqueror');
        if (!strikes(x.kind) && x.kind !== 'dot') return;
        if (h.sim.t - (seen.get(x.cast) ?? -1e9) >= h.v('TimeUntilNextStackFromSameSpell')) {
          seen.set(x.cast, h.sim.t);
          n = Math.min(max, now() + (x.kind === 'attack' && h.a.ranged ? 1 : 2));
        }
        until = h.sim.t + h.v('BuffDuration');
      },
    };
  }),
  9923: assumed('Starts with the first attack and lasts three attacks; attack resets do not add more.', 'Počinje sa prvim napadom i traje tri napada; resetovanje napada ne dodaje nove.', (h) => {
    let left = h.v('NumHits');
    let last = -1;
    const on = () => left > 0 && (last < 0 || h.sim.t - last <= h.v('Duration') + 1);
    return {
      add: (l) => { if (on()) { l.bonusAs += h.v(h.a.ranged ? 'ASBoostRanged' : 'ASBoost'); l.asCap = Infinity; } },
      onAttack: (s) => {
        if (!on()) return;
        last = h.sim.t;
        h.sim.hurt({ src: s.src, dst: s.dst, type: 'true', amount: h.c('BonusDamage'), label: 'Hail of Blades', kind: 'onhit', cast: s.cast });
        if (--left === 0) h.sim.after(h.v('Cooldown'), () => { left = h.v('NumHits'); last = -1; });
      },
    };
  }),
  8112: ok((h) => {
    let hits: { t: number; cast: number }[] = [];
    let readyAt = 0;
    return {
      afterHit: (x) => {
        const { t } = h.sim;
        if (!strikes(x.kind) || t < readyAt) return;
        hits = hits.filter((e) => t - e.t <= h.v('WindowDuration') && e.cast !== x.cast);
        hits.push({ t, cast: x.cast });
        if (hits.length < 3) return;
        hits = [];
        readyAt = t + h.v('Cooldown');
        h.sim.hurt({ src: h.a, dst: h.foe, type: adaptiveType(h.a.live()), amount: h.c('TotalDamage'), label: 'Electrocute', kind: 'proc', cast: x.cast });
      },
    };
  }),
  8128: ok((h) => {
    let readyAt = 0;
    return {
      afterHit: (x) => {
        if (h.sim.t < readyAt || !h.foe.alive || h.foe.share() >= h.v('HarvestThreshold')) return;
        readyAt = h.sim.t + h.v('Cooldown');
        h.sim.hurt({ src: h.a, dst: h.foe, type: adaptiveType(h.a.live()), amount: h.c('TotalDamage') + h.a.loadout.progress.darkHarvestSouls * h.v('DamagePerSoulEssence'), label: 'Dark Harvest', kind: 'proc', cast: x.cast });
      },
    };
  }),
  8021: assumed('The first attack is charged; the recharge rate is not in the game data, so it fires once.', 'Prvi napad je napunjen; brzina punjenja nije u podacima igre, pa se aktivira jednom.', (h) => {
    let charged = true;
    return { onAttack: () => { if (!charged) return; charged = false; h.a.heal(h.c('HealAmount'), 'Fleet Footwork'); } };
  }),
  8437: ok((h) => {
    let readyAt = h.v('TriggerTime');
    return {
      onAttack: (s) => {
        if (h.sim.t < readyAt) return;
        readyAt = h.sim.t + h.v('TriggerTime');
        h.sim.hurt({ src: s.src, dst: s.dst, type: 'magic', amount: h.c('DamageCalc'), label: 'Grasp of the Undying', kind: 'proc', cast: s.cast });
        h.a.heal(h.c('HealCalc'), 'Grasp of the Undying');
      },
    };
  }, text('Health from earlier procs in the match is not counted.', 'Health od ranijih aktivacija u meču se ne računa.')),
  8439: ok((h) => {
    let until = -1;
    let readyAt = 0;
    return {
      late: (l) => {
        if (h.sim.t > until) return;
        const cap = h.scale(h.v('BonusResistMin'), h.v('BonusResistMax'));
        l.bonusArmor += Math.min(cap, h.v('FlatResists') + l.bonusArmor * h.v('PercentBonusResist'));
        l.bonusMr += Math.min(cap, h.v('FlatResists') + l.bonusMr * h.v('PercentBonusResist'));
      },
      onControl: () => {
        if (h.sim.t < readyAt) return;
        readyAt = h.sim.t + h.v('Cooldown');
        until = h.sim.t + h.v('DelayBeforeBurst');
        h.sim.after(h.v('DelayBeforeBurst'), () => { h.sim.hurt({ src: h.a, dst: h.foe, type: 'magic', amount: h.c('DamageCalc'), label: 'Aftershock', kind: 'proc', cast: 0 }); });
      },
    };
  }),
  8369: assumed('The attacker opens the fight, so First Strike is active for the first 3 seconds.', 'Napadač počinje borbu, pa je First Strike aktivan prve 3 sekunde.', (h) => ({
    amp: () => (h.a.side === 'A' && h.sim.t <= h.v('Duration') ? h.v('DamageAmp') : 0),
  })),
  8230: stats('Only affects movement.', 'Utiče samo na kretanje.'),
  8360: OUT,
  8351: stats('Lowers damage to allies, not in a duel.', 'Smanjuje štetu saveznicima, ne u duelu.'),
  8465: no('Not simulated.', 'Ne simulira se.'),
  8214: no('How long Aery needs to return is not in the data.', 'Koliko Aery treba da se vrati nije u podacima.'),
  8229: no('The comet can miss and its cooldown formula is not readable.', 'Kometa može promašiti, a formula cooldowna nije čitljiva.'),
  8992: no('Which abilities count as area damage is not in the data.', 'Koje sposobnosti se računaju kao šteta na području nije u podacima.'),
  // -------------------------------------------------------------- precision
  9104: ok((h) => ({ add: (l) => { l.bonusAs += h.v('AttackSpeedBase') + h.v('AttackSpeedPerStack') * h.v('MaxLegendStacks') * legend(h.a); } })),
  9105: ok((h) => ({ add: (l) => { l.basicHaste += h.v('HastePerStack') * h.v('MaxLegendStacks') * legend(h.a); } })),
  9103: ok((h) => ({ add: (l) => { l.lifesteal += (h.v('LifeStealPerStack') / 100) * h.v('MaxLegendStacks') * legend(h.a); if (legend(h.a) >= 1) l.bonusHp += h.v('BonusHealth'); } })),
  8014: ok((h) => ({ amp: () => (h.foe.share() < h.v('EnemyHealthPercentageThreshold') ? h.v('BonusPercentDamage') : 0) })),
  8017: ok((h) => ({ amp: () => (h.foe.share() > h.v('EnemyHealthPercentageThreshold') ? h.v('BonusPercentDamage') : 0) })),
  8299: assumed('Grows evenly between 60% and 30% health.', 'Raste ravnomjerno između 60% i 30% healtha.', (h) => ({
    amp: () => {
      const s = h.a.share();
      const from = h.v('HealthThresholdStart');
      if (s >= from) return 0;
      const k = Math.min(1, (from - s) / (from - h.v('HealthThresholdEnd')));
      return h.v('MinBonusDamagePercent') + (h.v('MaxBonusDamagePercent') - h.v('MinBonusDamagePercent')) * k;
    },
  })),
  9101: stats('Works on a kill.', 'Radi na ubistvo.'),
  9111: stats('Works on a takedown.', 'Radi na ubistvo ili asistenciju.'),
  8009: no('The mana formula is not readable in the data.', 'Formula za manu nije čitljiva u podacima.'),
  // -------------------------------------------------------------- domination
  8126: assumed('Counts stuns, fears and suppression. Slows are not simulated.', 'Računa stun, strah i suppression. Usporenja se ne simuliraju.', (h) => {
    let readyAt = 0;
    return {
      afterHit: (x) => {
        if (h.sim.t < readyAt || h.foe.impairedUntil <= h.sim.t) return;
        readyAt = h.sim.t + h.v('Cooldown');
        h.sim.hurt({ src: h.a, dst: h.foe, type: 'true', amount: h.c('DamageCalc'), label: 'Cheap Shot', kind: 'proc', cast: x.cast });
      },
    };
  }),
  8139: ok((h) => {
    let readyAt = 0;
    return { afterHit: () => { if (h.sim.t < readyAt) return; readyAt = h.sim.t + h.v('Cooldown'); h.a.heal(h.c('HealCalc'), 'Taste of Blood'); } };
  }),
  8143: ok((h) => {
    let readyAt = 0;
    return {
      afterHit: (x) => {
        if (!strikes(x.kind) || h.sim.t < readyAt || h.sim.t - h.a.dashedAt > h.v('ArmedDuration')) return;
        readyAt = h.sim.t + h.v('Cooldown');
        h.sim.hurt({ src: h.a, dst: h.foe, type: 'true', amount: h.c('BaseDamage'), label: 'Sudden Impact', kind: 'proc', cast: x.cast });
      },
    };
  }),
  8106: ok((h) => ({ add: (l) => { l.ultHaste += h.v('StartingUltAH'); } }), text('Bounty Hunter stacks are not counted.', 'Bounty Hunter stackovi se ne računaju.')),
  8105: OUT, 8135: OUT, 8137: OUT, 8140: OUT, 8141: OUT,
  // -------------------------------------------------------------- sorcery
  8210: ok((h) => ({ add: (l) => { for (const [lvl, v] of [['LevelToTurnOn', 'HasteBonus1'], ['LevelToTurnOn2', 'HasteBonus2']]) if (h.a.loadout.level >= h.v(lvl)) l.haste += h.v(v) * 100; } })),
  8233: ok((h) => ({ add: (l) => { if (h.a.hp <= 0 || h.a.hp > h.v('HealthPercent') * (l.baseHp + l.bonusHp)) addForce(l, h.scale(h.v('MinAdaptive'), h.v('MaxAdaptive'))); } })),
  8236: ok((h) => ({ add: (l) => { const n = Math.floor(h.a.loadout.progress.minute / h.v('UpdateAfterMinutes')); addForce(l, (h.v('AdaptiveAP') * n * (n + 1)) / 2); } })),
  8237: ok((h) => {
    let readyAt = 0;
    return {
      afterHit: (x) => {
        if (x.kind !== 'ability' || h.sim.t < readyAt) return;
        readyAt = h.sim.t + h.v('BurnlockoutDuration');
        h.sim.after(h.v('DotDuration'), () => { h.sim.hurt({ src: h.a, dst: h.foe, type: 'magic', amount: h.c('DamageCalc'), label: 'Scorch', kind: 'proc', cast: x.cast }); });
      },
    };
  }),
  8232: stats('Only in the river; the fight is not placed on the map.', 'Samo u rijeci; borba nema mjesto na mapi.'),
  8234: stats('Only affects movement.', 'Utiče samo na kretanje.'),
  8275: stats('Only affects movement.', 'Utiče samo na kretanje.'),
  8226: no('Mana is not tracked across the match.', 'Mana se ne prati kroz meč.'),
  8224: no('Which ultimates count as area damage is not in the data.', 'Koji ultimati se računaju kao šteta na području nije u podacima.'),
  // -------------------------------------------------------------- resolve
  8429: ok((h) => ({
    late: (l) => {
      if (h.a.loadout.progress.minute < h.v('MinutesRequired')) return;
      l.bonusArmor += h.v('ArmorBase');
      l.bonusMr += h.v('MRBase');
      l.bonusArmor += (l.baseArmor + l.bonusArmor) * h.v('ExtraResist');
      l.bonusMr += (l.baseMr + l.bonusMr) * h.v('ExtraResist');
    },
  })),
  8444: assumed('Heals in ten equal parts; the missing health is read when the damage lands.', 'Liječi u deset jednakih dijelova; izgubljeni health se čita kada šteta stigne.', (h) => {
    let until = -1;
    let per = 0;
    let running = false;
    const n = h.v('RegenSeconds');
    const tick = () => { if (h.sim.t > until + 1e-9) { running = false; return; } h.a.heal(per, 'Second Wind'); h.sim.after(1, tick); };
    return {
      afterTaken: () => {
        per = ((h.a.maxHp() - h.a.hp) * h.v('RegenPercentMax') + h.v('RegenFlat')) / n;
        until = h.sim.t + n;
        if (!running) { running = true; h.sim.after(1, tick); }
      },
    };
  }),
  8473: assumed('The block is taken off after armor and magic resist.', 'Blok se oduzima nakon armora i magic resista.', (h) => {
    let left = 0;
    let until = -1;
    let readyAt = 0;
    let cast = -1;
    return {
      block: (x) => {
        if (!strikes(x.kind) || left <= 0 || h.sim.t > until || x.cast === cast) return 0;
        left--;
        cast = x.cast;
        return h.c('BlockCalc');
      },
      afterTaken: (x) => {
        if (h.sim.t < readyAt) return;
        readyAt = h.sim.t + h.v('Cooldown');
        left = h.v('BlockCount');
        until = h.sim.t + h.v('BlockDuration');
        cast = x.cast;
      },
    };
  }),
  8453: ok((h) => ({ add: (l) => { l.healAmp += h.v('HealShieldPower'); if (h.a.hp > 0 && h.a.hp < (h.v('HealthCutOff') / 100) * (l.baseHp + l.bonusHp)) l.healAmp += h.v('ExtraAmp') / 100; } })),
  8463: ok((h) => {
    let readyAt = 0;
    return { onControl: () => { if (h.sim.t < readyAt) return; readyAt = h.sim.t + h.v('Cooldown'); h.a.heal(h.c('BaseHeal'), 'Font of Life'); } };
  }),
  8242: ok((h) => ({ add: (l) => { if (h.sim.t <= h.a.impairedUntil + h.v('Duration') && h.a.impairedUntil >= 0) { const r = h.scale(h.v('ResistMin'), h.v('ResistMax')); l.bonusArmor += r; l.bonusMr += r; } } })),
  8446: OUT,
  8401: no('Not simulated.', 'Ne simulira se.'),
  8451: no('Health collected during the match is not known.', 'Health skupljen tokom meča nije poznat.'),
  // -------------------------------------------------------------- inspiration
  8306: OUT, 8304: OUT, 8321: OUT, 8345: OUT, 8352: OUT, 8410: OUT, 8313: OUT,
  8347: no('Item Haste is not applied to item cooldowns.', 'Item Haste se ne primjenjuje na cooldowne itema.'),
  8316: no('The force at 5 and 10 stacks is not named in the data.', 'Bonus na 5 i 10 stackova nije imenovan u podacima.'),
  // -------------------------------------------------------------- shards
  5001: stats('', ''), 5005: stats('', ''), 5007: stats('', ''), 5008: stats('', ''), 5010: stats('Only affects movement.', 'Utiče samo na kretanje.'), 5011: stats('', ''), 5013: stats('', ''),
};
