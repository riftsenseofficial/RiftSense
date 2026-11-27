import { useDDragon } from '../../hooks/useDDragon';
import { ENEMY_PRESETS, type DraftSim } from '../../hooks/useDraftSim';
import { ROLES, ROLE_LABEL, type Role } from '../../engine/types';

const SELECT =
  'h-8 w-full rounded-md border border-line bg-obsidian px-2 text-[12px] text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent';

function Lineup({
  title, lineup, userRole, onChange,
}: {
  title: string;
  lineup: Partial<Record<Role, string>>;
  userRole?: Role;
  onChange: (role: Role, slug: string) => void;
}) {
  const dd = useDDragon();
  const champs = [...dd.allChampions()].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">{title}</h3>
      {ROLES.map((r) =>
        r === userRole ? (
          <p key={r} className="flex h-8 items-center rounded-md border border-brand-active/50 px-2 text-[12px] text-brand-soft">
            {ROLE_LABEL[r]}: you (AI picks)
          </p>
        ) : (
          <label key={r} className="flex items-center gap-2 text-[11px] text-ink-muted">
            <span className="w-12 shrink-0">{ROLE_LABEL[r]}</span>
            <select aria-label={`${title} ${ROLE_LABEL[r]}`} className={SELECT} value={lineup[r] ?? ''} onChange={(e) => onChange(r, e.target.value)}>
              <option value="">(empty)</option>
              {champs.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </label>
        ),
      )}
    </div>
  );
}

/** Test bench for the engine: pick your role, load an enemy comp preset, edit any slot. */
export default function SimulatorPanel({ sim }: { sim: DraftSim }) {
  return (
    <details open className="rounded-xl border border-line bg-obsidian-card p-4">
      <summary className="cursor-pointer text-[11px] font-semibold uppercase tracking-wide text-ink-muted">Simulator</summary>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2 text-[12px] text-ink-muted">
          Your role
          <select aria-label="Your role" className={SELECT + ' !w-28'} value={sim.role} onChange={(e) => sim.setRole(e.target.value as Role)}>
            {ROLES.map((r) => (
              <option key={r} value={r}>{ROLE_LABEL[r]}</option>
            ))}
          </select>
        </label>
        <span className="mx-1 h-5 w-px bg-line" />
        {ENEMY_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => sim.applyEnemyPreset(p.id)}
            className="rounded-full border border-line px-3 py-1 text-[12px] font-semibold text-ink transition hover:border-brand-accent/50 hover:bg-brand-primary/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent"
          >
            Enemy: {p.label}
          </button>
        ))}
        <button type="button" onClick={sim.clear} className="rounded-full px-3 py-1 text-[12px] text-ink-muted hover:text-ink">
          Clear all
        </button>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-4">
        <Lineup title="Allies" lineup={sim.allies} userRole={sim.role} onChange={sim.setAlly} />
        <Lineup title="Enemies" lineup={sim.enemies} onChange={sim.setEnemy} />
      </div>
    </details>
  );
}
