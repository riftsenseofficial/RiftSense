import { useDDragon } from '../../hooks/useDDragon';
import { ROLES, ROLE_LABEL, type Role } from '../../engine/types';
import type { ChampSelectSession } from '../../types/lcu';
import DdIcon from '../DdIcon';

/** Enemy team slots (only what the client reveals: locked picks and, in some queues, hovers). */
export default function EnemySlots({ session }: { session: Pick<ChampSelectSession, 'theirTeam'> }) {
  const dd = useDDragon();
  const team = [...session.theirTeam].sort((a, b) => a.cellId - b.cellId);

  return (
    <section aria-label="Enemy team" className="rounded-xl border border-line bg-obsidian-card p-4">
      <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">Enemy team</h2>
      <ul className="flex flex-col gap-1.5">
        {team.map((p) => {
          const id = p.championId || p.hoveredChampionId;
          const role = (ROLES as string[]).includes(p.assignedPosition) ? ROLE_LABEL[p.assignedPosition as Role] : '';
          return (
            <li key={p.cellId} className="flex items-center gap-3 rounded-lg bg-obsidian-raised px-3 py-2">
              <DdIcon src={dd.champion(id)?.iconUrl} alt={id ? dd.championName(id) : 'Not revealed'} size={34} className="ring-1 ring-status-danger/50" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-semibold">{id ? dd.championName(id) : 'Not revealed'}</p>
                {role && <p className="text-[11px] text-ink-muted">{role}</p>}
              </div>
              <span className="text-[11px] font-semibold text-ink-muted">{p.locked ? 'Locked' : id ? 'Hovering' : 'Picking…'}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
