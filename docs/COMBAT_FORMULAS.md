# Combat formulas

What the engine of [RiftSense Theory](RIFTSENSE_THEORY.md) calculates, and in which order. Code: `formula.ts` and
`engine.ts` in `src/intelligence/theory`. Each formula has a reference calculation in `scripts/tests/theoryEngine.test.ts`.

## Stats

| What | Formula |
| --- | --- |
| Growth at a level | `(level − 1) × (0.7025 + 0.0175 × (level − 1))` |
| Base stat | `base + per level × growth` |
| Attack speed | `(base + ratio × bonus) × (1 − slow)`, between 0.2 and 3.003 |
| Cooldown | `cooldown × 100 / (100 + haste)` |
| Adaptive force | `0.6` attack damage or `1` ability power per point, by the higher bonus |
| Several percentages of one kind | `1 − (1 − a) × (1 − b)` |

A stat is worked out in this order: fixed stats of champion, items and shards; effects that add; effects the enemy puts on
it; effects that depend on the finished stat.

## Damage of one hit

1. The formula of the ability, item or attack.
2. Damage increases of the attacker, added together: `1 + a + b`.
3. Armor or magic resist. True damage skips this step.
4. Damage reductions of the target, multiplied with each other.
5. Flat blocking.
6. Damage that is delayed instead of taken at once.
7. Effects that trigger before the health is lost, such as Lifeline shields.
8. Shields, then health.
9. Omnivamp and lifesteal.
10. Effects that react to the hit.

**Resistance after penetration:** percent reduction, percent penetration, then lethality or flat magic penetration, which
cannot go below 0. Percent reductions from different sources (Black Cleaver, Jarvan IV Q, Trundle R, Vi W) multiply:
`1 − (1 − a) × (1 − b)`.

**Damage multiplier:** `100 / (100 + resistance)`, or `2 − 100 / (100 − resistance)` when the resistance is negative.

**Effective health:** `health / multiplier`.

## Basic attacks

The wind-up is a share of the attack period (`1 / attack speed`). The hit lands after it and the next attack starts one
period after the last. A stun during the wind-up cancels the attack.

Order: critical strike, damage of the attack, on-hit effects, on-attack effects, then what the target does when hit.

A dodged attack (Jax E) does nothing: no damage, no on-hit and no on-attack effects.

Average damage with critical strikes: `chance × critical damage + (1 − chance) × normal damage`. The highest and lowest
result use a chance of 1 and 0 (a chance of 100% stays 100%). Monte Carlo rolls each attack with a seeded generator.

*Time in attack range* below 100% makes the period of your attacks longer by the same share.

## Healing and shields

- Healing: `amount × (1 + increases) × (1 − Grievous Wounds)`, up to maximum health. Only health really restored counts.
  Increases for healing alone (Trundle W) do not make shields bigger.
- Lifesteal works on attacks and on-hit damage, omnivamp on everything except pets, both on damage after resistances.
- Shields are used in the order they were made. A magic shield only stops magic damage.
- Health regeneration ticks once per second.

## Crowd control

`duration × (1 − tenacity)`. Airborne and suppression ignore tenacity. Slows of movement are not simulated.

## Events

The fight is a queue of events sorted by time, and by order of creation at the same moment. There is no fixed time step:
an attack lands exactly when its wind-up ends, and a damage tick exactly on its interval.

## Formulas of abilities, items and runes

They are read from the game files as they are: named values per rank, stat ratios, level scaling and breakpoints. If a file
uses a part the reader does not know, or a value is missing, that mechanic is switched off and reported. Nothing is
filled in.
