import { z } from 'zod';
import type { TftMatch } from './history.ts';
import { compareRounds, interest, parseRound, type Round } from './economy.ts';
import { text, type SetRules, type Text } from './types.ts';

/**
 * Post-game economy review. The official match data ends with the final board, so everything that needs the
 * rounds in between stays off until the player has written them down (from their own recording).
 */
const gold = z.number().int().min(0).max(500);
export const RoundEntry = z.strictObject({
  round: z.string().regex(/^[1-9]-[1-7]$/),
  /** Gold left when the fight begins. */
  goldAtFight: gold.nullable(),
  level: z.number().int().min(1).max(12).nullable(),
  health: z.number().int().min(0).max(200).nullable(),
  rerolls: z.number().int().min(0).max(200).nullable(),
  xpBought: z.number().int().min(0).max(400).nullable(),
  result: z.enum(['win', 'loss', 'none']).nullable(),
});
export type RoundEntry = z.infer<typeof RoundEntry>;
export const RoundLog = z.strictObject({ matchId: z.string().min(1).max(120), playerId: z.string().min(1).max(120), source: z.enum(['typed', 'recording']), rounds: z.array(RoundEntry).max(60) });
export type RoundLog = z.infer<typeof RoundLog>;

export interface Limits {
  /** Gold left at elimination that counts as a lot. */
  excessGold: number;
  /** Health lost in a row of losses that counts as a late stabilization. */
  healthLost: number;
  /** Gold spent on rerolls in one round that counts as a deep roll-down. */
  deepRoll: number;
  /** Distance in rounds from the plan's level timing that is worth a look. */
  roundsOff: number;
}
/** RiftSense's own limits, not calibrated on a player base. */
export const LIMITS: Limits = { excessGold: 20, healthLost: 40, deepRoll: 40, roundsOff: 3 };

export type AnalyzerId = 'excess_gold' | 'late_stabilization' | 'spending' | 'missed_interest' | 'early_level' | 'late_level' | 'reroll_spending';
export type Finding =
  | { id: AnalyzerId; title: Text; status: 'unavailable'; reason: Text }
  | { id: AnalyzerId; title: Text; status: 'ok' | 'look'; detail: Text; rounds: string[] };

const TITLE: Record<AnalyzerId, Text> = {
  excess_gold: text('Gold left at elimination', 'Zlato koje je ostalo na kraju'),
  late_stabilization: text('Late stabilization', 'Kasna stabilizacija'),
  spending: text('Spending while losing', 'Trošenje dok gubiš'),
  missed_interest: text('Missed interest', 'Propuštena kamata'),
  early_level: text('Possibly early levels', 'Moguće prerani nivoi'),
  late_level: text('Possibly late levels', 'Moguće kasni nivoi'),
  reroll_spending: text('Reroll spending', 'Zlato na reroll'),
};
const NEEDS_ROUNDS = text('Needs the rounds of the match. The official match data only has the end of the game: add a round log from your recording.', 'Treba tok meča po rundama. Zvanični podaci imaju samo kraj igre: dodaj zapis rundi sa svog snimka.');
const NEEDS_FIELD = (en: string, sr: string): Text => text(`The round log has too few entries with ${en}.`, `Zapis rundi ima premalo unosa za ${sr}.`);
const MIN_ROUNDS = 5;

const key = (e: RoundEntry): Round => parseRound(e.round)!;
const num = (r: Round): number => r.stage * 7 + r.round;

export function reviewEconomy(m: TftMatch, log: RoundLog | null, rules: SetRules | null, plan: { level: number; at: string }[] | null = null, limits: Limits = LIMITS): Finding[] {
  if (log && (log.matchId !== m.identity.matchId || log.playerId !== m.playerId)) throw new Error('the round log belongs to another match');
  if (rules && m.patch.tftSet !== null && rules.set !== m.patch.tftSet) throw new Error('the rules belong to another set');
  const out: Finding[] = [];
  const add = (id: AnalyzerId, look: boolean, detail: Text, rounds: string[] = []) => out.push({ id, title: TITLE[id], status: look ? 'look' : 'ok', detail, rounds });
  const off = (id: AnalyzerId, reason: Text) => out.push({ id, title: TITLE[id], status: 'unavailable', reason });

  const { goldLeft, placement } = m.stats;
  if (goldLeft === null || placement === null) off('excess_gold', text('The match has no final gold or place.', 'Meč nema završno zlato ili mjesto.'));
  else if (placement === 1) add('excess_gold', false, text('You won the lobby, so gold left over cost nothing.', 'Pobijedio si, pa višak zlata nije ništa koštao.'));
  else add('excess_gold', goldLeft >= limits.excessGold, text(`${goldLeft} gold was left. RiftSense marks ${limits.excessGold} or more. The final numbers cannot show whether there was time to spend it.`, `Ostalo je ${goldLeft} zlata. RiftSense označava ${limits.excessGold} ili više. Završni podaci ne pokazuju da li je bilo vremena da se potroši.`));

  const rows = [...(log?.rounds ?? [])].sort((a, b) => compareRounds(key(a), key(b)));
  const rest: AnalyzerId[] = ['late_stabilization', 'spending', 'missed_interest', 'early_level', 'late_level', 'reroll_spending'];
  if (rows.length < MIN_ROUNDS) return [...out, ...rest.map((id): Finding => ({ id, title: TITLE[id], status: 'unavailable', reason: NEEDS_ROUNDS }))];

  // Late stabilization: the longest run of logged losses and the health it cost.
  const hp = rows.filter((e) => e.health !== null && e.result !== null);
  if (hp.length < MIN_ROUNDS) off('late_stabilization', NEEDS_FIELD('health and result', 'health i rezultat'));
  else {
    let best = { lost: 0, rounds: [] as string[] }, run: RoundEntry[] = [];
    const close = () => { if (run.length > 1) { const lost = run[0]!.health! - run[run.length - 1]!.health!; if (lost > best.lost) best = { lost, rounds: run.map((x) => x.round) }; } run = []; };
    for (const e of hp) { if (e.result === 'win') close(); else run.push(e); }
    close();
    add('late_stabilization', best.lost >= limits.healthLost, best.rounds.length ? text(`The longest stretch without a win cost ${best.lost} health.`, `Najduži niz bez pobjede koštao je ${best.lost} health-a.`) : text('No longer stretch without a win in the log.', 'U zapisu nema dužeg niza bez pobjede.'), best.rounds);
  }

  // Spending: health going down while gold for more than full interest sits unused.
  const both = rows.filter((e) => e.goldAtFight !== null && e.result !== null);
  if (!rules) off('spending', text('There are no economy rules for this set.', 'Za ovaj set nema pravila ekonomije.'));
  else if (both.length < MIN_ROUNDS) off('spending', NEEDS_FIELD('gold and result', 'zlato i rezultat'));
  else {
    const cap = rules.interestStep * rules.maxInterest;
    const idle = both.filter((e) => e.result === 'loss' && e.goldAtFight! >= cap + 10);
    add('spending', idle.length >= 2, text(`${idle.length} lost rounds with ${cap + 10} or more gold, where gold above ${cap} earns no interest.`, `${idle.length} izgubljenih rundi sa ${cap + 10} ili više zlata, a zlato preko ${cap} ne donosi kamatu.`), idle.map((e) => e.round));
  }

  const withGold = rows.filter((e) => e.goldAtFight !== null);
  if (!rules) off('missed_interest', text('There are no economy rules for this set.', 'Za ovaj set nema pravila ekonomije.'));
  else if (withGold.length < MIN_ROUNDS) off('missed_interest', NEEDS_FIELD('gold', 'zlato'));
  else {
    // One or two gold under a step: the part a small change would have fixed.
    const near = withGold.filter((e) => interest(rules, e.goldAtFight! + 2) > interest(rules, e.goldAtFight!));
    add('missed_interest', near.length >= 2, text(`${near.length} rounds ended one or two gold under the next interest step.`, `${near.length} rundi završeno je sa jednim ili dva zlata manje od sljedećeg praga kamate.`), near.map((e) => e.round));
  }

  const levels = rows.filter((e) => e.level !== null);
  if (levels.length < MIN_ROUNDS || !plan?.length) {
    const why = plan?.length ? NEEDS_FIELD('level', 'nivo') : text('Choose a strategy to compare your levels with.', 'Izaberi strategiju sa kojom porediš nivoe.');
    off('early_level', why); off('late_level', why);
  } else {
    const early: string[] = [], late: string[] = [];
    for (const p of plan) {
      const at = levels.findIndex((e) => e.level! >= p.level);
      const want = num(parseRound(p.at)!);
      // Only a level that changes inside the log has a known round.
      if (at > 0) {
        const d = num(key(levels[at]!)) - want;
        if (d <= -limits.roundsOff) early.push(levels[at]!.round);
        if (d >= limits.roundsOff) late.push(levels[at]!.round);
      } else if (at < 0 && num(key(levels[levels.length - 1]!)) - want >= limits.roundsOff) late.push(levels[levels.length - 1]!.round);
    }
    const versus = (n: number, en: string, sr: string) => text(`${n} levels came ${limits.roundsOff} or more rounds ${en} than in the chosen plan. A plan is a comparison, not a rule.`, `${n} nivoa je došlo ${limits.roundsOff} ili više rundi ${sr} nego u izabranom planu. Plan je poređenje, a ne pravilo.`);
    add('early_level', early.length > 0, versus(early.length, 'earlier', 'ranije'), early);
    add('late_level', late.length > 0, versus(late.length, 'later', 'kasnije'), late);
  }

  const rolled = rows.filter((e) => e.rerolls !== null);
  if (!rules) off('reroll_spending', text('There are no economy rules for this set.', 'Za ovaj set nema pravila ekonomije.'));
  else if (rolled.length < MIN_ROUNDS) off('reroll_spending', NEEDS_FIELD('rerolls', 'rerollove'));
  else {
    const spent = rolled.reduce((a, e) => a + e.rerolls! * rules.rerollCost, 0);
    const deep = rolled.filter((e) => e.rerolls! * rules.rerollCost >= limits.deepRoll);
    add('reroll_spending', deep.length >= 2, text(`${spent} gold went into rerolls in the logged rounds, ${deep.length} times ${limits.deepRoll} or more at once.`, `U zapisanim rundama ${spent} zlata je otišlo na reroll, ${deep.length} puta ${limits.deepRoll} ili više odjednom.`), deep.map((e) => e.round));
  }
  return out;
}
