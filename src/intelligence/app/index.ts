import { invoke } from '@tauri-apps/api/core';
import type { MatchSummary as AppMatch, MatchTimeline as AppTimeline } from '../../types/match';
import { SEASON_START_MS } from '../../lib/matchModes';
import { DDRAGON_CDN, getAllItems } from '../../services/ddragon';
import { riotCall, tftMatchesPath } from '../../services/playerApi';
import { isTauri } from '../../lib/tauri';
import { patchesFromVersions, type AnalysisJob, type GameId } from '../core/index.ts';
import { DataStore, JobQueue, TtlCache } from '../data/index.ts';
import { CoachingMemory, type CoachingReport, type GameCalendar, type WindowKind } from '../memory/index.ts';
import { rankBenchmark } from './benchmark.ts';
import { ANALYZERS, LolStore, analyzeHistory, type LolSource } from '../lol/index.ts';
import { CoachStore } from '../coach/store.ts';
import { appStorage } from './storage.ts';
import { syncHistory, syncTftJournal, syncTftMatches, type LocalPlayer, type SyncSource, type TftLoad, type TftPage } from './sync.ts';

/** RiftSense Intelligence inside the app: everything local, no key, no AI provider, no server needed. */

let inGame = false;
let tier: string | null = null;
const calendar: GameCalendar = { currentPatch: null, previousPatch: null, tftSet: null, seasonStart: { lol: SEASON_START_MS, tft: null } };
const cache = new TtlCache(5);

export const data = new DataStore(appStorage);
export const memory = new CoachingMemory(appStorage, data, {
  calendar: () => calendar,
  benchmark: (metricId, game, role) => rankBenchmark(tier)(metricId, game, role),
  knownMetric: (id, game) => game === 'lol' && ANALYZERS.has(id),
});
export const lol = new LolStore(appStorage, data);
export const coach = new CoachStore(appStorage, data);
export const jobs = new JobQueue({ mayRun: () => !inGame, retry: { attempts: 5, baseMs: 3000 } });

const source: SyncSource = {
  recentMatches: (count, beg) => invoke<AppMatch[]>('get_recent_matches', { count, beg }),
  timeline: (gameId, participantId) => invoke<AppTimeline | null>('get_match_timeline', { gameId, participantId }),
  tftJournal: () => localStorage.getItem('riftsense:tft:ranked-journal:v1'),
  now: () => Date.now(),
};

const lcu = (path: string) => invoke<unknown>('lcu_read', { path });

/** Where full matches come from. `connected` = the League client is running. */
export const lolSource = (connected: boolean): LolSource => ({
  riot: (id) => riotCall(`/api/v1/players/match/${encodeURIComponent(id)}/full`, 'riot_match_full', { matchId: id }),
  client: connected && isTauri()
    ? async (gameId) => {
        const match = await lcu(`/lol-match-history/v1/games/${gameId}`);
        const timeline = await lcu(`/lol-match-history/v1/game-timelines/${gameId}`).catch(() => null);
        return { match, timeline };
      }
    : null,
  // Boots and components are not "completed items": three steps deep and expensive.
  completedItems: () => {
    const items = getAllItems();
    return items.length ? new Set(items.filter((i) => i.depth >= 3 && i.gold >= 2000).map((i) => i.id)) : null;
  },
  now: () => Date.now(),
});

export const lolPlayerId = async (puuid: string): Promise<string | null> =>
  (await data.players()).find((p) => p.aliases.some((a) => a.kind === 'lcu_puuid' && a.value === puuid))?.playerId ?? null;

/** Nothing runs while a game is on: no work during play and nothing that could become live advice. */
export function setGameState(playing: boolean, rank: string | null): void {
  inGame = playing;
  tier = rank;
  jobs.resume();
}

export function requestSync(profileId: string, player: LocalPlayer, finishedGame: number | null = null): Promise<AnalysisJob[]> {
  return Promise.all([
    jobs.enqueue('sync-history', `${profileId}:${player.puuid}:${finishedGame ?? ''}`, () => syncHistory(data, memory, source, profileId, player, finishedGame)),
    // After the sync in the same queue, so the new matches are already there.
    jobs.enqueue('analyze-lol', player.puuid, async () => {
      const id = await lolPlayerId(player.puuid);
      if (id) await analyzeHistory(data, lol, lolSource(true), id, () => !inGame);
    }),
    jobs.enqueue('sync-tft-journal', profileId, () => syncTftJournal(data, memory, source, profileId)),
  ]);
}

/** The signed-in player's own finished TFT matches, on a click. Not while a game is on. */
export function loadTftMatches(profileId: string, player: LocalPlayer, start: number): Promise<TftLoad> {
  if (inGame) return Promise.reject(new Error('playing'));
  const page = (from: number, count: number) => riotCall<TftPage>(tftMatchesPath(player.gameName, player.tagLine, null, from, count), 'riot_tft_match_page', { gameName: player.gameName, tagLine: player.tagLine, platform: null, start: from, count });
  return syncTftMatches(data, memory, page, profileId, player, start, Date.now());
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
