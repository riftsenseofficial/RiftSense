import { useDDragon } from '../../hooks/useDDragon';
import { cx } from '../../lib/cx';
import { ROLES, ROLE_LABEL, type Role } from '../../engine/types';
import type { ChampSelectSession, CsPlayer } from '../../types/lcu';
import DdIcon from '../DdIcon';

interface AllySlotsProps {
  session: ChampSelectSession;
  /** Champion shown in the user's own slot while they haven't locked in (the clicked AI pick). */
  previewId: number;
}

function orderTeam(team: CsPlayer[]): CsPlayer[] {
  const positioned = team.every((p) => (ROLES as string[]).includes(p.assignedPosition));
  return [...team].sort((a, b) =>
    positioned ? ROLES.indexOf(a.assignedPosition as Role) - ROLES.indexOf(b.assignedPosition as Role) : a.cellId - b.cellId,
  );
}

/** Left column: the five ally slots, with the user's lane highlighted. */
export default function AllySlots({ session, previewId }: AllySlotsProps) {
  const dd = useDDragon();

  return (
    <section aria-label="Your team" className="rounded-xl border border-line bg-obsidian-card p-4">
      <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">Your team</h2>
      <ul className="flex flex-col gap-1.5">
        {orderTeam(session.myTeam).map((p) => {
          const own = p.isLocal;
          const previewing = own && !p.locked && previewId > 0;
          const id = own ? (p.locked ? p.championId : previewId || p.hoveredChampionId) : p.championId || p.hoveredChampionId;
          const champ = dd.champion(id);
          const state = p.locked ? 'Locked' : previewing ? 'Preview' : id ? 'Hovering' : 'Picking…';
          const role = (ROLES as string[]).includes(p.assignedPosition) ? ROLE_LABEL[p.assignedPosition as Role] : '';

          return (
            <li
              key={p.cellId}
              className={cx(
                'flex items-center gap-3 rounded-lg border px-3 py-2 transition-colors',
                own ? 'border-brand-active bg-brand-primary/10 shadow-glow-accent' : 'border-transparent bg-obsidian-raised',
              )}
            >
              <DdIcon src={champ?.iconUrl} alt={id ? dd.championName(id) : 'No pick yet'} size={38} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-semibold">{id ? dd.championName(id) : 'Waiting…'}</p>
                <p className="truncate text-[11px] text-ink-muted">
                  {own ? 'You' : p.gameName || 'Ally'}
                  {role ? ` · ${role}` : ''}
                </p>
              </div>
              <span
                className={cx(
                  'text-[11px] font-semibold',
                  state === 'Locked' ? 'text-status-success-text' : state === 'Preview' ? 'text-brand-accent' : 'text-ink-muted',
                )}
              >
                {state}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
