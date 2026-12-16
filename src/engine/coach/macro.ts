/**
 * v2.9.0 map calls (split push / group / play safe / back), from Live Client data only:
 * who is dead and for how long (allPlayers isDead / respawnTimer), lane positions, objective state
 * (the game's own spawn timers), your HP and gold. The API has no map positions, so there is no
 * call that needs to know where anyone stands. Never about enemy cooldowns.
 *
 * Each rule has its own cooldown and all of them share MACRO_GAP_S, at most one call per sample.
 */

export type MacroRule = 'numbers' | 'regroup' | 'split' | 'back';

export const MACRO_COOLDOWN_S: Record<MacroRule, number> = { numbers: 90, regroup: 120, split: 180, back: 150 };
export const MACRO_GAP_S = 40;
export const MACRO_MIN_TIME_S = 180;
export const SPLIT_MIN_TIME_S = 840;

export interface MacroSnapshot {
  t: number;
  meAlive: boolean;
  /** 0..1, null when the API gave no HP. */
  meHpPct: number | null;
  /** Your lane (TOP / JUNGLE / MIDDLE / BOTTOM / UTILITY or ''). */
  myPosition: string;
  gold: number;
  enemies: { champion: string; position: string; dead: boolean; respawn: number }[];
  /** Your teammates without you. */
  allies: { dead: boolean; respawn: number }[];
  objectives: { kind: string; status: string; spawnAt: number | null }[];
  /** Next item of the coach, for the "back" call. */
  nextItem: { name: string; cost: number } | null;
}

export interface MacroState {
  last: Partial<Record<MacroRule, number>>;
  lastAny: number;
}

export const newMacroState = (): MacroState => ({ last: {}, lastAny: -Infinity });

export interface MacroCall {
  rule: MacroRule;
  en: string;
  sr: string;
}

const BIG = ['Baron', 'Elder Dragon', 'Dragon'];

/** Pure: the call to make now (and records it in `st`), or null. */
export function macroCall(st: MacroState, s: MacroSnapshot): MacroCall | null {
  if (s.t < MACRO_MIN_TIME_S || !s.meAlive || s.t - st.lastAny < MACRO_GAP_S) return null;
  const ready = (r: MacroRule) => s.t - (st.last[r] ?? -Infinity) >= MACRO_COOLDOWN_S[r];
  const deadFor = (xs: { dead: boolean; respawn: number }[], min: number) => xs.filter((x) => x.dead && x.respawn >= min);
  const enemiesDown = deadFor(s.enemies, 15);
  const alliesDown = deadFor(s.allies, 15);
  const alliesUp = s.allies.length - s.allies.filter((a) => a.dead).length + 1;
  const up = s.objectives.find((o) => BIG.includes(o.kind) && o.status === 'up');
  const soon = s.objectives.some((o) => BIG.includes(o.kind) && o.spawnAt !== null && o.status !== 'up' && o.spawnAt - s.t <= 60 && o.spawnAt > s.t);

  const fire = (rule: MacroRule, en: string, sr: string): MacroCall => {
    st.last[rule] = s.t;
    st.lastAny = s.t;
    return { rule, en, sr };
  };

  // 1. Numbers: 2+ enemies dead for 15 s or more and at least 3 of you up.
  // v2.9.1: only with the HP to act on it (40 %+), and "push towers" needs 20 s of their timers.
  const sec = enemiesDown.length ? Math.round(Math.min(...enemiesDown.map((e) => e.respawn))) : 0;
  if (enemiesDown.length >= 2 && alliesUp >= 3 && alliesUp > s.enemies.length - enemiesDown.length && (s.meHpPct === null || s.meHpPct >= 0.4) && (up || sec >= 20) && ready('numbers')) {
    if (up) {
      const srObj = up.kind === 'Baron' ? 'Barona' : up.kind === 'Elder Dragon' ? 'Elder zmaja' : 'zmaja';
      return fire('numbers', `${enemiesDown.length} enemies dead for ${sec} seconds: take ${up.kind}.`, `${enemiesDown.length} protivnika mrtva još ${sec} sekundi: uzmite ${srObj}.`);
    }
    return fire('numbers', `${enemiesDown.length} enemies dead for ${sec} seconds: push towers together.`, `${enemiesDown.length} protivnika mrtva još ${sec} sekundi: gurajte kule zajedno.`);
  }

  // 2. Your team is down 2+ for a while: no fight alone.
  if (alliesDown.length >= 2 && s.t >= 600 && ready('regroup')) {
    const sec = Math.round(Math.min(...alliesDown.map((a) => a.respawn)));
    return fire('regroup', `${alliesDown.length} teammates dead for ${sec} seconds: don't fight, wait for them.`, `${alliesDown.length} saigrača mrtva još ${sec} sekundi: ne ulazi u borbu, sačekaj ih.`);
  }

  // 3. Split push: your lane opponent is dead for 20 s+, nothing big to group for, you are healthy.
  if (s.t >= SPLIT_MIN_TIME_S && s.myPosition && s.myPosition !== 'UTILITY' && s.myPosition !== 'JUNGLE' && !up && !soon && (s.meHpPct ?? 0) >= 0.5 && ready('split')) {
    const laner = s.enemies.find((e) => e.position === s.myPosition && e.dead && e.respawn >= 20);
    if (laner) {
      const sec = Math.round(laner.respawn);
      return fire('split', `${laner.champion} is dead for ${sec} seconds: push your side lane.`, `${laner.champion} je mrtav još ${sec} sekundi: guraj svoju stranu mape.`);
    }
  }

  // 4. Back: low HP and the gold for the next item.
  if (s.meHpPct !== null && s.meHpPct < 0.35 && s.nextItem && s.nextItem.cost > 0 && s.gold >= s.nextItem.cost && enemiesDown.length < 2 && ready('back')) {
    return fire('back', `Low HP and gold for ${s.nextItem.name}: go back and buy it.`, `Malo HP-a i imaš gold za ${s.nextItem.name}: vrati se u bazu i kupi.`);
  }
  return null;
}
