import { useEffect } from 'react';
import { listen } from '@tauri-apps/api/event';
import { getSession } from '../../coach/supabase';
import { useLcu } from '../../context/LcuContext';
import { isTauri } from '../../lib/tauri';
import type { MatchEnded } from '../../types/match';

/** localStorage switch: "1" stops the background sync on this computer. */
const OFF_KEY = 'riftsense:intelligence:off';
const PLAYING = ['GameStart', 'InProgress', 'Reconnect'];

const enabled = (): boolean => {
  try {
    return isTauri() && localStorage.getItem(OFF_KEY) !== '1';
  } catch {
    return false;
  }
};
/** Loaded on demand: a problem in here can never stop the app from starting. */
const run = (f: (m: typeof import('./index')) => unknown): void => {
  import('./index').then(f).catch((e) => console.warn('[intelligence]', e));
};

/** Mounted once in App. Draws nothing: keeps the local coaching data up to date in the background. */
export function useIntelligenceSync(): void {
  const { status, summoner, ranked, gameflow } = useLcu();
  const playing = PLAYING.includes(gameflow);
  const tier = ranked?.soloDuo?.tier ?? null;
  const connected = status === 'connected';
  const { puuid = '', gameName = '', tagLine = '' } = summoner ?? {};

  useEffect(() => {
    if (enabled()) run((m) => m.setGameState(playing, tier));
  }, [playing, tier]);

  useEffect(() => {
    if (!enabled() || !connected || !puuid) return;
    const sync = (finished: number | null) =>
      run(async (m) => {
        const session = await getSession().catch(() => null);
        const done = await m.requestSync(session?.user.id ?? 'device', { puuid, gameName, tagLine }, finished);
        for (const j of done) if (j.status === 'failed') console.warn('[intelligence]', j.type, j.error);
      });
    sync(null);
    const off = listen<MatchEnded>('lcu:match-ended', (e) => sync(e.payload.gameId));
    return () => void off.then((u) => u()).catch(() => undefined);
  }, [connected, puuid, gameName, tagLine]);
}
