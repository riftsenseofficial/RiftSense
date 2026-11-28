import { useEffect, useRef } from 'react';
import { CoachApiError } from '../coach/api';
import { coachConfigured } from '../coach/config';
import { useLcu } from '../context/LcuContext';
import type { ChampSelectSession } from '../types/lcu';
import { getLiveScouting, postLobbyScouting, type LobbySeat } from './api';
import { clearScouting, getScouting, setScouting } from './store';

const LOADING_PHASES = new Set(['GameStart', 'InProgress', 'Reconnect']);
const IDLE_PHASES = new Set(['None', 'Lobby', 'Matchmaking', 'ReadyCheck', 'EndOfGame']);
/** Champion select: wait for picks to settle, and never more often than this. */
const LOBBY_DEBOUNCE_MS = 2500;
const LOBBY_MIN_GAP_MS = 8000;
/** Loading screen: Riot's spectator API lists the game a few seconds after it starts. */
const LIVE_RETRY_MS = 10_000;
const LIVE_GIVE_UP_MS = 5 * 60_000;

function seatsOf(cs: ChampSelectSession): LobbySeat[] {
  const seat = (team: 'ally' | 'enemy') => (p: ChampSelectSession['myTeam'][number]): LobbySeat => ({
    team,
    puuid: p.puuid || null,
    riot_id: p.gameName ? `${p.gameName}#${p.tagLine}` : null,
    champion_id: p.championId || p.hoveredChampionId || null,
    position: p.assignedPosition || null,
    is_me: p.isLocal,
  });
  return [...cs.myTeam.map(seat('ally')), ...cs.theirTeam.map(seat('enemy'))].slice(0, 10);
}

function fail(e: unknown): void {
  if (!(e instanceof CoachApiError)) return setScouting({ status: 'error', error: String(e) });
  if (e.status === 0) return setScouting({ status: 'offline', error: e.detail });
  if (e.status === 401) return setScouting({ status: 'signed-out', error: e.detail });
  if (e.status === 402 || e.status === 403) return setScouting({ status: 'locked', error: e.detail });
  setScouting({ status: 'error', error: e.detail });
}

/**
 * Mount once in the main window. Champion select -> POST the lobby the client shows (allies with
 * names, enemies usually champions only); loading screen -> GET the live game (all 10 players with names).
 * The result goes to the scouting store, which the Live Draft panel and the overlay read.
 */
export function useScoutingWatcher(): void {
  const lcu = useLcu();
  const phase = lcu.gameflow;
  const cs = lcu.champSelect;

  // Phase changes: reset between games.
  const lastPhase = useRef<string | null>(null);
  useEffect(() => {
    if (!coachConfigured) return;
    const prev = lastPhase.current;
    lastPhase.current = phase;
    if (prev !== null && prev !== phase && IDLE_PHASES.has(phase)) clearScouting();
  }, [phase]);

  // Champion select.
  const lobbyKey = cs && phase === 'ChampSelect' ? JSON.stringify(seatsOf(cs)) : null;
  const lastLobbyAt = useRef(0);
  useEffect(() => {
    if (!coachConfigured || !lobbyKey) return;
    let alive = true;
    const wait = Math.max(LOBBY_DEBOUNCE_MS, lastLobbyAt.current + LOBBY_MIN_GAP_MS - Date.now());
    const id = window.setTimeout(async () => {
      lastLobbyAt.current = Date.now();
      if (!getScouting().report) setScouting({ status: 'loading', error: null });
      try {
        const report = await postLobbyScouting(JSON.parse(lobbyKey) as LobbySeat[]);
        if (alive) setScouting({ status: 'ready', report, error: null });
      } catch (e) {
        if (alive) fail(e);
      }
    }, wait);
    return () => {
      alive = false;
      window.clearTimeout(id);
    };
  }, [lobbyKey]);

  // Loading screen / in game: one successful report per game.
  const inGame = LOADING_PHASES.has(phase);
  useEffect(() => {
    if (!coachConfigured || !inGame) return;
    let alive = true;
    let timer = 0;
    const started = Date.now();
    const attempt = async () => {
      if (getScouting().report?.phase !== 'loading') setScouting({ status: getScouting().report ? 'ready' : 'loading' });
      try {
        const report = await getLiveScouting();
        if (alive) setScouting({ status: 'ready', report, error: null });
        if (alive && report.partial && Date.now() - started < LIVE_GIVE_UP_MS) timer = window.setTimeout(attempt, 30_000);
      } catch (e) {
        if (!alive) return;
        const retry = e instanceof CoachApiError && (e.status === 404 || e.detail === 'riot_rate_limited');
        if (retry && Date.now() - started < LIVE_GIVE_UP_MS) {
          // Keep the champion select report on screen while Riot catches up.
          setScouting({ status: getScouting().report ? 'ready' : 'waiting', error: e instanceof CoachApiError ? e.detail : null });
          timer = window.setTimeout(attempt, LIVE_RETRY_MS);
        } else if (!getScouting().report) {
          fail(e);
        }
      }
    };
    timer = window.setTimeout(attempt, 1500);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [inGame]);
}

/** Renders nothing; mounts the watcher inside the LCU provider. */
export function ScoutingWatcher(): null {
  useScoutingWatcher();
  return null;
}
