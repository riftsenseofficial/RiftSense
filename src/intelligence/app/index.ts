import { invoke } from '@tauri-apps/api/core';
import type { MatchSummary as AppMatch, MatchTimeline as AppTimeline } from '../../types/match';
import { SEASON_START_MS } from '../../lib/matchModes';
import { DDRAGON_CDN } from '../../services/ddragon';
import { patchesFromVersions, type AnalysisJob, type GameId } from '../core/index.ts';
import { DataStore, JobQueue, TtlCache } from '../data/index.ts';
import { CoachingMemory, type CoachingReport, type GameCalendar, type WindowKind } from '../memory/index.ts';
import { rankBenchmark } from './benchmark.ts';
import { appStorage } from './storage.ts';
import { syncHistory, syncTftJournal, type LocalPlayer, type SyncSource } from './sync.ts';

/** RiftSense Intelligence inside the app: everything local, no key, no AI provider, no server needed. */

let inGame = false;
let tier: string | null = null;
const calendar: GameCalendar = { currentPatch: null, previousPatch: null, tftSet: null, seasonStart: { lol: SEASON_START_MS, tft: null } };
const cache = new TtlCache(5);

export const data = new DataStore(appStorage);
export const memory = new CoachingMemory(appStorage, data, {
  calendar: () => calendar,
  benchmark: (metricId, game, role) => rankBenchmark(tier)(metricId, game, role),
});
export const jobs = new JobQueue({ mayRun: () => !inGame, retry: { attempts: 5, baseMs: 3000 } });

const source: SyncSource = {
  recentMatches: (count, beg) => invoke<AppMatch[]>('get_recent_matches', { count, beg }),
  timeline: (gameId, participantId) => invoke<AppTimeline | null>('get_match_timeline', { gameId, participantId }),
  tftJournal: () => localStorage.getItem('riftsense:tft:ranked-journal:v1'),
  now: () => Date.now(),
};

/** Nothing runs while a game is on: no work during play and nothing that could become live advice. */
export function setGameState(playing: boolean, rank: string | null): void {
  inGame = playing;
  tier = rank;
  jobs.resume();
}

export function requestSync(profileId: string, player: LocalPlayer, finishedGame: number | null = null): Promise<AnalysisJob[]> {
  return Promise.all([
    jobs.enqueue('sync-history', `${profileId}:${player.puuid}:${finishedGame ?? ''}`, () => syncHistory(data, memory, source, profileId, player, finishedGame)),
    jobs.enqueue('sync-tft-journal', profileId, () => syncTftJournal(data, memory, source, profileId)),
  ]);
}

/** For a future screen: loads the patch list first. Offline, the patch windows are "unavailable". */
export async function coachingReport(profileId: string, playerId: string, game: GameId, window: WindowKind): Promise<CoachingReport> {
  try {
    const versions = await cache.get('versions', 6 * 3_600_000, async () => {
      const r = await fetch(`${DDRAGON_CDN}/api/versions.json`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return (await r.json()) as string[];
    });
    const { current, previous } = patchesFromVersions(versions);
    Object.assign(calendar, { currentPatch: current, previousPatch: previous });
  } catch (e) {
    console.warn('[intelligence] patch list not available', e);
  }
  return memory.report(profileId, playerId, game, window);
}
