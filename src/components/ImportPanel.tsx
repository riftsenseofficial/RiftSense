import type { ReactNode } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { useLcu } from '../context/LcuContext';
import { useAutoImport } from '../hooks/useAutoImport';
import { useDDragon } from '../hooks/useDDragon';
import { useLcuImport } from '../hooks/useLcuImport';
import { validateBuild } from '../lib/buildImport';
import { cx } from '../lib/cx';
import type { Build } from '../types/build';
import DdIcon from './DdIcon';

interface ImportPanelProps {
  /** The build that applies right now. Step 4's draft engine will supply this. */
  build: Build | null;
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-[84px] shrink-0 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">{label}</span>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">{children}</div>
    </div>
  );
}

/** "Auto-Import on Lock-In" switch + "Import Now" button + a preview of what will be imported. */
export default function ImportPanel({ build }: ImportPanelProps) {
  const dd = useDDragon();
  const { gameflow } = useLcu();
  const { importBuild, busy, canImport, last } = useLcuImport();
  const { enabled, setEnabled } = useAutoImport(build);

  if (!build) {
    return (
      <section className="rounded-xl border border-line bg-obsidian-card p-5 text-sm text-ink-muted">
        No build available for this pick yet.
      </section>
    );
  }

  const champ = dd.champion(build.championId);
  const issues = validateBuild(dd, build);
  const inChampSelect = gameflow === 'ChampSelect';
  const sit = build.items.situational;
  const SIT_ROWS: [string, number[] | undefined][] = [
    ['Anti-AD', sit.antiAD],
    ['Anti-AP', sit.antiAP],
    ['Anti-Burst', sit.antiBurst],
    ['Anti-Heal', sit.antiHeal],
    ['Anti-Tank', sit.antiTank],
  ];

  return (
    <section className="flex flex-col gap-4 rounded-xl border border-line bg-obsidian-card p-5">
      <header className="flex items-center gap-3">
        <DdIcon src={champ?.iconUrl} alt={dd.championName(build.championId)} size={44} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-display text-[15px] font-bold">{build.label}</h2>
        </div>
      </header>

      {build.note && (
        <p className="rounded-lg border border-brand-accent/30 bg-brand-accent/10 px-3 py-2 text-[12px] leading-snug text-brand-soft">
          {build.note}
        </p>
      )}

      <div className="flex flex-col gap-2.5">
        <Row label="Runes">
          {[build.runes.primaryStyleId, build.runes.subStyleId].map((id) => (
            <DdIcon key={id} src={dd.style(id)?.iconUrl} alt={dd.style(id)?.name ?? `Tree ${id}`} size={26} rounded="full" />
          ))}
          <span className="mx-1 h-4 w-px bg-line" />
          {build.runes.selectedPerkIds.map((id, i) => (
            <DdIcon key={`${id}-${i}`} src={dd.perkIcon(id)} alt={dd.perkName(id)} size={26} rounded="full" />
          ))}
        </Row>
        <Row label="Spells">
          {build.spells.map((id) => (
            <DdIcon key={id} src={dd.spell(id)?.iconUrl} alt={dd.spell(id)?.name ?? `Spell ${id}`} size={28} />
          ))}
          {!inChampSelect && <span className="text-[11px] text-ink-muted">applied during champ select</span>}
        </Row>
        <Row label="Starter">
          {build.items.starter.map((id, i) => (
            <DdIcon key={`${id}-${i}`} src={dd.item(id)?.iconUrl} alt={dd.item(id)?.name ?? `Item ${id}`} size={28} />
          ))}
        </Row>
        <Row label="Core">
          {build.items.core.map((id) => (
            <DdIcon key={id} src={dd.item(id)?.iconUrl} alt={dd.item(id)?.name ?? `Item ${id}`} size={28} />
          ))}
        </Row>
        {SIT_ROWS.filter(([, ids]) => ids && ids.length > 0).map(([label, ids]) => (
          <Row key={label} label={label}>
            {(ids ?? []).map((id) => (
              <DdIcon key={id} src={dd.item(id)?.iconUrl} alt={dd.item(id)?.name ?? `Item ${id}`} size={28} />
            ))}
          </Row>
        ))}
      </div>

      {issues.length > 0 && (
        <p role="alert" className="rounded-lg border border-status-warning/40 bg-status-warning/10 px-3 py-2 text-xs text-status-warning-text">
          Data Dragon doesn't know: {issues.slice(0, 3).join(', ')}
          {issues.length > 3 ? ` (+${issues.length - 3} more)` : ''}. The client may reject this build.
        </p>
      )}

      <div className="flex items-center justify-between gap-3 border-t border-line pt-4">
        <label className="flex cursor-pointer items-center gap-2.5 text-[13px] font-semibold">
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            onClick={() => setEnabled(!enabled)}
            className={cx(
              'relative h-5 w-9 shrink-0 rounded-full border transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent',
              enabled ? 'border-brand-primary bg-brand-primary' : 'border-line bg-obsidian-raised',
            )}
          >
            <span
              className={cx(
                'absolute left-0.5 top-0.5 h-3.5 w-3.5 rounded-full bg-white transition-transform',
                enabled && 'translate-x-4',
              )}
            />
          </button>
          Auto-Import on Lock-In
        </label>

        <button
          type="button"
          disabled={!canImport || busy}
          title={canImport ? undefined : 'Start the League client first'}
          onClick={() => void importBuild(build)}
          className="flex h-9 items-center gap-2 rounded-lg bg-brand-primary px-4 text-[13px] font-semibold text-obsidian transition hover:brightness-110 disabled:pointer-events-none disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-accent"
        >
          {busy ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
          Import Now
        </button>
      </div>

      {last && (
        <p className={cx('text-xs', last.ok ? 'text-status-success-text' : 'text-status-danger-text')}>{last.message}</p>
      )}
    </section>
  );
}
