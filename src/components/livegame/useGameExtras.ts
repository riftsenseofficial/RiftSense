import { invoke } from '@tauri-apps/api/core';
import { useEffect, useMemo, useState } from 'react';
import type { DDragon } from '../../hooks/useDDragon';
import { isTauri } from '../../lib/tauri';
import { getDDragonState } from '../../services/ddragon';
import type { LiveGame } from '../../types/live';

/** Per champion (numeric id): summoner spell keys and keystone / secondary tree, when known. */
export interface SeatExtras {
  spells: number[];
  keystoneId: number | null;
  secondaryTreeId: number | null;
}

export interface GameExtras {
  byChampion: Map<number, SeatExtras>;
  /** "Ranked Solo/Duo", from the client's gameflow session. */
  queue: string | null;
}

const ACTIVE = new Set(['GameStart', 'InProgress', 'Reconnect']);

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Icons for the Live Game cards: summoner spells from the League client's gameflow session
 * (loading screen), then spells + keystone of every player from the Live Client API once the
 * match runs. Icons only: nothing here tracks or times enemy spells.
 */
export function useGameExtras(phase: string, live: LiveGame | null, dd: DDragon): GameExtras {
  const [session, setSession] = useState<{ sel: any[]; queue: string | null } | null>(null);

  useEffect(() => {
    if (!isTauri() || !ACTIVE.has(phase)) {
      setSession(null);
      return;
    }
    let alive = true;
    const read = () =>
      void invoke<any>('lcu_read', { path: '/lol-gameflow/v1/session' })
        .then((s) => {
          if (!alive) return;
          const gd = s?.gameData;
          setSession({
            sel: Array.isArray(gd?.playerChampionSelections) ? gd.playerChampionSelections : [],
            queue: gd?.queue?.description || gd?.queue?.shortName || null,
          });
        })
        .catch(() => undefined);
    read();
    const id = window.setInterval(read, 8000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [phase]);

  return useMemo(() => {
    const byChampion = new Map<number, SeatExtras>();
    for (const c of session?.sel ?? []) {
      const champ = Number(c?.championId ?? 0);
      if (!champ) continue;
      byChampion.set(champ, { spells: [Number(c.spell1Id ?? 0), Number(c.spell2Id ?? 0)].filter(Boolean), keystoneId: null, secondaryTreeId: null });
    }
    if (live && dd.ready) {
      const spellKey = new Map<string, number>();
      for (const s of Object.values(getDDragonState().data?.spells ?? {})) spellKey.set(s.id, s.key);
      for (const p of live.players) {
        const champ = (p.championId && dd.championBySlug(p.championId)?.key) || dd.allChampions().find((c) => c.name === p.championName)?.key;
        if (!champ) continue;
        const prev = byChampion.get(champ);
        const spells = (p.spellIds ?? []).map((id) => spellKey.get(id) ?? 0).filter(Boolean);
        byChampion.set(champ, {
          spells: spells.length ? spells : (prev?.spells ?? []),
          keystoneId: p.keystoneId || null,
          secondaryTreeId: p.secondaryTreeId || null,
        });
      }
    }
    return { byChampion, queue: session?.queue ?? null };
  }, [session, live, dd]);
}
