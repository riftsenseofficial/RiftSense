import { useEffect, useRef } from 'react';
import { useLcu } from '../context/LcuContext';
import { useLiveGame } from '../hooks/useLiveGame';
import { isTauri } from '../lib/tauri';
import type { ChampSelectSession } from '../types/lcu';
import { localLoadingReport, localLobbyReport } from './local';
import { clearScouting, getScouting, setScouting } from './store';

const LOADING_PHASES = new Set(['GameStart', 'InProgress', 'Reconnect']);
const IDLE_PHASES = new Set(['None', 'Lobby', 'Matchmaking', 'ReadyCheck', 'EndOfGame']);
/** Champion select: wait for picks to settle, and never more often than this. */
const LOBBY_DEBOUNCE_MS = 2500;
const LOBBY_MIN_GAP_MS = 8000;
/** Loading screen: retry while the client doesn't list every player yet. */
const LIVE_RETRY_MS = 10_000;
const LIVE_GIVE_UP_MS = 5 * 60_000;

function lobbyKeyOf(cs: ChampSelectSession): string {
  const seat = (p: ChampSelectSession['myTeam'][number]) => [p.puuid, p.championId || p.hoveredChampionId, p.assignedPosition, p.isLocal];
  return JSON.stringify([cs.myTeam.map(seat), cs.theirTeam.map(seat)]);
}

/**
 * Mount once in the main window. Everything is computed on this PC from the League client (see
 * scouting/local.ts), no server needed: champion select -> your team + enemy champions; loading
 * screen -> all 10 players. The result goes to the scouting store, which the Live Draft panel and
 * the overlay (Pre-Game Scouting module) read.
 */
export function useScoutingWatcher(): void {
  const lcu = useLcu();
  const live = useLiveGame();
  const phase = lcu.gameflow;
  const cs = lcu.champSelect;
  const myPuuid = lcu.summoner?.puuid ?? null;
  const myRiotId = lcu.summoner ? `${lcu.summoner.gameName}#${lcu.summoner.tagLine}` : null;

  // Phase changes: reset between games.
  const lastPhase = useRef<string | null>(null);
  useEffect(() => {
    const prev = lastPhase.current;
    lastPhase.current = phase;
    if (prev !== null && prev !== phase && IDLE_PHASES.has(phase)) clearScouting();
  }, [phase]);

  // Champion select.
  const lobbyKey = cs && phase === 'ChampSelect' ? lobbyKeyOf(cs) : null;
  const csRef = useRef(cs);
  csRef.current = cs;
  const lastLobbyAt = useRef(0);
  useEffect(() => {
    if (!isTauri() || !lobbyKey) return;
    let alive = true;
    const wait = Math.max(LOBBY_DEBOUNCE_MS, lastLobbyAt.current + LOBBY_MIN_GAP_MS - Date.now());
    const id = window.setTimeout(async () => {
      const session = csRef.current;
      if (!session) return;
      lastLobbyAt.current = Date.now();
      if (!getScouting().report) setScouting({ status: 'loading', error: null });
      try {
        const report = await localLobbyReport(session);
        if (alive && report) setScouting({ status: 'ready', report, error: null });
      } catch (e) {
        if (alive && !getScouting().report) setScouting({ status: 'error', error: String(e) });
      }
    }, wait);
    return () => {
      alive = false;
      window.clearTimeout(id);
    };
  }, [lobbyKey]);

  // Loading screen / in game: all 10 players, retried until complete (or 5 min).
  const inGame = LOADING_PHASES.has(phase);
  const livePlayers = live.game?.players?.length ?? 0;
  const liveRef = useRef(live.game?.players ?? null);
  liveRef.current = live.game?.players ?? null;
  useEffect(() => {
    if (!isTauri() || !inGame) return;
    if (getScouting().report?.phase === 'loading' && !getScouting().report?.partial) return;
    let alive = true;
    let timer = 0;
    const started = Date.now();
    const attempt = async () => {
      if (getScouting().report?.phase !== 'loading') setScouting({ status: getScouting().report ? 'ready' : 'waiting' });
      let report = null;
      try {
        report = await localLoadingReport(myPuuid, myRiotId, liveRef.current);
      } catch (e) {
        console.warn('[scouting] loading report failed:', e);
      }
      if (!alive) return;
      const complete = report && report.enemy_team.length > 0 && !report.partial;
      if (report && report.enemy_team.length > 0) setScouting({ status: 'ready', report, error: null });
      if (!complete && Date.now() - started < LIVE_GIVE_UP_MS) timer = window.setTimeout(attempt, LIVE_RETRY_MS);
      else if (!report && !getScouting().report) setScouting({ status: 'error', error: 'no_players' });
    };
    timer = window.setTimeout(attempt, 1500);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
    // A new Live Client player list (game finished loading) is a reason to try again.
  }, [inGame, myPuuid, livePlayers > 0]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** Renders nothing; mounts the watcher inside the LCU provider. */
export function ScoutingWatcher(): null {
  useScoutingWatcher();
  return null;
}
