import { useCallback, useMemo, useState } from 'react';
import { useDDragon } from './useDDragon';
import { ROLES, type Role } from '../engine/types';
import type { ChampSelectSession, CsPlayer } from '../types/lcu';

type Lineup = Partial<Record<Role, string>>; // role -> Data Dragon slug

export interface SimPreset {
  id: string;
  label: string;
  enemy: Lineup;
}

/** One-click enemy comps for testing the engine. */
export const ENEMY_PRESETS: SimPreset[] = [
  { id: 'dive', label: 'Heavy dive', enemy: { TOP: 'Camille', JUNGLE: 'JarvanIV', MIDDLE: 'Zed', BOTTOM: 'Samira', UTILITY: 'Leona' } },
  { id: 'poke', label: 'Poke', enemy: { TOP: 'Gnar', JUNGLE: 'Nidalee', MIDDLE: 'Xerath', BOTTOM: 'Caitlyn', UTILITY: 'Lux' } },
  { id: 'ap', label: 'AP heavy', enemy: { TOP: 'Gwen', JUNGLE: 'Elise', MIDDLE: 'Syndra', BOTTOM: 'Varus', UTILITY: 'Brand' } },
  { id: 'ad', label: 'AD + heal', enemy: { TOP: 'Aatrox', JUNGLE: 'Warwick', MIDDLE: 'Yasuo', BOTTOM: 'Draven', UTILITY: 'Alistar' } },
  { id: 'tank', label: 'Tanky', enemy: { TOP: 'Ornn', JUNGLE: 'Sejuani', MIDDLE: 'Galio', BOTTOM: 'Ashe', UTILITY: 'Braum' } },
];

/** Default allies: AD-heavy and short on AP, so the engine has something obvious to fix. */
const DEFAULT_ALLIES: Lineup = { TOP: 'Renekton', JUNGLE: 'LeeSin', BOTTOM: 'Jinx', UTILITY: 'Nautilus' };

export interface DraftSim {
  role: Role;
  setRole: (r: Role) => void;
  allies: Lineup;
  enemies: Lineup;
  setAlly: (role: Role, slug: string) => void;
  setEnemy: (role: Role, slug: string) => void;
  applyEnemyPreset: (presetId: string) => void;
  clear: () => void;
  /** A ChampSelectSession shaped exactly like the real LCU one. */
  session: ChampSelectSession;
}

/** Simulated champion select, so the whole pipeline can be tested without a running client. */
export function useDraftSim(): DraftSim {
  const dd = useDDragon();
  const [role, setRole] = useState<Role>('MIDDLE');
  const [allies, setAllies] = useState<Lineup>(DEFAULT_ALLIES);
  const [enemies, setEnemies] = useState<Lineup>(ENEMY_PRESETS[0]?.enemy ?? {});

  const setAlly = useCallback((r: Role, slug: string) => setAllies((a) => ({ ...a, [r]: slug || undefined })), []);
  const setEnemy = useCallback((r: Role, slug: string) => setEnemies((e) => ({ ...e, [r]: slug || undefined })), []);
  const applyEnemyPreset = useCallback((id: string) => {
    const preset = ENEMY_PRESETS.find((p) => p.id === id);
    if (preset) setEnemies(preset.enemy);
  }, []);
  const clear = useCallback(() => {
    setAllies({});
    setEnemies({});
  }, []);

  const session = useMemo<ChampSelectSession>(() => {
    const idOf = (slug?: string) => (slug ? (dd.championBySlug(slug)?.key ?? 0) : 0);
    const player = (cellId: number, r: Role, slug: string | undefined, isLocal: boolean): CsPlayer => {
      const id = isLocal ? 0 : idOf(slug);
      return {
        cellId, championId: id, hoveredChampionId: 0, locked: id !== 0, assignedPosition: r,
        puuid: '', gameName: '', tagLine: '', spell1Id: 0, spell2Id: 0, isLocal,
      };
    };
    const myTeam = ROLES.map((r, i) => player(i, r, allies[r], r === role));
    const theirTeam = ROLES.map((r, i) => player(i + 5, r, enemies[r], false));
    return {
      phase: 'BAN_PICK', timerEndsAtMs: null, isInfinite: true,
      localPlayerCellId: ROLES.indexOf(role), myTeam, theirTeam,
      bans: { myTeam: [], theirTeam: [] }, isCustomGame: false,
    };
  }, [dd, role, allies, enemies]);

  return { role, setRole, allies, enemies, setAlly, setEnemy, applyEnemyPreset, clear, session };
}
