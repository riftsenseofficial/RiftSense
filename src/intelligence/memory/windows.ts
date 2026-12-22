import type { GameId, MatchSummary } from '../core/index.ts';
import type { WindowKind } from './schema.ts';

/** What "now" is, supplied by the app. Unknown stays null and makes the window unavailable. */
export interface GameCalendar {
  currentPatch: string | null;
  previousPatch: string | null;
  tftSet: number | null;
  seasonStart: Record<GameId, number | null>;
}

export interface Window {
  kind: WindowKind;
  /** "partial": fewer matches than asked, or some matches could not be placed. */
  status: 'ok' | 'partial' | 'unavailable';
  matches: MatchSummary[];
  reasons: string[];
}

/** `matches` are the ones that count, newest first. */
export function selectWindow(kind: WindowKind, game: GameId, matches: MatchSummary[], cal: GameCalendar): Window {
  const done = (found: MatchSummary[], reasons: string[]): Window => ({ kind, matches: found, reasons, status: reasons.length ? 'partial' : 'ok' });
  const unavailable = (reason: string): Window => ({ kind, matches: [], reasons: [reason], status: 'unavailable' });
  /** Matches for which `known` holds are tested; the others are reported, not guessed. */
  const by = (known: (m: MatchSummary) => boolean, test: (m: MatchSummary) => boolean, what: string): Window => {
    const unknown = matches.filter((m) => !known(m)).length;
    if (matches.length && unknown === matches.length) return unavailable(`no match has a known ${what}`);
    return done(matches.filter((m) => known(m) && test(m)), unknown ? [`${unknown} matches have no known ${what}`] : []);
  };

  switch (kind) {
    case 'current_patch':
    case 'previous_patch': {
      const patch = kind === 'current_patch' ? cal.currentPatch : cal.previousPatch;
      return patch ? by((m) => m.patch.patch !== null, (m) => m.patch.patch === patch, 'patch') : unavailable('the patch is not known');
    }
    case 'current_tft_set':
      if (game !== 'tft') return unavailable('only TFT has sets');
      return cal.tftSet ? by((m) => m.patch.tftSet !== null, (m) => m.patch.tftSet === cal.tftSet, 'set') : unavailable('the current set is not known');
    case 'current_season': {
      const start = cal.seasonStart[game];
      return start ? by((m) => m.playedAt !== null, (m) => m.playedAt! >= start, 'date') : unavailable('the season start is not known');
    }
    default: {
      const n = Number(kind.slice('last_'.length));
      const dated = matches.filter((m) => m.playedAt !== null);
      const found = dated.slice(0, n);
      const reasons = found.length < n ? [`only ${found.length} of ${n} matches`] : [];
      if (dated.length < matches.length) reasons.push(`${matches.length - dated.length} matches have no known date`);
      return done(found, reasons);
    }
  }
}
