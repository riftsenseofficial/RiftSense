import { useEffect, useState } from 'react';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { isTauri } from '../lib/tauri';
import type { ClientStatus } from '../types';
import type {
  ChampSelectSession,
  GameflowPhase,
  LcuData,
  LcuSnapshot,
  RankedStats,
  Summoner,
} from '../types/lcu';

/** Preview data for `npm run dev` in a plain browser (no Tauri, so no LCU). */
const MOCK: LcuData = {
  status: 'connected',
  summoner: {
    summonerId: 0,
    accountId: 0,
    gameName: 'Dukz',
    tagLine: 'EUW',
    summonerLevel: 247,
    profileIconId: 29,
    puuid: 'mock',
    percentToNextLevel: 42,
  },
  ranked: {
    soloDuo: { queue: 'RANKED_SOLO_5x5', tier: 'Emerald', division: 'II', leaguePoints: 64, wins: 112, losses: 91, isProvisional: false },
    tft: { queue: 'RANKED_TFT', tier: 'Diamond', division: 'IV', leaguePoints: 12, wins: 40, losses: 38, isProvisional: false },
  },
  gameflow: 'None',
  champSelect: null,
};

/**
 * Single source of truth for everything the Rust LCU bridge sends.
 * Mount it ONCE (see LcuProvider) and read it anywhere with `useLcu()`.
 *
 * Event payloads always win over the initial `lcu_snapshot` hydration, so a fast event can never
 * be overwritten by a slightly older snapshot.
 */
export function useLcuData(): LcuData {
  const live = isTauri();
  const [status, setStatus] = useState<ClientStatus>(live ? 'searching' : MOCK.status);
  const [summoner, setSummoner] = useState<Summoner | null>(live ? null : MOCK.summoner);
  const [ranked, setRanked] = useState<RankedStats | null>(live ? null : MOCK.ranked);
  const [gameflow, setGameflow] = useState<GameflowPhase>('None');
  const [champSelect, setChampSelect] = useState<ChampSelectSession | null>(null);

  useEffect(() => {
    if (!isTauri()) return;

    let cancelled = false;
    const touched = new Set<string>();
    const unlisteners: UnlistenFn[] = [];

    const on = async <T>(event: string, key: string, set: (v: T) => void) => {
      const un = await listen<T>(event, (e) => {
        touched.add(key);
        set(e.payload);
      });
      // StrictMode / fast unmount: the effect may already be cleaned up when listen() resolves.
      if (cancelled) un();
      else unlisteners.push(un);
    };

    void (async () => {
      await Promise.all([
        on<ClientStatus>('lcu:status', 'status', setStatus),
        on<Summoner | null>('lcu:summoner', 'summoner', setSummoner),
        on<RankedStats | null>('lcu:ranked', 'ranked', setRanked),
        on<GameflowPhase>('lcu:gameflow', 'gameflow', setGameflow),
        on<ChampSelectSession | null>('lcu:champ-select', 'champSelect', setChampSelect),
      ]);
      if (cancelled) return;

      try {
        const snap = await invoke<LcuSnapshot>('lcu_snapshot');
        if (cancelled) return;
        if (!touched.has('status')) setStatus(snap.status);
        if (!touched.has('summoner')) setSummoner(snap.summoner);
        if (!touched.has('ranked')) setRanked(snap.ranked);
        if (!touched.has('gameflow')) setGameflow(snap.gameflow);
        if (!touched.has('champSelect')) setChampSelect(snap.champSelect);
      } catch {
        /* backend without the LCU bridge: stay on defaults */
      }
    })();

    return () => {
      cancelled = true;
      unlisteners.forEach((un) => un());
    };
  }, []);

  return { status, summoner, ranked, gameflow, champSelect };
}
