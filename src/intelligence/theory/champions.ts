import { type Ability, type Actor, type Effect, type Helper, type HitKind, type Sim } from './engine.ts';
import { mechanicOk } from './coverage.ts';
import { Unsupported } from './formula.ts';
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

export const KITS: Record<string, Kit> = { Nocturne: nocturne, Volibear: volibear, Kayn: kayn, MasterYi: masterYi, Naafiri: naafiri, Warwick: warwick };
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
    if (mech.part === 'R' && !sim.scenario.useUltimate) continue;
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
      if (made?.abilities) abilities.push(...made.abilities);
    } catch (e) { if (!(e instanceof Unsupported)) throw e; sim.off.add(id); }
  }
  abilities.sort((x, y) => kit.order.indexOf(x.key) - kit.order.indexOf(y.key));
  return { effects, abilities };
}
