import { SlidersHorizontal } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { cx } from '../../lib/cx';
import { overlayActions, type Anchor, type ModuleDef } from '../../overlay/settings';
import { requireCoachAccess } from '../../coach/paywall';

const ANCHORS: { id: Anchor; label: string }[] = [
  { id: 'top-left', label: 'Top left' },
  { id: 'top-right', label: 'Top right' },
  { id: 'center-top', label: 'Top center' },
  { id: 'bottom-left', label: 'Bottom left' },
  { id: 'bottom-right', label: 'Bottom right' },
];

interface Props {
  module: ModuleDef;
  enabled: boolean;
  anchor: Anchor;
  icon: ReactNode;
}

export default function ModuleCard({ module: m, enabled, anchor, icon }: Props) {
  const [open, setOpen] = useState(false);
  const on = m.available && enabled;

  return (
    <div
      className={cx(
        'relative flex flex-col gap-3 rounded-xl border bg-obsidian-card p-4 transition',
        on ? 'border-brand-active/60 shadow-glow-accent' : 'border-line',
        !m.available && 'opacity-70',
      )}
    >
      <div className="flex items-start gap-3">
        <div className={cx('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg', on ? 'bg-brand-primary/20 text-brand-accent' : 'bg-obsidian-raised text-ink-muted')}>
          {icon}
        </div>
        <div className="min-w-0 flex-1">
          <h3 className="text-[14px] font-bold leading-tight text-ink">{m.title}</h3>
          <p className="mt-1 text-[12px] leading-snug text-ink-muted">{m.blurb}</p>
        </div>
        {!m.available && <span className="pill border border-line bg-obsidian-raised text-ink-muted">Soon</span>}
      </div>

      <div className="mt-auto flex items-center justify-between">
        <button
          type="button"
          disabled={!m.available}
          onClick={() => (m.id === 'ai-coach' ? void requireCoachAccess(() => setOpen((o) => !o), 'overlay', 'standard') : setOpen((o) => !o))}
          className="flex items-center gap-1.5 text-[12px] font-semibold text-ink-muted transition hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
        >
          <SlidersHorizontal size={13} /> Customize
        </button>

        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label={`${m.title}: ${on ? 'Enabled' : 'Disabled'}`}
          disabled={!m.available}
          onClick={() => overlayActions.setEnabled(m.id, !enabled)}
          className={cx(
            'rounded-lg px-3.5 py-1.5 text-[12px] font-bold text-white transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent disabled:cursor-not-allowed',
            on ? 'bg-[#10B981]' : 'bg-[#1E293B] text-ink-muted',
          )}
        >
          {on ? 'Enabled' : 'Disabled'}
        </button>
      </div>

      {open && m.available && (
        <div className="rounded-lg border border-line bg-obsidian-raised p-3">
          <label className="flex items-center justify-between gap-3 text-[12px] text-ink-muted">
            Position on screen
            <select
              value={anchor}
              onChange={(e) => overlayActions.setAnchor(m.id, e.target.value as Anchor)}
              className="h-8 rounded-md border border-line bg-obsidian px-2 text-[12px] text-ink"
            >
              {ANCHORS.map((a) => (
                <option key={a.id} value={a.id}>{a.label}</option>
              ))}
            </select>
          </label>
        </div>
      )}
    </div>
  );
}
