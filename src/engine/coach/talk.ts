import type { ItemCalc } from './itemCoach.ts';

/**
 * v2.9.1 when the voice coach may talk (pure, tested in scripts/tests): talk budget, skill point
 * reminders, "in a fight" from HP samples, and the spoken number behind an item call.
 */

export type VoiceLang = 'en' | 'sr';
export type SkillKey = 'Q' | 'W' | 'E' | 'R';

/** Level 1: everyone takes the first point before the minions meet, remind only if it is still unspent. */
const SKILL_LEVEL1_AT_S = 75;
/**
 * v2.9.1: later levels only when the point is really forgotten. 8 s (v2.8.2) fired in most fights,
 * where nobody can click a skill, so it sounded random. R (levels 6 / 11 / 16) matters most: 10 s.
 */
const SKILL_GRACE_S = 30;
const SKILL_GRACE_R_S = 10;

/**
 * Pure: is a "Pojačaj X" reminder due? `pendingSince` = game time the unspent point was first seen,
 * `fighting` = you lost HP in the last seconds (never interrupt a fight with a skill point).
 */
export function skillCallDue(level: number, gameTime: number, pendingSince: number, key: SkillKey = 'Q', fighting = false): boolean {
  if (fighting) return false;
  if (level <= 1) return gameTime >= SKILL_LEVEL1_AT_S;
  return gameTime - pendingSince >= (key === 'R' ? SKILL_GRACE_R_S : SKILL_GRACE_S);
}

/**
 * v2.9.1 talk budget: at least TALK_GAP_S of game time between two coach lines (items, plan, map,
 * skills). Objective timers are exempt: they are tied to a moment and said once.
 */
export const TALK_GAP_S = 20;
export const talkAllowed = (lastTalk: number, gameTime: number) => gameTime - lastTalk >= TALK_GAP_S;

/** v2.9.1: HP dropped by 8 %+ of max in the last 4 s = you are in a fight. */
export function inFight(samples: { t: number; hp: number }[], max: number | undefined, t: number): boolean {
  if (!max || max <= 0) return false;
  const recent = samples.filter((s) => s.t >= t - 4);
  if (recent.length < 2) return false;
  const peak = Math.max(...recent.map((s) => s.hp));
  return (peak - recent[recent.length - 1].hp) / max >= 0.08;
}

/** v2.9.1: the number behind the call, spoken ("Malphite ima oko 210 oklopa, to je 31% više štete na njega"). */
export function calcPhrase(lang: VoiceLang, k: ItemCalc | null | undefined): string {
  if (!k) return '';
  const p = Math.round(k.gain * 100);
  if (p < 5) return '';
  if (k.type === 'pen') {
    const what = k.dmg === 'magic' ? (lang === 'sr' ? 'magijskog otpora' : 'magic resist') : lang === 'sr' ? 'oklopa' : 'armor';
    return lang === 'sr' ? ` ${k.target} ima oko ${k.resist} ${what}, to je ${p}% više štete na njega.` : ` ${k.target} has about ${k.resist} ${what}, that is ${p}% more damage to them.`;
  }
  const what = k.dmg === 'magic' ? (lang === 'sr' ? 'magijske' : 'magic') : lang === 'sr' ? 'fizičke' : 'physical';
  return lang === 'sr' ? ` Primaćeš ${p}% manje ${what} štete.` : ` You take ${p}% less ${what} damage.`;
}
