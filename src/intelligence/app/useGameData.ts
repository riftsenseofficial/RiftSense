import { useEffect, useSyncExternalStore } from 'react';
import { listen } from '@tauri-apps/api/event';
import { useLcu } from '../../context/LcuContext';
import { isTauri } from '../../lib/tauri';
import { dataVersion, subscribe } from '../gamedata/registry.ts';
import { GAMEDATA_CHANGED } from './gamedataEvent.ts';

const PLAYING = ['GameStart', 'InProgress', 'Reconnect'];
const FIRST_MS = 15_000, EVERY_MS = 3 * 3_600_000;
/** Loaded on demand: a problem in here can never stop the app from starting. */
const run = (f: (m: typeof import('./gamedata')) => Promise<unknown>): void => { import('./gamedata').then(f).catch((e: unknown) => console.warn('[game data]', e)); };

/** A number that grows whenever published data changes: put it in the dependencies of what loads data. */
export const useGameData = (): number => useSyncExternalStore(subscribe, dataVersion, dataVersion);

/** Mounted once in App. Draws nothing: brings in published game data, never during a match. */
export function useGameDataSync(): void {
  const playing = PLAYING.includes(useLcu().gameflow);
  useEffect(() => run((m) => m.hydrateGameData()), []);
  useEffect(() => {
    run(async (m) => m.setPlaying(playing));
    if (playing) return;
    const sync = () => run((m) => m.syncGameData());
    const first = setTimeout(sync, FIRST_MS), every = setInterval(sync, EVERY_MS);
    return () => { clearTimeout(first); clearInterval(every); };
  }, [playing]);
}

/** For the overlay window: reads what the main window stored. */
export function useStoredGameData(): void {
  useEffect(() => {
    const read = () => run((m) => m.hydrateGameData());
    read();
    if (!isTauri()) return;
    const off = listen(GAMEDATA_CHANGED, read);
    return () => void off.then((u) => u()).catch(() => undefined);
  }, []);
}
