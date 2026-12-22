/**
 * Map facts (v2.9.0 map calls, made Riot-safe in v2.10.0 "phase 0"), from Live Client data only:
 * who is dead and for how long (allPlayers isDead / respawnTimer, the same numbers as the TAB
 * scoreboard), objective state (the game's own spawn timers), your HP and gold.
 *
 * Riot policy for League third-party apps forbids notifications that dictate an action from the
 * game state ("go gank top", "take Baron", "push your lane"). So every line here only STATES a fact
 * the player can already see in the game and never tells them what to do; the decision stays with
 * the player. "What you should have done" advice belongs on the death screen and after the match.
 * The old split-push call is gone: its only fact ("your lane opponent is dead") was a disguised order.
 * The API has no map positions, so nothing here is about where anyone stands. Never about enemy
 * cooldowns or enemy power spikes.
 *
 * Each rule has its own cooldown and all of them share MACRO_GAP_S, at most one line per sample.
 */

export type MacroRule = 'numbers' | 'regroup' | 'back';

export const MACRO_COOLDOWN_S: Record<MacroRule, number> = { numbers: 90, regroup: 120, back: 150 };
export const MACRO_GAP_S = 40;
export const MACRO_MIN_TIME_S = 180;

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
  /** Next item of the coach, for the gold fact. */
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

/**
 * v2.10.0 (no delay): the spoken lines have no seconds in them, so the whole set is known before the
 * match and the voice can be fetched ahead (`macroLines`) and played the moment the fact happens.
 * The exact respawn seconds stay on the TAB scoreboard.
 */
type Lang = 'en' | 'sr';
const OBJ_SR: Record<string, string> = { Baron: 'Baron', 'Elder Dragon': 'Elder zmaj', Dragon: 'Zmaj' };
export const numbersLine = (lang: Lang, n: number, objective: string | null): string =>
  lang === 'sr'
    ? `${n} protivnika mrtva.${objective ? ` ${OBJ_SR[objective] ?? objective} je gore.` : ''}`
    : `${n} enemies dead.${objective ? ` ${objective} is up.` : ''}`;
export const regroupLine = (lang: Lang, n: number): string => (lang === 'sr' ? `${n} saigrača mrtva.` : `${n} teammates dead.`);
export const goldLine = (lang: Lang, item: string): string => (lang === 'sr' ? `Imaš gold za ${item}.` : `You have the gold for ${item}.`);

/** Every numbers / teammates line there can be (fetched ahead at the loading screen). */
export function macroLines(lang: Lang): string[] {
  const out: string[] = [];
  for (const n of [2, 3, 4, 5]) for (const o of [null, ...BIG]) out.push(numbersLine(lang, n, o));
  for (const n of [2, 3, 4]) out.push(regroupLine(lang, n));
  return out;
}

/** Pure: the fact to say now (and records it in `st`), or null. */
export function macroCall(st: MacroState, s: MacroSnapshot): MacroCall | null {
  if (s.t < MACRO_MIN_TIME_S || !s.meAlive || s.t - st.lastAny < MACRO_GAP_S) return null;
  const ready = (r: MacroRule) => s.t - (st.last[r] ?? -Infinity) >= MACRO_COOLDOWN_S[r];
  const deadFor = (xs: { dead: boolean; respawn: number }[], min: number) => xs.filter((x) => x.dead && x.respawn >= min);
  const enemiesDown = deadFor(s.enemies, 15);
  const alliesDown = deadFor(s.allies, 15);
  const alliesUp = s.allies.length - s.allies.filter((a) => a.dead).length + 1;
  const up = s.objectives.find((o) => BIG.includes(o.kind) && o.status === 'up');

  const fire = (rule: MacroRule, en: string, sr: string): MacroCall => {
    st.last[rule] = s.t;
    st.lastAny = s.t;
    return { rule, en, sr };
  };

  // 1. Numbers: 2+ enemies dead for 15 s or more and at least 3 of you up. Only with 40 %+ HP and,
  // without an objective that is up, 20 s+ on their timers (otherwise the fact is useless).
  const sec = enemiesDown.length ? Math.round(Math.min(...enemiesDown.map((e) => e.respawn))) : 0;
  if (enemiesDown.length >= 2 && alliesUp >= 3 && alliesUp > s.enemies.length - enemiesDown.length && (s.meHpPct === null || s.meHpPct >= 0.4) && (up || sec >= 20) && ready('numbers')) {
    if (up) {
      return fire('numbers', numbersLine('en', enemiesDown.length, up.kind), numbersLine('sr', enemiesDown.length, up.kind));
    }
    return fire('numbers', numbersLine('en', enemiesDown.length, null), numbersLine('sr', enemiesDown.length, null));
  }

  // 2. Your team is down 2+ for a while.
  if (alliesDown.length >= 2 && s.t >= 600 && ready('regroup')) {
    return fire('regroup', regroupLine('en', alliesDown.length), regroupLine('sr', alliesDown.length));
  }

  // 3. Your own state: low HP and the gold for the next item (no "go back", only what is true).
  if (s.meHpPct !== null && s.meHpPct < 0.35 && s.nextItem && s.nextItem.cost > 0 && s.gold >= s.nextItem.cost && enemiesDown.length < 2 && ready('back')) {
    return fire('back', goldLine('en', s.nextItem.name), goldLine('sr', s.nextItem.name));
  }
  return null;
}
