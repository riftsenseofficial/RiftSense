import { type Ability, type Actor, type Effect, type Helper, type HitKind, type Sim } from './engine.ts';
import { mechanicOk } from './coverage.ts';
import { Unsupported, withHaste } from './formula.ts';
import { text, type PatchData, type Slot, type Trust, type Text } from './types.ts';

/**
 * Champion kits. Numbers always come from the patch data; this file only holds the rules
 * (what happens when), taken from the game's own descriptions.
 */
type Part = 'P' | Slot;
export interface KitMechanic { part: Part; spells: string[]; trust: Trust; note?: Text }
interface Kit {
  mechanics: KitMechanic[];
  /** Abilities are used in this order when several are ready. */
  order: string[];
  parts: Partial<Record<Part, (k: K) => { effect?: Omit<Effect, 'id'>; abilities?: Ability[] } | null>>;
  forms?: { id: string; name: string }[];
}
interface K extends Helper {
  p: PatchData;
  /** Rank of the ability of this part (1 for a passive). */
  rank: number;
  /** Same helper for another spell of the kit. */
  spell: (name: string, rank?: number) => K;
  cd: number; cost: number;
  hit: (type: 'physical' | 'magic' | 'true', amount: number, label: string, cast: number, more?: { kind?: HitKind; ult?: boolean }) => number;
}

const m = (part: Part, spells: string | string[], trust: Trust, en?: string, sr?: string): KitMechanic => ({ part, spells: Array.isArray(spells) ? spells : [spells], trust, note: en ? text(en, sr!) : undefined });
const active = (k: K, slot: Slot, o: Partial<Ability> & Pick<Ability, 'run'>): Ability => ({ key: slot, slot, castTime: 0, cooldown: k.cd, cost: k.cost, hostile: true, ...o });
/** Extra time during which the enemy cannot be the target of an ability that waits for it. */
const reachable = (k: K) => k.foe.untargetableUntil <= k.sim.t;

const nocturne: Kit = {
  order: ['R', 'E', 'W', 'Q'],
  mechanics: [
    m('P', 'NocturneP', 'verified'),
    m('Q', 'NocturneDuskbringer', 'assumed', 'Nocturne stays on the trail for its whole duration.', 'Nocturne ostaje na tragu cijelo vrijeme trajanja.'),
    m('W', 'NocturneShroudofDarkness', 'assumed', 'Used on cooldown when the enemy has abilities to block. The passive attack speed always counts.', 'Koristi se čim je spreman ako protivnik ima sposobnosti za blokiranje. Pasivni attack speed uvijek važi.'),
    m('E', 'NocturneUnspeakableHorror', 'assumed', 'The tether is never broken; four equal ticks over 2 seconds, then the fear.', 'Veza se nikad ne prekida; četiri jednaka udara kroz 2 sekunde, pa strah.'),
    m('R', 'NocturneParanoia', 'assumed', 'Opens the fight; the flight time is not counted.', 'Otvara borbu; vrijeme leta se ne računa.'),
  ],
  parts: {
    P: (k) => {
      let readyAt = 0;
      let big = false;
      return { effect: {
        onSwing: (s) => {
          big = k.sim.t >= readyAt;
          if (big) { readyAt = k.sim.t + k.v('Cooldown'); s.normal *= k.v('TotalDamageNoCritADRatio'); s.crit *= k.v('TotalDamageCritADRatio'); } else readyAt -= k.v('AAChampMonsterCDR');
        },
        onAttack: (s) => { if (big && !s.viaAbility) { big = false; k.a.heal(k.c('TotalHealing'), 'Umbra Blades'); } },
      } };
    },
    Q: (k) => {
      let until = -1;
      return {
        effect: { add: (l) => { if (k.sim.t <= until) l.bonusAd += k.v('BonusTrailAD'); } },
        abilities: [active(k, 'Q', { castTime: 0.25, run: (blocked) => { if (!blocked) k.hit('physical', k.c('TotalDamage'), 'Duskbringer', k.sim.newCast()); until = k.sim.t + k.v('TrailDuration'); } })],
      };
    },
    W: (k) => {
      let until = -1;
      return {
        effect: {
          add: (l) => { l.bonusAs += (k.v('ActiveAS') / 100) * (k.sim.t <= until ? 2 : 1); },
          onBlockedAbility: () => { until = k.sim.t + k.v('DoubleASDuration'); },
        },
        abilities: [active(k, 'W', {
          hostile: false, when: () => k.foe.fights && k.foe.abilities.some((x) => x.hostile),
          run: () => { k.a.spellShieldUntil = Math.max(k.a.spellShieldUntil, k.sim.t + k.v('ShieldDuration')); },
        })],
      };
    },
    E: (k) => ({ abilities: [active(k, 'E', {
      run: (blocked) => {
        if (blocked) return;
        const cast = k.sim.newCast();
        const n = 4;
        const step = k.v('LeashDuration') / n;
        k.sim.every(step, n, (i) => {
          if (!k.a.alive) return;
          k.hit('magic', k.c('TotalDamage') / n, 'Unspeakable Horror', cast);
          if (i === n) k.sim.control(k.a, k.foe, k.v('CCDuration'), 'Unspeakable Horror');
        });
      },
    })] }),
    R: (k) => ({ abilities: [active(k, 'R', { castTime: 0.25, run: (blocked) => { k.a.dashedAt = k.sim.t; if (!blocked) k.hit('physical', k.c('Damage'), 'Paranoia', k.sim.newCast(), { ult: true }); } })] }),
  },
};

const volibear: Kit = {
  order: ['R', 'E', 'W', 'Q'],
  mechanics: [
    m('P', 'VolibearP', 'verified'),
    m('Q', 'VolibearQ', 'verified', 'The bonus part cannot critically strike.', 'Dodatni dio ne može kritično udariti.'),
    m('W', 'VolibearW', 'verified'),
    m('E', 'VolibearE', 'assumed', 'The enemy and Volibear are both inside the lightning, which lands after 2 seconds.', 'Protivnik i Volibear su u munji, koja udara nakon 2 sekunde.'),
    m('R', 'VolibearR', 'assumed', 'The full hit under Volibear; the time in the air is not in the data and is not counted.', 'Puni udarac ispod Volibeara; vrijeme u zraku nije u podacima i ne računa se.'),
  ],
  parts: {
    P: (k) => {
      let n = 0;
      let until = -1;
      let cast = -1;
      const now = () => (k.sim.t > until ? 0 : n);
      // The ability power part is so small that it is read once per hit instead of inside the stats.
      let per = k.v('PAttackSpeed');
      return { effect: {
        add: (l) => { l.bonusAs += now() * per; },
        afterHit: (x) => {
          if (x.kind !== 'attack' && x.kind !== 'ability') return;
          per = k.c('AttackSpeedCalc');
          if (x.cast !== cast) n = Math.min(k.v('BounceCounterMax'), now() + 1);
          cast = x.cast;
          until = k.sim.t + k.v('BuffDuration');
        },
        onAttack: (s) => { if (now() >= k.v('BounceCounterMax') && !s.viaAbility) k.hit('magic', k.c('ChainLightningDamage'), 'The Relentless Storm', s.cast, { kind: 'onhit' }); },
      } };
    },
    Q: (k) => {
      let until = -1;
      return {
        effect: { onSwing: (s) => {
          if (k.sim.t > until) return;
          until = -1;
          s.flat += k.v('BaseDamage') + k.v('BonusADRatio') * k.a.live().bonusAd;
          k.sim.control(k.a, k.foe, k.v('StunDuration'), 'Thundering Smash');
        } },
        abilities: [active(k, 'Q', { hostile: false, when: () => reachable(k), run: () => { until = k.sim.t + k.v('Duration'); k.a.nextAttack = k.sim.t; } })],
      };
    },
    W: (k) => {
      let markedUntil = -1;
      return { abilities: [active(k, 'W', {
        castTime: 0.25,
        run: (blocked) => {
          if (blocked) return;
          const cast = k.sim.newCast();
          const second = k.sim.t <= markedUntil;
          k.hit('physical', k.c(second ? 'EmpoweredDamage' : 'TotalDamage'), 'Frenzied Maul', cast);
          k.sim.onHits(k.a, k.foe, cast, 1, false);
          if (second) k.a.heal(k.v('BaseHeal') + k.v('HealPercent') * (k.a.maxHp() - k.a.hp), 'Frenzied Maul');
          markedUntil = second ? -1 : k.sim.t + k.v('MarkDuration');
        },
      })] };
    },
    E: (k) => ({ abilities: [active(k, 'E', {
      castTime: 0.25,
      run: (blocked) => {
        const cast = k.sim.newCast();
        k.sim.after(2, () => {
          if (!blocked) k.hit('magic', k.c('TotalDamageTooltip') + k.v('PercentDamage') * k.foe.maxHp(), 'Sky Splitter', cast);
          k.a.shield(k.c('ShieldValue'), k.v('ShieldDuration'), 'Sky Splitter');
        });
      },
    })] }),
    R: (k) => {
      let until = -1;
      return {
        effect: { add: (l) => { if (k.sim.t < until) l.bonusHp += k.v('HealthAmount'); } },
        abilities: [active(k, 'R', { run: (blocked) => {
          k.a.dashedAt = k.sim.t;
          until = k.sim.t + k.v('TransformDuration');
          k.a.hp += k.v('HealthAmount');
          k.sim.at(until, () => { k.a.hp = Math.min(k.a.hp, k.a.maxHp()); });
          if (!blocked) k.hit('physical', k.c('SweetSpotDamageTooltip'), 'Stormbringer', k.sim.newCast(), { ult: true });
        } })],
      };
    },
  },
};

const kayn: Kit = {
  order: ['Q', 'W', 'R'],
  forms: [{ id: 'base', name: 'Kayn' }, { id: 'rhaast', name: 'Rhaast' }, { id: 'shadow', name: 'Shadow Assassin' }],
  mechanics: [
    m('P', 'KaynPassive', 'assumed', 'Rhaast heals from every ability hit. The Shadow Assassin bonus counts for the first 3 seconds and is reduced by magic resist.', 'Rhaast se liječi od svakog udarca sposobnošću. Bonus Shadow Assassina važi prve 3 sekunde i umanjuje ga magic resist.'),
    m('Q', 'KaynQ', 'assumed', 'Both parts hit, one right after the other.', 'Oba dijela pogađaju, jedan odmah za drugim.'),
    m('W', 'KaynW', 'assumed', 'Always hits. All forms use the same damage formula.', 'Uvijek pogađa. Svi oblici koriste istu formulu štete.'),
    m('E', 'KaynE', 'unsupported', 'Walking through walls and its healing are not simulated.', 'Prolazak kroz zidove i liječenje se ne simuliraju.'),
    m('R', 'KaynR', 'assumed', 'Leaves the enemy after the shortest possible time.', 'Izlazi iz protivnika nakon najkraćeg mogućeg vremena.'),
  ],
  parts: {
    P: (k) => {
      const form = k.a.loadout.form ?? 'base';
      return { effect: {
        afterHit: (x, dealt) => {
          if (form === 'rhaast' && (x.kind === 'ability' || x.kind === 'dot')) k.a.heal(dealt * k.c('KaynSlayerHealing'), 'The Darkin Scythe');
          if (form === 'shadow' && x.type !== 'true' && x.label !== 'The Darkin Scythe' && k.sim.t <= k.v('PAmpDurationAss')) k.hit('magic', dealt * k.c('KaynAssBonusDamage'), 'The Darkin Scythe', x.cast, { kind: 'proc' });
        },
      } };
    },
    Q: (k) => ({ abilities: [active(k, 'Q', {
      castTime: 0.15,
      run: (blocked) => {
        k.a.dashedAt = k.sim.t;
        if (blocked) return;
        const cast = k.sim.newCast();
        const damage = () => ((k.a.loadout.form === 'rhaast') ? k.c('DarkinFlatDamage') + k.c('DarkinPercentDamage') * k.foe.maxHp() : k.c('TotalDamage'));
        k.hit('physical', damage(), 'Reaping Slash', cast);
        k.hit('physical', damage(), 'Reaping Slash', cast);
      },
    })] }),
    W: (k) => ({ abilities: [active(k, 'W', {
      castTime: k.p.kits.Kayn.spells[k.a.loadout.form === 'shadow' ? 'KaynAssW' : 'KaynW'].castTime ?? 0,
      run: (blocked) => {
        if (blocked) return;
        k.hit('physical', k.c('TotalDamage'), "Blade's Reach", k.sim.newCast());
        if (k.a.loadout.form === 'rhaast') k.sim.control(k.a, k.foe, k.v('KnockupDuration'), "Blade's Reach", false);
      },
    })] }),
    R: (k) => ({ abilities: [active(k, 'R', {
      castTime: 0.1, when: () => k.a.out.damage > 0,
      run: (blocked) => {
        if (blocked) return;
        const wait = k.v('MinimumInfestTime');
        k.a.untargetableUntil = k.sim.t + wait;
        k.a.busyUntil = k.sim.t + wait;
        k.a.dashedAt = k.sim.t + wait;
        const cast = k.sim.newCast();
        k.sim.after(wait, () => {
          if (!k.a.alive) return;
          if (k.a.loadout.form === 'rhaast') {
            const amount = k.c('SlayerDamage') * k.foe.maxHp();
            k.hit('physical', amount, 'Umbral Trespass', cast, { ult: true });
            k.a.heal(amount * k.v('SlayerHealPercent'), 'Umbral Trespass');
          } else k.hit('physical', k.c('Damage'), 'Umbral Trespass', cast, { ult: true });
        });
      },
    })] }),
  },
};

const masterYi: Kit = {
  order: ['R', 'E', 'Q'],
  mechanics: [
    m('P', 'MasterYiPassive', 'verified'),
    m('Q', 'AlphaStrike', 'assumed', 'All four strikes hit the same target, 0.231 seconds apart (the time is from the wiki, not the game files).', 'Sva četiri udarca pogađaju istu metu, na 0.231 sekunde (vrijeme je sa wikija, ne iz fajlova igre).'),
    m('W', 'Meditate', 'unsupported', 'Not used by the simulator: it stops his attacks.', 'Simulator ga ne koristi: zaustavlja njegove napade.'),
    m('E', 'WujuStyle', 'verified'),
    m('R', 'Highlander', 'verified', 'Used at the start of the fight.', 'Koristi se na početku borbe.'),
  ],
  parts: {
    P: (k) => {
      let n = 0;
      let last = -1e9;
      let second = false;
      return { effect: { onAttack: (s) => {
        if (second || s.viaAbility) return;
        if (k.sim.t - last > k.v('StackDuration')) n = 0;
        last = k.sim.t;
        if (++n < k.v('AttackCount')) return;
        n = 0;
        second = true;
        k.sim.attack(k.a, k.foe, k.c('TotalDamage') / k.a.ad(), 'Double Strike');
        second = false;
      } } };
    },
    Q: (k) => ({
      effect: { onAttack: (s) => { if (!s.viaAbility) k.a.hurry('Q', k.v('BasicAttackCDR')); } },
      abilities: [active(k, 'Q', {
        run: (blocked) => {
          const n = k.v('AlphaStrikeBounces');
          const step = 0.231;
          k.a.untargetableUntil = k.sim.t + step * n;
          k.a.busyUntil = k.sim.t + step * n;
          k.a.dashedAt = k.sim.t + step * n;
          for (const e of k.a.effects) e.onPause?.(step * n);
          const cast = k.sim.newCast();
          if (!blocked) k.sim.every(step, n, (i) => {
            if (!k.a.alive) return;
            const share = i === 1 ? 1 : k.v('SubsequentHitMultiplier');
            const crit = k.sim.rollCrit(k.a);
            k.hit('physical', (k.c('TotalDamage') + crit * k.c('CritBonus')) * share, 'Alpha Strike', cast);
            k.sim.onHits(k.a, k.foe, cast, share * k.v('BaseOnHitMultiplier'), false);
          });
        },
      })],
    }),
    E: (k) => {
      let until = -1;
      return {
        effect: {
          onHit: (s, share) => { if (k.sim.t <= until) k.hit('true', k.c('TotalDamage') * share, 'Wuju Style', s.cast, { kind: 'onhit' }); },
          onPause: (x) => { if (k.sim.t <= until) until += x; },
        },
        abilities: [active(k, 'E', { hostile: false, when: () => reachable(k), run: () => { until = k.sim.t + k.v('Duration'); } })],
      };
    },
    R: (k) => {
      let until = -1;
      return {
        effect: { add: (l) => { if (k.sim.t <= until) l.bonusAs += k.v('RASBonus') / 100; }, onPause: (x) => { if (k.sim.t <= until) until += x; } },
        abilities: [active(k, 'R', { hostile: false, run: () => { until = k.sim.t + k.v('RDuration'); } })],
      };
    },
  },
};

const naafiri: Kit = {
  order: ['W', 'R', 'Q2', 'Q', 'E'],
  mechanics: [
    m('P', 'NaafiriP', 'assumed', 'All packmates are alive, attack from the start and never die.', 'Cijeli čopor je živ, napada od početka i nikad ne gine.'),
    m('Q', 'NaafiriQ', 'assumed', 'Both daggers hit. The second one grows evenly with missing health.', 'Oba bodeža pogađaju. Drugi raste ravnomjerno sa izgubljenim healthom.'),
    m('W', 'NaafiriR', 'verified'),
    m('E', 'NaafiriE', 'assumed', 'Both parts hit at the end of the dash.', 'Oba dijela pogađaju na kraju skoka.'),
    m('R', 'NaafiriW', 'assumed', 'The armor reduction in the data has no description, so it is not applied.', 'Smanjenje armora iz podataka nema opis, pa se ne primjenjuje.'),
  ],
  parts: {
    P: (k) => {
      let frenzyUntil = -1;
      return { effect: {
        start: () => {
          const every = 1 / k.v('PackmateBaseAS');
          const bite = () => {
            if (!k.a.alive) return;
            if (reachable(k)) k.hit('physical', packSize(k) * k.c('PackmateTotalDamage') * (k.sim.t <= frenzyUntil ? k.v('PackmateFrenzyDamageMult') : 1), 'Packmates', 0, { kind: 'pet' });
            k.sim.after(every, bite);
          };
          k.sim.after(every, bite);
        },
        onCast: (_key, slot) => { if (slot) frenzyUntil = k.sim.t + k.v('PackmateFrenzyDuration'); },
      } };
    },
    Q: (k) => {
      let bleedTotal = 0;
      let ticksLeft = 0;
      let run = 0;
      let recastFrom = -1;
      let recastUntil = -1;
      const second: Ability = active(k, 'Q', {
        key: 'Q2', castTime: 0.25, cooldown: 0, cost: 0, when: () => k.sim.t >= recastFrom && k.sim.t <= recastUntil,
        run: (blocked) => {
          recastUntil = -1;
          if (blocked) return;
          const cast = k.sim.newCast();
          if (ticksLeft > 0) {
            const rest = bleedTotal * (ticksLeft / (k.v('BleedDuration') / k.v('BleedInterval')));
            ticksLeft = 0;
            run++;
            const missing = 1 - k.foe.share();
            const min = k.c('TotalMinDamageSecondCast');
            k.hit('physical', rest + min + (k.c('TotalMaxDamageSecondCast') - min) * missing, 'Darkin Daggers', cast);
            k.a.heal(k.c('TotalHealSecondCast'), 'Darkin Daggers');
          }
        },
      });
      return { abilities: [second, active(k, 'Q', {
        castTime: 0.25,
        run: (blocked) => {
          if (blocked) return;
          const cast = k.sim.newCast();
          recastFrom = k.sim.t + k.v('RecastLockout');
          recastUntil = k.sim.t + k.v('RecastWindow');
          k.hit('physical', k.c('TotalDamageFirstCast'), 'Darkin Daggers', cast);
          bleedTotal = k.c('TotalBleedDamage');
          const n = Math.round(k.v('BleedDuration') / k.v('BleedInterval'));
          ticksLeft = n;
          const mine = ++run;
          k.sim.every(k.v('BleedInterval'), n, () => { if (mine !== run) return; ticksLeft--; k.hit('physical', bleedTotal / n, 'Darkin Daggers (bleed)', cast, { kind: 'dot' }); });
        },
      })] };
    },
    W: (k) => ({
      effect: { late: (l) => { if (k.sim.t <= k.a.packUntil) l.bonusAd += (l.baseAd + l.bonusAd) * k.v('NaafiriADPercentBoost'); } },
      abilities: [active(k, 'W', {
        castTime: 0.75, hostile: false, when: () => reachable(k),
        begin: () => { k.a.untargetableUntil = k.sim.t + k.v('UntargetableDuration'); },
        run: () => { k.a.packUntil = k.sim.t + k.v('Duration'); k.a.packExtra = k.v('PackmatesToAdd'); },
      })],
    }),
    E: (k) => ({ abilities: [active(k, 'E', {
      castTime: k.v('DashDistance') / k.v('DashSpeed'),
      run: (blocked) => {
        k.a.dashedAt = k.sim.t;
        if (blocked) return;
        const cast = k.sim.newCast();
        k.hit('physical', k.c('TotalDamageFirstSlash'), 'Eviscerate', cast);
        k.hit('physical', k.c('TotalDamageSecondSlash'), 'Eviscerate', cast);
      },
    })] }),
    R: (k) => ({ abilities: [active(k, 'R', {
      castTime: k.p.kits.Naafiri.spells.NaafiriW.channel ?? 0,
      run: (blocked) => {
        k.a.dashedAt = k.sim.t;
        if (blocked) return;
        const cast = k.sim.newCast();
        k.hit('physical', k.c('TotalDamage'), "Hounds' Pursuit", cast, { ult: true });
        k.hit('physical', packSize(k.spell('NaafiriP')) * k.c('PackmateDamage'), "Hounds' Pursuit", cast, { ult: true });
      },
    })] }),
  },
};
const packSize = (k: K) => k.c('PackmateCap') + (k.sim.t <= k.a.packUntil ? k.a.packExtra : 0);

const warwick: Kit = {
  order: ['R', 'W', 'E', 'Q'],
  mechanics: [
    m('P', 'WarwickP', 'verified'),
    m('Q', 'WarwickQ', 'assumed', 'The bite lands after 0.264 seconds (the time is from the wiki, not the game files).', 'Ugriz pogađa nakon 0.264 sekunde (vrijeme je sa wikija, ne iz fajlova igre).'),
    m('W', 'WarwickW', 'verified', 'Below 25% enemy health the bonus is tripled, as the description says.', 'Ispod 25% healtha protivnika bonus je trostruk, kako piše u opisu.'),
    m('E', 'WarwickE', 'assumed', 'Used only when the enemy fights back, for its whole duration.', 'Koristi se samo kada protivnik uzvraća, cijelo trajanje.'),
    m('R', 'WarwickR', 'assumed', 'Always hits; the flight time is not counted. Three strikes with on-hit effects over 1.5 seconds.', 'Uvijek pogađa; vrijeme leta se ne računa. Tri udarca sa on-hit efektima kroz 1.5 sekundi.'),
  ],
  parts: {
    P: (k) => ({ effect: { onHit: (s, share) => {
      const dealt = k.hit('magic', k.c('OnHitDamage') * share, 'Eternal Hunger', s.cast, { kind: 'onhit' });
      const own = k.a.share();
      if (own < k.v('EmpoweredHealingThreshold')) k.a.heal(dealt * k.v('EmpoweredHealingRatio'), 'Eternal Hunger');
      else if (own < k.v('HealingThreshold')) k.a.heal(dealt * k.v('HealingRatio'), 'Eternal Hunger');
    } } }),
    Q: (k) => ({ abilities: [active(k, 'Q', {
      castTime: 0.264,
      run: (blocked) => {
        k.a.dashedAt = k.sim.t;
        if (blocked) return;
        const cast = k.sim.newCast();
        const dealt = k.hit('magic', k.c('BaseBiteDamage') + (k.v('TargetPercentHPDamage') / 100) * k.foe.maxHp(), 'Jaws of the Beast', cast);
        k.a.heal((dealt * k.v('LifestealPercent')) / 100, 'Jaws of the Beast');
        k.sim.onHits(k.a, k.foe, cast, 1, false);
      },
    })] }),
    W: (k) => {
      let until = -1;
      return {
        effect: { add: (l) => {
          const s = k.foe.hp > 0 ? k.foe.hp / k.foe.maxHpNow : 1;
          if (s < k.v('SecondHPThreshold')) l.bonusAs += (3 * k.v('PassiveASBonus')) / 100;
          else if (s < k.v('FirstHPThreshold') || k.sim.t <= until) l.bonusAs += k.v('PassiveASBonus') / 100;
        } },
        abilities: [active(k, 'W', { castTime: 0.5, hostile: false, when: () => k.foe.share() >= k.v('FirstHPThreshold'), run: () => { until = k.sim.t + k.v('Duration'); } })],
      };
    },
    E: (k) => {
      let until = -1;
      return {
        effect: { taken: () => (k.sim.t <= until ? 1 - k.v('DRAmount') / 100 : 1) },
        abilities: [active(k, 'E', { hostile: false, when: () => k.foe.fights, run: () => {
          until = k.sim.t + k.v('DRDurationTooltipOnly');
          k.sim.after(k.v('DRDurationTooltipOnly'), () => { if (k.a.alive) k.sim.control(k.a, k.foe, k.v('FearDuration'), 'Primal Howl'); });
        } })],
      };
    },
    R: (k) => {
      let until = -1;
      return {
        effect: { afterHit: (_x, dealt) => { if (k.sim.t <= until + 1e-9) k.a.heal(dealt, 'Infinite Duress'); } },
        abilities: [active(k, 'R', {
          castTime: 0.1,
          run: (blocked) => {
            k.a.dashedAt = k.sim.t;
            if (blocked) return;
            const time = k.v('RDuration');
            until = k.sim.t + time;
            k.a.busyUntil = until;
            k.sim.control(k.a, k.foe, time, 'Infinite Duress', false);
            const cast = k.sim.newCast();
            k.sim.every(time / 3, 3, () => { k.hit('magic', k.c('DamageCumulative') / 3, 'Infinite Duress', cast, { ult: true }); k.sim.onHits(k.a, k.foe, cast, 1, false); });
          },
        })],
      };
    },
  },
};

/** An empowered next attack is used between two attacks, because it resets the attack timer. */
const afterAttack = (k: K) => reachable(k) && k.a.nextAttack > k.sim.t;

const jax: Kit = {
  order: ['R', 'E', 'W', 'Q'],
  mechanics: [
    m('P', 'JaxPassive', 'assumed', 'An attack counts for the ones after it.', 'Napad se računa tek za sljedeće napade.'),
    m('Q', 'JaxQ', 'assumed', 'Lands at once; the time of the leap is not counted.', 'Pogađa odmah; vrijeme skoka se ne računa.'),
    m('W', 'JaxW', 'assumed', 'Used between two attacks, and waits up to 10 seconds for the next attack or Leap Strike (the time is from the wiki, not the game files).', 'Koristi se između dva napada i čeka do 10 sekundi na sljedeći napad ili Leap Strike (vrijeme je sa wikija, ne iz fajlova igre).'),
    m('E', 'JaxE', 'assumed', 'Held for its whole duration. A dodged attack does nothing at all. The lower damage from area abilities is not counted.', 'Drži se cijelo trajanje. Izbjegnut napad ne radi ništa. Manja šteta od sposobnosti koje pogađaju oblast se ne računa.'),
    m('R', 'JaxR', 'assumed', 'One champion is hit. Only basic attacks count towards the bonus strike.', 'Pogođen je jedan šampion. Za dodatni udarac računaju se samo osnovni napadi.'),
  ],
  parts: {
    P: (k) => {
      let n = 0;
      let until = -1;
      const per = k.c('AttackSpeedPerStack');
      const now = () => Math.max(0, k.sim.t <= until ? n : n - Math.ceil((k.sim.t - until) / k.v('FallOffRate')));
      return { effect: {
        add: (l) => { l.bonusAs += now() * per; },
        onAttack: (s) => { if (s.viaAbility) return; n = Math.min(k.v('MaxStacks'), now() + 1); until = k.sim.t + k.v('BuffDuration'); },
      } };
    },
    Q: (k) => ({ abilities: [active(k, 'Q', { run: (blocked) => {
      k.a.dashedAt = k.sim.t;
      if (!blocked) k.hit('physical', k.c('TotalDamage'), 'Leap Strike', k.sim.newCast());
    } })] }),
    W: (k) => {
      let until = -1;
      const strike = (cast: number) => { if (k.sim.t > until) return; until = -1; k.hit('magic', k.c('TotalDamage'), 'Empower', cast); };
      return {
        effect: {
          onHit: (s) => { if (!s.viaAbility) strike(s.cast); },
          afterHit: (x) => { if (x.label === 'Leap Strike') strike(x.cast); },
        },
        abilities: [active(k, 'W', { hostile: false, when: () => afterAttack(k), run: () => { until = k.sim.t + 10; k.a.nextAttack = k.sim.t; } })],
      };
    },
    E: (k) => {
      let until = -1;
      let dodged = 0;
      return {
        effect: { dodge: () => { if (k.sim.t > until) return false; dodged++; return true; } },
        abilities: [active(k, 'E', { run: (blocked) => {
          const time = k.v('DodgeDuration');
          until = k.sim.t + time;
          dodged = 0;
          const cast = k.sim.newCast();
          k.sim.after(time, () => {
            if (!k.a.alive || blocked) return;
            const more = 1 + k.v('PercentIncreasedPerDodge') * Math.min(k.v('MaxDodgesForDamageIncrease'), dodged);
            k.hit('magic', (k.c('TotalDamage') + (k.v('PercentHealthDamage') / 100) * k.foe.maxHp()) * more, 'Counter Strike', cast);
            k.sim.control(k.a, k.foe, k.v('StunDuration'), 'Counter Strike');
          });
        } })],
      };
    },
    R: (k) => {
      let until = -1;
      let armor = 0;
      let mr = 0;
      let n = 0;
      let last = -1e9;
      return {
        effect: {
          add: (l) => { if (k.sim.t <= until) { l.bonusArmor += armor; l.bonusMr += mr; } },
          onHit: (s) => {
            if (s.viaAbility) return;
            if (k.sim.t - last > k.v('PassiveFallOffTime')) n = 0;
            last = k.sim.t;
            if (++n < (k.sim.t <= until ? 2 : 3)) return;
            n = 0;
            k.hit('magic', k.c('OnHitDamage'), 'Grandmaster-at-Arms', s.cast, { kind: 'onhit' });
          },
        },
        abilities: [active(k, 'R', { castTime: 0.25, run: (blocked) => {
          if (blocked) return;
          k.hit('magic', k.c('SwingDamageTotal'), 'Grandmaster-at-Arms (slam)', k.sim.newCast(), { ult: true });
          armor = k.c('BaseArmor');
          mr = k.c('BaseMR');
          until = k.sim.t + k.v('Duration');
        } })],
      };
    },
  },
};

const diana: Kit = {
  order: ['R', 'W', 'Q', 'E'],
  mechanics: [
    m('P', 'DianaPassive', 'verified'),
    m('Q', 'DianaQ', 'assumed', 'Always hits; the travel time is not counted.', 'Uvijek pogađa; vrijeme leta se ne računa.'),
    m('W', 'DianaOrbs', 'assumed', 'All three orbs hit at once. No cast time, as the wiki says; the game files list 0.25 seconds.', 'Sve tri kugle pogađaju odjednom. Bez vremena izvođenja, kako piše na wikiju; u fajlovima igre je 0.25 sekundi.'),
    m('E', 'DianaTeleport', 'assumed', 'Used only on a target with Moonlight, unless Crescent Strike is not learned. The dash and the 0.25 seconds in the game files are not counted.', 'Koristi se samo na meti sa Moonlightom, osim ako Crescent Strike nije naučen. Skok i 0.25 sekundi iz fajlova igre se ne računaju.'),
    m('R', 'DianaR', 'assumed', 'One champion is hit. The short pull does not stop the enemy.', 'Pogođen je jedan šampion. Kratko privlačenje ne zaustavlja protivnika.'),
  ],
  parts: {
    P: (k) => {
      const small = k.c('BonusAS');
      const big = k.c('EmpoweredAS');
      let until = -1;
      let n = 0;
      let last = -1e9;
      return { effect: {
        add: (l) => { l.bonusAs += k.sim.t <= until ? big : small; },
        onCast: (_key, slot) => { if (slot) until = k.sim.t + k.v('BuffDuration'); },
        onHit: (s) => {
          if (s.viaAbility) return;
          if (k.sim.t - last > k.v('BuffDuration')) n = 0;
          last = k.sim.t;
          if (++n < k.v('AttackCount')) return;
          n = 0;
          k.hit('magic', k.c('CleaveDamage'), 'Moonsilver Blade', s.cast, { kind: 'onhit' });
        },
      } };
    },
    Q: (k) => ({ abilities: [active(k, 'Q', { castTime: 0.25, run: (blocked) => {
      if (blocked) return;
      k.hit('magic', k.c('TotalDamage'), 'Crescent Strike', k.sim.newCast());
      k.a.memo.moonlight = k.sim.t + k.v('MoonlightDuration');
    } })] }),
    W: (k) => ({ abilities: [active(k, 'W', { run: (blocked) => {
      const cast = k.sim.newCast();
      const time = k.v('ShieldDuration');
      k.a.shield(k.c('ShieldValue'), time, 'Pale Cascade');
      if (blocked) return;
      for (let i = 0; i < 3; i++) k.hit('magic', k.c('TotalDamage'), 'Pale Cascade', cast);
      k.a.shield(k.c('ShieldValue'), time, 'Pale Cascade');
    } })] }),
    E: (k) => {
      const marked = () => (k.a.memo.moonlight ?? -1) >= k.sim.t;
      return { abilities: [active(k, 'E', { when: () => k.a.rank('Q') < 1 || marked(), run: (blocked) => {
        k.a.dashedAt = k.sim.t;
        const reset = marked() && !blocked;
        k.a.memo.moonlight = -1;
        if (blocked) return;
        k.hit('magic', k.c('TotalDamage'), 'Lunar Rush', k.sim.newCast());
        if (reset) k.a.ready.E = k.sim.t + k.v('CDResetTime');
      } })] };
    },
    R: (k) => ({ abilities: [active(k, 'R', { castTime: 0.25, run: (blocked) => {
      if (blocked) return;
      const cast = k.sim.newCast();
      k.sim.after(k.v('Delay'), () => { if (k.a.alive) k.hit('magic', k.c('RExplosionDamage'), 'Moonfall', cast, { ult: true }); });
    } })] }),
  },
};

const viego: Kit = {
  order: ['E', 'R', 'W', 'Q'],
  mechanics: [
    m('P', 'ViegoPassive', 'unsupported', 'Possession starts after a kill, so it does not matter in a fight against one enemy.', 'Preuzimanje šampiona počinje nakon ubistva, pa nije važno u borbi protiv jednog protivnika.'),
    m('Q', 'ViegoQ', 'assumed', 'The cast takes 1.4 times the wind-up of an attack (from the wiki, not the game files). The second strike counts as on-hit damage.', 'Izvođenje traje 1.4 pripreme napada (sa wikija, ne iz fajlova igre). Drugi udarac se računa kao on-hit šteta.'),
    m('W', 'ViegoW', 'assumed', 'Released at once, with the shortest stun.', 'Pušta se odmah, sa najkraćim stunom.'),
    m('E', 'ViegoE', 'assumed', 'Viego stays in the Mist for its whole duration.', 'Viego ostaje u magli cijelo trajanje.'),
    m('R', 'ViegoR', 'assumed', 'Used when the enemy is below half health. The 0.5 seconds of the cast are from the wiki, not the game files.', 'Koristi se kad je protivnik ispod pola healtha. Izvođenje od 0.5 sekundi je sa wikija, ne iz fajlova igre.'),
  ],
  parts: {
    Q: (k) => {
      let marked = -1;
      const thrust: Ability = active(k, 'Q', {
        when: () => { thrust.castTime = (1.4 * k.a.windup) / k.a.attackSpeed(); return true; },
        run: (blocked) => { if (!blocked) k.hit('physical', k.c('TotalDamage'), 'Blade of the Ruined King (thrust)', k.sim.newCast()); },
      });
      return {
        effect: {
          afterHit: (x) => { if (x.kind === 'ability' && !x.ult) marked = k.sim.t + k.v('MarkDuration'); },
          onHit: (s, share) => {
            const crit = 1 + s.chance * k.v('HealthCritMod') * (k.a.live().critDamage - 1);
            k.hit('physical', Math.max(k.v('MinDamageOnHit'), k.c('TotalPercentHealthOnHit') * crit * s.hpBefore) * share, 'Blade of the Ruined King (passive)', s.cast, { kind: 'onhit' });
          },
          onAttack: (s) => {
            if (s.viaAbility || k.sim.t > marked) return;
            marked = -1;
            const crit = k.sim.rollCrit(k.a);
            const cast = k.sim.newCast();
            const dealt = k.hit('physical', k.c('SecondAttackDamage') * (1 + crit * (k.a.live().critDamage - 1)), 'Blade of the Ruined King (second strike)', cast, { kind: 'onhit' });
            k.a.heal(dealt * k.v('HealModVsChamps'), 'Blade of the Ruined King');
            k.sim.onHits(k.a, k.foe, cast, 1, false, crit);
          },
        },
        abilities: [thrust],
      };
    },
    W: (k) => ({ abilities: [active(k, 'W', { castTime: k.v('DashDistance') / k.v('DashSpeed'), run: (blocked) => {
      k.a.dashedAt = k.sim.t;
      if (blocked) return;
      k.hit('magic', k.c('TotalDamage'), 'Spectral Maw', k.sim.newCast());
      k.sim.control(k.a, k.foe, k.v('StunDuration'), 'Spectral Maw');
    } })] }),
    E: (k) => {
      let until = -1;
      return {
        effect: { add: (l) => { if (k.sim.t <= until) l.bonusAs += k.v('AttackSpeed'); } },
        abilities: [active(k, 'E', { hostile: false, run: () => { until = k.sim.t + k.v('MistDuration'); } })],
      };
    },
    R: (k) => ({ abilities: [active(k, 'R', { castTime: 0.5, when: () => k.foe.share() < 0.5, run: (blocked) => {
      k.a.dashedAt = k.sim.t;
      if (blocked) return;
      const cast = k.sim.newCast();
      const missing = k.foe.maxHp() - k.foe.hp;
      k.hit('physical', k.c('TotalDamage') + (k.c('TotalPercentHealth') / 100) * missing, 'Heartbreaker', cast, { ult: true });
      k.sim.onHits(k.a, k.foe, cast, 1, false);
    } })] }),
  },
};

const jarvan: Kit = {
  order: ['R', 'E', 'Q', 'W'],
  mechanics: [
    m('P', 'JarvanIVMartialCadence', 'verified'),
    m('Q', 'JarvanIVDragonStrike', 'assumed', 'While the standard stands, every Dragon Strike pulls Jarvan to it and knocks the enemy up. The 0.4 seconds of the cast are from the wiki, not the game files.', 'Dok zastava stoji, svaki Dragon Strike povuče Jarvana do nje i baci protivnika u vazduh. Izvođenje od 0.4 sekunde je sa wikija, ne iz fajlova igre.'),
    m('W', 'JarvanIVGoldenAegis', 'assumed', 'Used only when the enemy fights back; one champion is hit. The text does not say how long the shield lasts; the 4 seconds are the unnamed value next to it in the game files.', 'Koristi se samo kada protivnik uzvraća; pogođen je jedan šampion. Tekst ne kaže koliko shield traje; 4 sekunde su neimenovana vrijednost pored njega u fajlovima igre.'),
    m('E', 'JarvanIVDemacianStandard', 'assumed', 'Lands at once and Jarvan stays near the standard.', 'Pada odmah i Jarvan ostaje blizu zastave.'),
    m('R', 'JarvanIVCataclysm', 'assumed', 'Lands after 0.25 seconds.', 'Pogađa nakon 0.25 sekundi.'),
  ],
  parts: {
    P: (k) => {
      let readyAt = 0;
      return { effect: { onHit: (s) => {
        if (s.viaAbility || k.sim.t < readyAt) return;
        readyAt = k.sim.t + k.c('TooltipCooldown');
        k.hit('physical', Math.max(k.v('MinimumCadenceDamage'), k.v('TooltipCurrentHealthDamage') * s.hpBefore), 'Martial Cadence', s.cast, { kind: 'onhit' });
      } } };
    },
    Q: (k) => {
      let mine = 0;
      return { abilities: [active(k, 'Q', { castTime: 0.4, run: (blocked) => {
        if (blocked) return;
        k.hit('physical', k.c('TotalDamage'), 'Dragon Strike', k.sim.newCast());
        k.foe.cut('Dragon Strike', k.v('BaseARShred'));
        const run = ++mine;
        k.sim.after(k.v('Effect3'), () => { if (run === mine) k.foe.cut('Dragon Strike', 0); });
        if ((k.a.memo.standard ?? -1) >= k.sim.t) { k.a.dashedAt = k.sim.t; k.sim.control(k.a, k.foe, 0.75, 'Dragon Strike', false); }
      } })] };
    },
    W: (k) => ({ abilities: [active(k, 'W', { hostile: false, when: () => k.foe.fights && reachable(k), run: () => k.a.shield(k.c('TotalShield') + k.c('BonusShield'), k.v('Effect4'), 'Golden Aegis') })] }),
    E: (k) => ({
      effect: { add: (l) => { l.bonusAs += k.v('PermanentAttackSpeed') + ((k.a.memo.standard ?? -1) >= k.sim.t ? k.v('BaseAuraAS') : 0); } },
      abilities: [active(k, 'E', { run: (blocked) => {
        if (!blocked) k.hit('magic', k.c('TotalDamage'), 'Demacian Standard', k.sim.newCast());
        k.a.memo.standard = k.sim.t + k.v('Effect4');
      } })],
    }),
    R: (k) => ({ abilities: [active(k, 'R', { castTime: 0.25, run: (blocked) => { k.a.dashedAt = k.sim.t; if (!blocked) k.hit('physical', k.c('DamageCalc'), 'Cataclysm', k.sim.newCast(), { ult: true }); } })] }),
  },
};

const trundle: Kit = {
  order: ['W', 'R', 'Q'],
  mechanics: [
    m('P', 'TrundleDiseaseOverseer', 'unsupported', 'Heals when an enemy dies nearby, so it does not matter in a fight against one enemy.', 'Liječi kad neprijatelj umre u blizini, pa nije važno u borbi protiv jednog protivnika.'),
    m('Q', 'TrundleTrollSmash', 'assumed', 'Used between two attacks. The bonus part does not critically strike.', 'Koristi se između dva napada. Dodatni dio ne može kritično udariti.'),
    m('W', 'trundledesecrate', 'assumed', 'Trundle stays in the area for its whole duration.', 'Trundle ostaje u oblasti cijelo trajanje.'),
    m('E', 'TrundleCircle', 'unsupported', 'Deals no damage; the slow and the short knock back are not simulated.', 'Ne nanosi štetu; usporenje i kratko odbacivanje se ne simuliraju.'),
    m('R', 'TrundlePain', 'assumed', 'Heals for the damage before magic resist (from the wiki; the game text does not say it). What he steals is worked out when it is cast.', 'Liječi za štetu prije magic resista (sa wikija; tekst igre to ne navodi). Ono što krade računa se u trenutku korištenja.'),
  ],
  parts: {
    Q: (k) => {
      let armed = -1;
      let until = -1;
      return {
        effect: {
          add: (l) => { if (k.sim.t <= until) l.bonusAd += k.v('BonusAD'); },
          curse: (l) => { if (k.sim.t <= until) l.bonusAd += k.v('SappedAD'); },
          onSwing: (s) => { if (k.sim.t <= armed) { s.by = 'Q'; s.flat += k.v('BonusDamage') + k.v('TooltipQADRatio') * k.a.ad(); } },
          onAttack: (s) => { if (s.by !== 'Q') return; armed = -1; until = k.sim.t + k.v('SapDebuffDuration'); },
        },
        abilities: [active(k, 'Q', { hostile: false, when: () => afterAttack(k), run: () => { armed = k.sim.t + k.v('PrepDuration'); k.a.nextAttack = k.sim.t; } })],
      };
    },
    W: (k) => {
      let until = -1;
      return {
        effect: { add: (l) => { if (k.sim.t <= until) { l.bonusAs += k.v('ASBonus'); l.healOnlyAmp += k.v('HealingBonus'); } } },
        abilities: [active(k, 'W', { hostile: false, run: () => { until = k.sim.t + k.v('Duration'); } })],
      };
    },
    R: (k) => {
      let until = -1;
      let share = 0;
      let armor = 0;
      let mr = 0;
      return {
        effect: { add: (l) => { if (k.sim.t < until) { l.bonusArmor += armor * share; l.bonusMr += mr * share; } } },
        abilities: [active(k, 'R', { castTime: 0.25, run: (blocked) => {
          if (blocked) return;
          const cast = k.sim.newCast();
          const total = k.c('TotalPercentHPDamage') * k.foe.maxHp();
          const steal = k.v('ArmorMRShred');
          const l = k.foe.live();
          armor = (l.baseArmor + l.bonusArmor) * steal;
          mr = (l.baseMr + l.bonusMr) * steal;
          until = k.sim.t + k.v('ShredDuration');
          const first = k.v('PercentOfDamageAndShredUpfront');
          const ticks = k.v('NumberOfTicks');
          const drain = (part: number, kind: HitKind) => {
            if (!k.a.alive) return;
            k.hit('magic', total * part, 'Subjugate', cast, { ult: true, kind });
            k.a.heal(total * part, 'Subjugate');
            share += part;
            k.foe.cut('Subjugate', steal * share, steal * share);
          };
          share = 0;
          drain(first, 'ability');
          k.sim.every(k.v('DurationOfDrainForTooltip') / ticks, ticks, () => drain((1 - first) / ticks, 'dot'));
          k.sim.at(until, () => k.foe.cut('Subjugate', 0));
        } })],
      };
    },
  },
};

const xinZhao: Kit = {
  order: ['R', 'E', 'Q', 'W'],
  mechanics: [
    m('P', 'XinZhaoP', 'verified', 'Both strikes of Wind Becomes Lightning count.', 'Računaju se oba udarca sposobnosti Wind Becomes Lightning.'),
    m('Q', 'XinZhaoQ', 'assumed', 'Used between two attacks. The bonus damage does not critically strike. The 5 seconds to use it are from the wiki, not the game files.', 'Koristi se između dva napada. Dodatna šteta ne može kritično udariti. Rok od 5 sekundi je sa wikija, ne iz fajlova igre.'),
    m('W', 'XinZhaoW', 'assumed', 'Slash and thrust both land at the end of the cast, which attack speed does not shorten.', 'Zamah i ubod pogađaju na kraju izvođenja, koje attack speed ne skraćuje.'),
    m('E', 'XinZhaoE', 'assumed', 'The charge takes no time. The data also holds a bonus from attack speed that no text explains; it is not applied.', 'Zalet ne traje. U podacima postoji i bonus od attack speeda koji nijedan tekst ne objašnjava; ne primjenjuje se.'),
    m('R', 'XinZhaoR', 'assumed', 'Opens the fight. Protection from distant enemies is not simulated.', 'Otvara borbu. Zaštita od udaljenih protivnika se ne simulira.'),
  ],
  parts: {
    P: (k) => {
      let n = 0;
      const count = (cast: number, kind: HitKind) => {
        if (++n < 3) return;
        n = 0;
        k.hit('physical', k.c('TotalDamage'), 'Determination', cast, { kind });
        k.a.heal(k.c('TotalHealing'), 'Determination');
      };
      return { effect: {
        onHit: (s) => { if (!s.viaAbility) count(s.cast, 'onhit'); },
        afterHit: (x) => { if (x.label === 'Wind Becomes Lightning') count(x.cast, 'proc'); },
      } };
    },
    Q: (k) => {
      let left = 0;
      let until = -1;
      return {
        effect: { onHit: (s) => {
          if (s.viaAbility || !left || k.sim.t > until) return;
          left--;
          until = k.sim.t + 5;
          k.hit('physical', k.c('BonusDamage'), 'Three Talon Strike', s.cast, { kind: 'onhit' });
          for (const key of ['W', 'E', 'R']) k.a.hurry(key, 1);
          if (!left) k.sim.control(k.a, k.foe, k.v('KnockUpDuration'), 'Three Talon Strike', false);
        } },
        abilities: [active(k, 'Q', { hostile: false, when: () => afterAttack(k), run: () => { left = 3; until = k.sim.t + 5; k.a.nextAttack = k.sim.t; } })],
      };
    },
    W: (k) => ({ abilities: [active(k, 'W', { castTime: k.p.kits.XinZhao.spells.XinZhaoW.castTime ?? 0, run: (blocked) => {
      if (blocked) return;
      const cast = k.sim.newCast();
      // "Applies Lifesteal at 33% effectiveness on both attacks."
      for (const f of ['SlashDamage', 'ThrustDamage']) k.a.heal(k.hit('physical', k.c(f), 'Wind Becomes Lightning', cast) * 0.33 * k.a.live().lifesteal, 'lifesteal', true);
    } })] }),
    E: (k) => {
      let until = -1;
      return {
        effect: { late: (l) => { if (k.sim.t <= until) l.bonusAs += k.v('ASMod') + k.v('APToASRatio') * l.ap; } },
        abilities: [active(k, 'E', { run: (blocked) => {
          k.a.dashedAt = k.sim.t;
          until = k.sim.t + k.v('ASDuration');
          if (!blocked) k.hit('magic', k.c('ChargeDamage'), 'Audacious Charge', k.sim.newCast());
        } })],
      };
    },
    R: (k) => ({ abilities: [active(k, 'R', { castTime: k.p.kits.XinZhao.spells.XinZhaoR.castTimeOld ?? 0, run: (blocked) => {
      if (!blocked) k.hit('physical', k.c('TotalDamage') + k.v('PercentCurrentHealthDamage') * k.foe.hp, 'Crescent Guard', k.sim.newCast(), { ult: true });
    } })] }),
  },
};

const vi: Kit = {
  order: ['Q', 'R', 'E'],
  mechanics: [
    m('P', 'ViPassive', 'assumed', 'Vault Breaker and Relentless Force give the shield. Cease and Desist does not, as the wiki says.', 'Shield daju Vault Breaker i Relentless Force. Cease and Desist ga ne daje, kako piše na wikiju.'),
    m('Q', 'ViQ', 'assumed', 'Always charged for the full 1.25 seconds; the dash takes no time.', 'Uvijek se puni punih 1.25 sekundi; zalet ne traje.'),
    m('W', 'ViW', 'assumed', 'Attacks and Vault Breaker count. The armor is reduced after the bonus damage.', 'Računaju se napadi i Vault Breaker. Armor se smanjuje nakon dodatne štete.'),
    m('E', 'ViE', 'assumed', 'Used between two attacks. Only the attack damage part critically strikes. Haste shortens the time to get a charge back.', 'Koristi se između dva napada. Kritično udara samo dio od attack damagea. Haste skraćuje vraćanje punjenja.'),
    m('R', 'ViR', 'assumed', 'Lands after the cast; the dash is not counted.', 'Pogađa nakon izvođenja; zalet se ne računa.'),
  ],
  parts: {
    P: (k) => {
      let readyAt = 0;
      const give = () => { if (k.sim.t < readyAt) return; readyAt = k.sim.t + k.c('ShieldCooldown'); k.a.shield(k.c('TotalShield'), k.v('ShieldDuration'), 'Blast Shield'); };
      return { effect: {
        afterHit: (x) => { if (x.label === 'Vault Breaker') give(); if (x.label === 'Denting Blows') readyAt -= k.v('CDReductionOn3Hit'); },
        onAttack: (s) => { if (s.by === 'E') give(); },
      } };
    },
    Q: (k) => ({ abilities: [active(k, 'Q', { castTime: k.p.kits.Vi.spells.ViQ.channel ?? 0, run: (blocked) => {
      k.a.dashedAt = k.sim.t;
      if (blocked) return;
      k.hit('physical', k.c('MaxDamageTooltip'), 'Vault Breaker', k.sim.newCast());
      k.sim.control(k.a, k.foe, k.v('KnockbackDuration'), 'Vault Breaker', false);
    } })] }),
    W: (k) => {
      let n = 0;
      let last = -1e9;
      let until = -1;
      const count = (cast: number) => {
        if (k.sim.t - last > k.v('MarkerBuffDuration')) n = 0;
        last = k.sim.t;
        if (++n <= k.v('StacksBeforeEffect')) return;
        n = 0;
        const time = k.v('SharedBuffsDuration');
        k.hit('physical', k.c('TotalDamageTooltip') * k.foe.maxHp(), 'Denting Blows', cast, { kind: 'onhit' });
        until = k.sim.t + time;
        const mark = until;
        k.foe.cut('Denting Blows', k.v('ShredAmount') / 100);
        k.sim.after(time, () => { if (mark === until) k.foe.cut('Denting Blows', 0); });
      };
      return { effect: {
        add: (l) => { if (k.sim.t <= until) l.bonusAs += k.v('AttackSpeed') / 100; },
        onHit: (s) => { if (!s.viaAbility) count(s.cast); },
        afterHit: (x) => { if (x.label === 'Vault Breaker') count(x.cast); },
      } };
    },
    E: (k) => {
      let armed = -1;
      let charges = k.v('MaxAmmo');
      let nextAt = 0;
      const refill = () => { while (charges < k.v('MaxAmmo') && k.sim.t >= nextAt - 1e-9) { charges++; nextAt += wait(); } };
      const wait = () => { const l = k.a.live(); return withHaste(k.v('AmmoRechargeTime'), l.haste + l.basicHaste); };
      return {
        effect: {
          onSwing: (s) => {
            if (k.sim.t > armed) return;
            armed = -1;
            s.by = 'E';
            const l = k.a.live();
            s.normal *= k.v('ADRatio');
            s.crit *= k.v('ADRatio');
            s.flat += k.c('TotalDamageTooltip') - k.v('ADRatio') * k.a.ad(l);
          },
        },
        abilities: [active(k, 'E', { hostile: false, fixedCooldown: true, cooldown: k.v('StaticCooldown'), when: () => { refill(); return charges > 0 && afterAttack(k); }, run: () => {
          if (charges === k.v('MaxAmmo')) nextAt = k.sim.t + wait();
          charges--;
          armed = k.sim.t + k.v('AttackBuffDuration');
          k.a.nextAttack = k.sim.t;
        } })],
      };
    },
    R: (k) => ({ abilities: [active(k, 'R', { castTime: k.p.kits.Vi.spells.ViR.castTime ?? 0, run: (blocked) => {
      k.a.dashedAt = k.sim.t;
      if (blocked) return;
      k.hit('physical', k.c('Damage'), 'Cease and Desist', k.sim.newCast(), { ult: true });
      k.sim.control(k.a, k.foe, k.v('RStunDuration'), 'Cease and Desist', false);
    } })] }),
  },
};

export const KITS: Record<string, Kit> = {
  Nocturne: nocturne, Volibear: volibear, Kayn: kayn, MasterYi: masterYi, Naafiri: naafiri, Warwick: warwick,
  Jax: jax, Diana: diana, Viego: viego, JarvanIV: jarvan, Trundle: trundle, XinZhao: xinZhao, Vi: vi,
};
export const kitForms = (champion: string) => KITS[champion]?.forms ?? [];

/** Effects and abilities of a champion at its ranks, or null when the champion only has basic attacks here. */
export function championKit(p: PatchData, a: Actor): { effects: Effect[]; abilities: Ability[] } | null {
  const name = a.loadout.champion;
  const kit = KITS[name];
  const data = p.kits[name];
  if (!kit || !data) return null;
  const effects: Effect[] = [];
  const abilities: Ability[] = [];
  const sim: Sim = a.sim;
  for (const mech of kit.mechanics) {
    const make = kit.parts[mech.part];
    const id = `champion:${name}:${mech.part}`;
    if (!make) { sim.off.add(id); continue; }
    if (!mechanicOk(p, id)) { sim.off.add(id); continue; }
    const rank = mech.part === 'P' ? 1 : a.rank(mech.part);
    if (rank < 1) continue;
    const spell = (s: string, r = rank): K => {
      const d = data.spells[s];
      if (!d) throw new Unsupported(`no data for ${s}`);
      const h = a.helper((n) => d.values[n]?.[r], d.calcs);
      const k: K = {
        ...h, p, rank: r, cd: d.cd[r] ?? 0, cost: d.cost[r - 1] ?? 0, spell,
        hit: (type, amount, label, cast, more) => sim.hurt({ src: a, dst: a.foe, type, amount, label, cast, kind: 'ability', ...more }),
      };
      return k;
    };
    try {
      const made = make(spell(mech.spells[0]));
      if (made?.effect) effects.push({ ...made.effect, id });
      // Without the ultimate only its passive part stays (Jax).
      if (made?.abilities && (mech.part !== 'R' || sim.scenario.useUltimate)) abilities.push(...made.abilities);
    } catch (e) { if (!(e instanceof Unsupported)) throw e; sim.off.add(id); }
  }
  abilities.sort((x, y) => kit.order.indexOf(x.key) - kit.order.indexOf(y.key));
  return { effects, abilities };
}
