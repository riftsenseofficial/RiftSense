import { useCallback, useEffect, useState } from 'react';
import { getSession } from '../coach/supabase';
import { useLcu } from '../context/LcuContext';
import type { LolMatchValues, LolRecord, MatchRef, MatchReport, Participant } from '../intelligence/lol';
import type { TrainingObjective } from '../intelligence/core';
import { useDDragon } from './useDDragon';

export type LolCoachState =
  | { status: 'loading' }
  | { status: 'error'; code: 'offline' | 'not_found' | 'rate_limited' | 'invalid' }
  | { status: 'ready'; record: LolRecord; report: MatchReport; history: LolMatchValues[]; records: LolRecord[]; goals: TrainingObjective[] };

const codeOf = (e: unknown): Extract<LolCoachState, { status: 'error' }>['code'] => {
  const s = `${(e as { code?: string })?.code ?? ''} ${e instanceof Error ? e.message : String(e)}`;
  return /rate_limited/.test(s) ? 'rate_limited' : /not_found/.test(s) ? 'not_found' : /^invalid /.test(s) ? 'invalid' : 'offline';
};
const profileId = async (): Promise<string> => (await getSession().catch(() => null))?.user.id ?? 'device';

export interface LolCoach {
  state: LolCoachState;
  /** The match belongs to a known own account, so goals and comparison work. */
  own: boolean;
  retry: () => void;
  setRole: (role: Participant['role']) => void;
  startGoal: (g: { title: string; metric: string; comparison: 'at_least' | 'at_most'; value: number }) => Promise<void>;
  endGoal: (id: string, status: 'achieved' | 'dropped') => Promise<void>;
}

/** Full analysis of one match of the signed-in account. Loads nothing until `active`. */
export function useLolCoach(match: MatchRef | null, active: boolean): LolCoach {
  const { status, summoner } = useLcu();
  const { ready } = useDDragon();
  const connected = status === 'connected';
  const puuid = summoner?.puuid ?? '';
  const [state, setState] = useState<LolCoachState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [role, setRole] = useState<{ gameId: string; role: Participant['role'] } | null>(null);
  const gameId = match?.gameId ?? null;
  const chosen = role && role.gameId === gameId ? role.role : undefined;

  useEffect(() => {
    if (!active || !match) return;
    let cancelled = false;
    setState({ status: 'loading' });
    void (async () => {
      try {
        // Loaded on demand: the analysis is not part of the app's start.
        const [app, lol] = await Promise.all([import('../intelligence/app'), import('../intelligence/lol')]);
        const src = app.lolSource(connected);
        const playerId = puuid ? await app.lolPlayerId(puuid) : null;
        const opened = await lol.openMatch(app.lol, src, playerId, match);
        const { report, history } = await lol.analyzeAndSave(app.lol, { ...opened, now: Date.now(), role: chosen, completedItems: await src.completedItems(opened.record.patch.patch) });
        const records = (await app.lol.records(opened.playerId)).map((x) => x.record);
        const goals = await app.memory.inspect(await profileId()).then((m) => m.record.objectives.filter((o) => o.game === 'lol' && o.target), () => []);
        if (!cancelled) setState({ status: 'ready', record: opened.record, report, history, records, goals });
      } catch (e) {
        console.warn('[lol coach]', e);
        if (!cancelled) setState({ status: 'error', code: codeOf(e) });
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, gameId, match?.participantId, connected, puuid, attempt, chosen, ready]);

  const reloadGoals = useCallback(async () => {
    const app = await import('../intelligence/app');
    const m = await app.memory.inspect(await profileId());
    setState((s) => (s.status === 'ready' ? { ...s, goals: m.record.objectives.filter((o) => o.game === 'lol' && o.target) } : s));
  }, []);

  const own = state.status === 'ready' && state.report.playerId !== 'unknown';
  return {
    state, own,
    retry: () => setAttempt((n) => n + 1),
    setRole: (r) => gameId !== null && setRole({ gameId, role: r }),
    startGoal: async (g) => {
      if (state.status !== 'ready' || !own) return;
      const app = await import('../intelligence/app');
      const id = await profileId();
      await app.memory.linkPlayer(id, state.report.playerId);
      const topic = `lol:${state.report.role ?? 'any'}`;
      // One running goal at a time: five games are too few for two.
      for (const o of state.goals.filter((x) => x.status === 'active')) await app.memory.setObjectiveStatus(id, o.id, 'dropped');
      await app.memory.addObjective(id, { game: 'lol', title: g.title.slice(0, 160), topic, createdBy: 'coach', target: { metric: g.metric, comparison: g.comparison, value: g.value } });
      await reloadGoals();
    },
    endGoal: async (goalId, s) => {
      const app = await import('../intelligence/app');
      await app.memory.setObjectiveStatus(await profileId(), goalId, s);
      await reloadGoals();
    },
  };
}
