import { useDDragon } from '../hooks/useDDragon';
import type { ChampSelectSession, CsPlayer } from '../types/lcu';
import DdIcon from './DdIcon';

const ROLE: Record<string, string> = { TOP: 'Top', JUNGLE: 'Jungle', MIDDLE: 'Mid', BOTTOM: 'Bot', UTILITY: 'Support' };

function PlayerRow({ p }: { p: CsPlayer }) {
  const dd = useDDragon();
  const shownId = p.championId || p.hoveredChampionId;
  const champ = dd.champion(shownId);
  return (
    <li className="flex items-center gap-3 rounded-lg bg-obsidian-raised px-3 py-2">
      <DdIcon src={champ?.iconUrl} alt={shownId ? dd.championName(shownId) : 'No pick yet'} size={36} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-semibold">{shownId ? dd.championName(shownId) : 'Picking…'}</p>
        <p className="truncate text-[11px] text-ink-muted">
          {p.gameName ? `${p.gameName}${p.tagLine ? `#${p.tagLine}` : ''}` : p.isLocal ? 'You' : 'Enemy'}
          {champ ? ` · ${champ.tags.join('/')}` : ''}
        </p>
      </div>
      {p.assignedPosition && <span className="text-[11px] text-ink-muted">{ROLE[p.assignedPosition] ?? p.assignedPosition}</span>}
      <span className={p.locked ? 'text-[11px] font-semibold text-status-success-text' : 'text-[11px] text-ink-muted'}>
        {p.locked ? 'Locked' : shownId ? 'Hovering' : ''}
      </span>
    </li>
  );
}

/** Live champion select, resolved through useDDragon(). Shows allies, enemies and bans. */
export default function ChampSelectList({ session }: { session: ChampSelectSession | null }) {
  const dd = useDDragon();

  if (!session) {
    return (
      <section className="rounded-xl border border-line bg-obsidian-card p-5 text-sm text-ink-muted">
        Not in champion select. Queue up and the live draft appears here.
      </section>
    );
  }

  const bans = [...session.bans.myTeam, ...session.bans.theirTeam];
  return (
    <section className="flex flex-col gap-4 rounded-xl border border-line bg-obsidian-card p-5">
      <div className="grid grid-cols-2 gap-4">
        <div>
          <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">Your team</h3>
          <ul className="flex flex-col gap-1.5">{session.myTeam.map((p) => <PlayerRow key={p.cellId} p={p} />)}</ul>
        </div>
        <div>
          <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">Enemy team</h3>
          <ul className="flex flex-col gap-1.5">{session.theirTeam.map((p) => <PlayerRow key={p.cellId} p={p} />)}</ul>
        </div>
      </div>
      {bans.length > 0 && (
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">Bans</span>
          {bans.map((id, i) => (
            <DdIcon key={`${id}-${i}`} src={dd.champion(id)?.iconUrl} alt={dd.championName(id)} size={26} className="opacity-70 grayscale" />
          ))}
        </div>
      )}
    </section>
  );
}
