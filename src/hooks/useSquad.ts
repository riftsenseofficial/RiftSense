import { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useLcu } from '../context/LcuContext';
import { saveFavourites, savedFavourites, topPlayed } from '../lib/favourites';
import { findLiveChampion } from '../lib/liveChampion';
import { isTauri } from '../lib/tauri';
import { useScouting } from '../scouting/store';
import { DDRAGON_CDN } from '../services/ddragon';
import { META_ROLES, tierRows, useTierList, type Tier } from '../services/metaApi';
import type { ResolvedChampion } from '../types/ddragon';
import { useDDragon } from './useDDragon';
import { useLiveGame } from './useLiveGame';
import { useMatchHistory } from './useMatchHistory';

/** ready = in game / locked in / in the lobby, busy = still choosing or loading, down = dead, idle = no live state (champions). */
export type SquadStatus = 'ready' | 'busy' | 'down' | 'idle';

export interface SquadMember {
  key: string;
  /** Player name, or null when Riot hides it (ranked champion select). */
  name: string | null;
  riotId: string | null;
  champion: string | null;
  slug: string | null;
  icon: string | null;
  status: SquadStatus;
  /** One short line for the tooltip. */
  note: string;
}

export interface Squad {
  kind: 'team' | 'favourites' | 'meta';
  members: SquadMember[];
}

const LOBBY_PHASES = new Set(['Lobby', 'Matchmaking', 'ReadyCheck']);
const LOADING_PHASES = new Set(['GameStart', 'InProgress', 'Reconnect']);
const LOBBY_POLL_MS = 5_000;
const TIER_RANK: Record<Tier, number> = { 'S+': 0, S: 1, A: 2, B: 3, C: 4, D: 5 };

interface LobbyMember {
  puuid: string;
  name: string | null;
  tag: string | null;
  iconId: number | null;
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : null);

/** Party members before champion select, read from the League client (read-only). */
function useLobbyMembers(active: boolean, myPuuid: string | undefined): LobbyMember[] {
  const [members, setMembers] = useState<LobbyMember[]>([]);
  useEffect(() => {
    if (!active || !isTauri()) {
      setMembers([]);
      return;
    }
    let alive = true;
    const known = new Map<string, LobbyMember>();
    const load = async () => {
      try {
        const list = await invoke<unknown>('lcu_read', { path: '/lol-lobby/v2/lobby/members' });
        const out: LobbyMember[] = [];
        for (const raw of Array.isArray(list) ? (list as Record<string, unknown>[]) : []) {
          const puuid = str(raw.puuid);
          if (!puuid || puuid === myPuuid) continue;
          let m = known.get(puuid);
          if (!m) {
            const s = await invoke<Record<string, unknown> | null>('lcu_read', { path: `/lol-summoner/v2/summoners/puuid/${encodeURIComponent(puuid)}` }).catch(() => null);
            m = { puuid, name: str(s?.gameName), tag: str(s?.tagLine), iconId: Number(s?.profileIconId ?? raw.summonerIconId) || null };
            if (m.name) known.set(puuid, m);
          }
          out.push(m);
        }
        if (alive) setMembers(out);
      } catch {
        // Client closing or no lobby right now: the next round tries again.
        if (alive) setMembers([]);
      }
    };
    void load();
    const id = window.setInterval(() => void load(), LOBBY_POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [active, myPuuid]);
  return members;
}

/**
 * Right rail (v2.6.0): teammates from the game, loading screen, champion select or lobby, whichever
 * is live now. Without any of them: your most played champions, then this patch's best per role.
 */
export function useSquad(): Squad {
  const { gameflow, champSelect, summoner } = useLcu();
  const { game } = useLiveGame();
  const scouting = useScouting();
  const dd = useDDragon();
  const lobby = useLobbyMembers(LOBBY_PHASES.has(gameflow), summoner?.puuid);

  const { matches } = useMatchHistory(20);
  const [favourites, setFavourites] = useState(savedFavourites);
  useEffect(() => {
    const top = topPlayed(matches, 6);
    if (!top.length) return;
    saveFavourites(top);
    setFavourites(top);
  }, [matches]);

  const tl = useTierList('ranked');

  return useMemo<Squad>(() => {
    const champ = (c: ResolvedChampion | undefined) => ({ champion: c?.name ?? null, slug: c?.id ?? null, icon: c?.iconUrl ?? null });

    if (game && game.gameMode !== 'TFT') {
      const me = game.players.find((p) => p.isActive) ?? game.players.find((p) => p.riotId && p.riotId === game.active?.riotId);
      const team = me ? game.players.filter((p) => p !== me && p.team === me.team) : [];
      if (team.length) {
        const all = dd.allChampions();
        return {
          kind: 'team',
          members: team.map((p, i) => {
            const c = champ(findLiveChampion(all, p));
            return {
              ...c,
              key: p.riotId || `${p.championName}-${i}`,
              name: p.riotId.split('#')[0] || p.summonerName || null,
              riotId: p.isBot ? null : p.riotId || null,
              champion: c.champion ?? p.championName,
              status: p.isDead ? 'down' : 'ready',
              note: p.isDead ? `Dead, back in ${Math.ceil(p.respawnTimer)} s` : `${p.kills} / ${p.deaths} / ${p.assists}`,
            };
          }),
        };
      }
    }

    if (gameflow === 'ChampSelect' && champSelect) {
      const team = champSelect.myTeam.filter((p) => !p.isLocal);
      if (team.length)
        return {
          kind: 'team',
          members: team.map((p) => ({
            ...champ(dd.champion(p.championId || p.hoveredChampionId)),
            key: `cell-${p.cellId}`,
            name: p.gameName || null,
            riotId: p.gameName ? `${p.gameName}#${p.tagLine}` : null,
            status: p.locked ? 'ready' : 'busy',
            note: p.locked ? 'Locked in' : 'Still choosing',
          })),
        };
    }

    if (LOADING_PHASES.has(gameflow) && scouting.report) {
      const team = scouting.report.my_team.filter((p) => !p.is_me);
      if (team.length)
        return {
          kind: 'team',
          members: team.map((p, i) => ({
            ...champ(dd.champion(p.champion_id)),
            key: p.riot_id ?? `seat-${i}`,
            name: p.riot_id?.split('#')[0] ?? null,
            riotId: p.riot_id,
            status: 'busy',
            note: 'Loading screen',
          })),
        };
    }

    if (lobby.length)
      return {
        kind: 'team',
        members: lobby.map((m) => ({
          key: m.puuid,
          name: m.name,
          riotId: m.name && m.tag ? `${m.name}#${m.tag}` : null,
          champion: null,
          slug: null,
          icon: m.iconId && dd.version ? `${DDRAGON_CDN}/cdn/${dd.version}/img/profileicon/${m.iconId}.png` : null,
          status: 'ready',
          note: 'In your lobby',
        })),
      };

    const card = (c: ResolvedChampion, note: string): SquadMember => ({ ...champ(c), key: c.id, name: null, riotId: null, status: 'idle', note });
    const mine = favourites.map((id) => dd.champion(id)).filter((c): c is ResolvedChampion => Boolean(c));
    if (mine.length) return { kind: 'favourites', members: mine.map((c) => card(c, 'Your favourite')) };

    const rows = tierRows(tl.data)
      .filter((r) => dd.championBySlug(r.slug))
      .sort((a, b) => TIER_RANK[a.tier] - TIER_RANK[b.tier] || b.winRate - a.winRate);
    const slugs = new Set(META_ROLES.flatMap((role) => rows.find((r) => r.role === role)?.slug ?? []));
    return { kind: 'meta', members: [...slugs].map((s) => card(dd.championBySlug(s)!, 'Top pick this patch')) };
  }, [game, gameflow, champSelect, scouting.report, lobby, favourites, tl.data, dd]);
}
