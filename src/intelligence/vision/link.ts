import type { MatchSummary } from '../core/index.ts';
import { knowledgeOf, teamOf, text, type Knowledge, type LolEvent, type LolRecord, type Text } from '../lol/model.ts';
import { roundLabel, isTft } from '../tft/history.ts';
import type { RoundEntry, RoundLog } from '../tft/review.ts';
import { at, championOf, good, type VisionReport } from './schema.ts';

/**
 * Connects a recording with an official match. A wrong link would put somebody else's numbers next to
 * the video, so it is made only when the data leaves no doubt; otherwise the user picks the match.
 */
export interface Candidate { matchId: string; playerId: string; playedAt: number | null }
export interface LinkResult { match: Candidate | null; reasons: Text[]; why: 'found' | 'none' | 'several' | 'too_little' | 'edited' }
const no = (why: LinkResult['why']): LinkResult => ({ match: null, reasons: [], why });
const edited = (r: VisionReport) => r.warnings.includes('edited_recording');

const KINDS: Record<string, (e: LolEvent, me: number) => boolean> = {
  kill: (e, me) => e.actor === me, death: (e, me) => e.victim === me, assist: (e, me) => e.assists.includes(me),
};
/** Seconds between the clock on the screen and Riot's time of the same event. */
export const CLOCK_TOLERANCE = 5;
const MIN_ALIGNED = 3;

export interface LolCandidate extends Candidate { record: LolRecord; championKey: string | null }

/** Kills, deaths and assists of the recording that have an official event at the same time. */
export function aligned(r: VisionReport, record: LolRecord): { hits: number; misses: number } {
  const used = new Set<LolEvent>();
  let hits = 0, misses = 0;
  for (const v of r.events) {
    const is = KINDS[v.kind];
    if (!is || v.game_clock === null || v.confidence <= 0.6) continue;
    const e = record.timeline?.events.find((x) => x.kind === 'kill' && !used.has(x) && is(x, record.me) && Math.abs(x.tMs / 1000 - v.game_clock!) <= CLOCK_TOLERANCE);
    if (e) { used.add(e); hits++; } else misses++;
  }
  return { hits, misses };
}

export function linkLol(r: VisionReport, all: LolCandidate[]): LinkResult {
  if (edited(r)) return no('edited');
  const seen = championOf(r);
  const scored = all.filter((c) => c.record.timeline && !(seen && c.championKey && seen !== c.championKey)).map((c) => ({ c, ...aligned(r, c.record) }));
  if (!r.events.some((e) => KINDS[e.kind] && e.game_clock !== null)) return no('too_little');
  const fit = scored.filter((s) => s.hits >= MIN_ALIGNED && s.misses <= 1);
  if (fit.length !== 1) return no(fit.length ? 'several' : 'none');
  const { c, hits, misses } = fit[0]!;
  return {
    match: { matchId: c.matchId, playerId: c.playerId, playedAt: c.playedAt }, why: 'found',
    reasons: [
      text(`${hits} of ${hits + misses} kills, deaths and assists happen at the same time in the official data.`, `${hits} od ${hits + misses} ubistava, smrti i asistencija ima isto vrijeme u zvaničnim podacima.`),
      ...(seen && c.championKey ? [text('Same champion.', 'Isti šampion.')] : []),
    ],
  };
}

const placementOf = (r: VisionReport): number | null => {
  const p = r.events.find((e) => e.kind === 'elimination')?.after as { placement?: unknown } | undefined;
  return typeof p?.placement === 'number' ? p.placement : null;
};
export function linkTft(r: VisionReport, all: MatchSummary[]): LinkResult {
  if (edited(r)) return no('edited');
  const place = placementOf(r), stage = good(r, 'stage').pop()?.value, level = good(r, 'level').pop()?.value;
  if (place === null || typeof stage !== 'string' || typeof level !== 'number') return no('too_little');
  const fit = all.filter(isTft).filter((m) => m.stats.placement === place && m.stats.level === level && roundLabel(m.stats.lastRound) === stage);
  if (fit.length !== 1) return no(fit.length ? 'several' : 'none');
  const m = fit[0]!;
  return {
    match: { matchId: m.identity.matchId, playerId: m.playerId, playedAt: m.playedAt }, why: 'found',
    reasons: [text(`Only this saved match ended in place ${place}, at level ${level}, in round ${stage}.`, `Samo se ovaj sačuvani meč završio na ${place}. mjestu, na nivou ${level}, u rundi ${stage}.`)],
  };
}

export interface OfficialNote { tMs: number; text: Text; knowledge: Knowledge }
/**
 * Official events around a moment of the video. `knowledge` keeps the border between what the player
 * could know then and what only the data written after the game shows.
 */
export function officialAround(record: LolRecord, fromClock: number, toClock: number, limit = 12): OfficialNote[] {
  const mine = teamOf(record.me), out: OfficialNote[] = [];
  for (const e of record.timeline?.events ?? []) {
    const s = e.tMs / 1000;
    if (s < fromClock || s > toClock || !['kill', 'monster', 'building'].includes(e.kind)) continue;
    const knowledge = knowledgeOf(e, record.me, mine), own = e.team === mine;
    const t = e.kind === 'kill'
      ? e.victim === record.me ? text('You died.', 'Poginuo si.') : e.actor === record.me ? text('You got a kill.', 'Ubio si protivnika.')
        : e.assists.includes(record.me) ? text('You got an assist.', 'Asistirao si.') : own ? text('Your team got a kill.', 'Tvoj tim je ubio protivnika.') : text('The enemy team got a kill.', 'Protivnički tim je nekog ubio.')
      : e.kind === 'monster' ? own ? text(`Your team took ${name(e)}.`, `Tvoj tim je uzeo ${name(e)}.`) : text(`The enemy team took ${name(e)}.`, `Protivnički tim je uzeo ${name(e)}.`)
        : own ? text(`Your team destroyed ${name(e)}.`, `Tvoj tim je srušio ${name(e)}.`) : text(`The enemy team destroyed ${name(e)}.`, `Protivnički tim je srušio ${name(e)}.`);
    out.push({ tMs: e.tMs, text: t, knowledge });
  }
  return out.slice(0, limit);
}
const name = (e: LolEvent): string => (e.subType ?? e.type ?? '?').toLowerCase().replace(/_/g, ' ');

/** Rounds for the TFT economy review. Only what was on the screen; rerolls and bought XP stay unknown. */
export function roundLog(r: VisionReport, match: Candidate): RoundLog {
  const rounds = new Map<string, RoundEntry>();
  if (!edited(r)) {
    for (const f of r.events) {
      if (f.kind !== 'combat' || !f.stage || !/^[1-9]-[1-7]$/.test(f.stage) || rounds.has(f.stage)) continue;
      const num = (field: string): number | null => { const v = at(r, field, f.t)?.value; return typeof v === 'number' ? v : null; };
      const lost = r.events.some((e) => e.kind === 'health_loss' && f.t_end !== null && e.t >= f.t && e.t <= f.t_end + 8);
      // No health lost does not prove a win: the health bar may just not have been readable.
      rounds.set(f.stage, { round: f.stage, goldAtFight: num('gold'), level: num('level'), health: num('health'), rerolls: null, xpBought: null, result: lost ? 'loss' : null });
    }
  }
  return { matchId: match.matchId, playerId: match.playerId, source: 'recording', rounds: [...rounds.values()] };
}
