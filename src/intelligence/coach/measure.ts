import { ANALYZERS, formatValue, text, type Text } from '../lol/index.ts';
import { interest, parseRound, type TftMatch } from '../tft/index.ts';
import { looseComponents } from './patterns.ts';
import type { Facts, TftFacts } from './facts.ts';

/** One number per match that goals and progress can use. Everything here is arithmetic on stored data. */
export interface Measure { id: string; label: Text; better: 'higher' | 'lower' | null; method: Text; format: (v: number) => string }
interface TftMeasure extends Measure { of: (m: TftMatch, f: TftFacts) => number | null }

const whole = (v: number) => (Math.abs(v - Math.round(v)) < 0.05 ? String(Math.round(v)) : v.toFixed(1));
const share = (v: number) => `${Math.round(v * 100)}%`;
const rounds = (m: TftMatch, f: TftFacts) => f.logs.find((l) => l.matchId === m.identity.matchId)?.rounds ?? null;
const LOG = text('Average over matches with a round log or a read recording.', 'Prosjek mečeva sa zapisom rundi ili pročitanim snimkom.');
const FINAL = text('Average over the final results Riot reports.', 'Prosjek završnih rezultata koje Riot šalje.');

export const TFT_MEASURES: readonly TftMeasure[] = [
  { id: 'tft_placement', label: text('Average place', 'Prosječno mjesto'), better: 'lower', method: FINAL, format: (v) => v.toFixed(1), of: (m) => m.stats.placement },
  { id: 'tft_top4', label: text('Top 4 rate', 'Top 4'), better: 'higher', method: FINAL, format: share, of: (m) => (m.stats.placement === null ? null : Number(m.stats.placement <= 4)) },
  { id: 'tft_first', label: text('First places', 'Prva mjesta'), better: 'higher', method: FINAL, format: share, of: (m) => (m.stats.placement === null ? null : Number(m.stats.placement === 1)) },
  { id: 'tft_gold_left', label: text('Gold left when eliminated', 'Zlato na kraju kad ispadneš'), better: 'lower', method: text('Average gold left, without won lobbies.', 'Prosječno preostalo zlato, bez osvojenih mečeva.'), format: whole, of: (m) => (m.stats.placement === null || m.stats.placement === 1 ? null : m.stats.goldLeft) },
  { id: 'tft_loose_components', label: text('Components left on the board', 'Komponente ostale na tabli'), better: 'lower', method: text('Average number of single components on the final board.', 'Prosječan broj pojedinačnih komponenti na završnoj tabli.'), format: whole, of: looseComponents },
  { id: 'tft_final_level', label: text('Final level', 'Završni nivo'), better: null, method: FINAL, format: whole, of: (m) => m.stats.level },
  { id: 'tft_items', label: text('Finished items on the final board', 'Gotovi itemi na završnoj tabli'), better: null, method: FINAL, format: whole, of: (m) => (m.stats.units ? m.stats.units.flatMap((u) => u.items).length - looseComponents(m)! : null) },
  { id: 'tft_three_stars', label: text('Three-star units', 'Jedinice sa tri zvjezdice'), better: null, method: FINAL, format: whole, of: (m) => m.stats.units?.filter((u) => u.stars === 3).length ?? null },
  {
    id: 'tft_health_lost', label: text('Health lost in the longest losing stretch', 'Health izgubljen u najdužem nizu poraza'), better: 'lower', method: LOG, format: whole,
    of: (m, f) => {
      const r = rounds(m, f)?.filter((e) => e.health !== null && e.result !== null);
      if (!r || r.length < 5) return null;
      let most = 0, from: number | null = null;
      for (const e of r) { if (e.result === 'win') from = null; else { from ??= e.health!; most = Math.max(most, from - e.health!); } }
      return most;
    },
  },
  { id: 'tft_health_stage4', label: text('Health at the start of stage 4', 'Health na početku stagea 4'), better: 'higher', method: LOG, format: whole, of: (m, f) => rounds(m, f)?.find((e) => parseRound(e.round)?.stage === 4 && e.health !== null)?.health ?? null },
  {
    id: 'tft_missed_interest', label: text('Rounds just under an interest step', 'Runde tik ispod praga kamate'), better: 'lower', method: LOG, format: whole,
    of: (m, f) => { const r = rounds(m, f)?.filter((e) => e.goldAtFight !== null); return !f.rules || !r || r.length < 5 ? null : r.filter((e) => interest(f.rules!, e.goldAtFight! + 2) > interest(f.rules!, e.goldAtFight!)).length; },
  },
  {
    id: 'tft_idle_gold', label: text('Lost rounds with gold above full interest', 'Porazi sa zlatom preko pune kamate'), better: 'lower', method: LOG, format: whole,
    of: (m, f) => { const r = rounds(m, f)?.filter((e) => e.goldAtFight !== null && e.result !== null); return !f.rules || !r || r.length < 5 ? null : r.filter((e) => e.result === 'loss' && e.goldAtFight! >= f.rules!.interestStep * f.rules!.maxInterest + 10).length; },
  },
  { id: 'tft_rerolls', label: text('Rerolls per match', 'Rerollovi po meču'), better: null, method: LOG, format: whole, of: (m, f) => { const r = rounds(m, f)?.filter((e) => e.rerolls !== null); return !r || r.length < 5 ? null : r.reduce((s, e) => s + e.rerolls!, 0); } },
];
/** Counted things the player does outside a match. */
export const ACTIONS: readonly Measure[] = [
  { id: 'exercises', label: text('Decision exercises answered', 'Urađene vježbe odluka'), better: 'higher', method: text('Counts the exercises you answer here.', 'Broji vježbe na koje ovdje odgovoriš.'), format: whole },
  { id: 'tft_board_reviews', label: text('Boards rebuilt from a recording', 'Table ponovo postavljene sa snimka'), better: 'higher', method: text('Counts the boards you save in the video review.', 'Broji table koje sačuvaš u pregledu snimka.'), format: whole },
];

export function measureOf(id: string): Measure | null {
  const own = TFT_MEASURES.find((m) => m.id === id) ?? ACTIONS.find((m) => m.id === id);
  if (own) return own;
  const a = ANALYZERS.get(id);
  return a ? { id, label: a.label, better: a.better, format: (v) => formatValue(a.unit, v), method: text('Average of this value over your analysed matches.', 'Prosjek ove vrijednosti kroz tvoje analizirane mečeve.') } : null;
}

export interface Point { matchId: string; playedAt: number | null; championId: number | null; role: string | null; value: number }
/** The value of every match that has it, newest first. LoL matches of all roles: callers narrow them down. */
export function points(f: Facts, id: string): Point[] {
  if (f.game === 'lol') return f.all.flatMap((m) => (m.values[id] === undefined ? [] : [{ matchId: m.matchId, playedAt: m.playedAt, championId: m.championId, role: m.role, value: m.values[id]! }]));
  const t = TFT_MEASURES.find((m) => m.id === id);
  return t ? f.matches.flatMap((m) => { const v = t.of(m, f); return v === null ? [] : [{ matchId: m.identity.matchId, playedAt: m.playedAt, championId: null, role: null, value: v }]; }) : [];
}
