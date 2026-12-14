import { useEffect } from 'react';
import { Check, Download, Loader2, RefreshCw, X } from 'lucide-react';
import { checkForUpdates, dismissUpdate, installUpdate, startAutoUpdateChecks, useUpdateState } from './updater';

const PRIMARY =
  'flex items-center justify-center gap-1.5 rounded-lg bg-brand-primary px-3 py-1.5 text-[12px] font-semibold text-obsidian transition hover:brightness-110 disabled:opacity-60';

/**
 * Small update card in the bottom-left corner (toasts use the bottom-right). Renders nothing until
 * there is something to say, so the existing layout is untouched.
 * `auto`: also run the background checks (main window).
 */
export default function UpdateBanner({ auto = false }: { auto?: boolean }) {
  const s = useUpdateState();

  useEffect(() => (auto ? startAutoUpdateChecks() : undefined), [auto]);

  if (s.status === 'idle') return null;

  if (s.status === 'checking' || s.status === 'latest') {
    return (
      <div role="status" className="fixed bottom-5 left-[var(--rail-l,20px)] z-50 flex items-center gap-2 rounded-xl border border-line bg-obsidian-card px-3.5 py-2.5 text-[12.5px] font-semibold text-ink shadow-card-hover">
        {s.status === 'checking' ? (
          <><Loader2 size={15} className="animate-spin text-brand-accent" /> Provjeravam ažuriranja…</>
        ) : (
          <><Check size={15} className="text-status-success-text" /> Imaš najnoviju verziju{s.current && ` (v${s.current})`}.</>
        )}
      </div>
    );
  }

  if (s.status === 'error') {
    return (
      <div role="alert" className="fixed bottom-5 left-[var(--rail-l,20px)] z-50 flex w-[360px] max-w-[calc(100vw-40px)] items-start gap-3 rounded-xl border border-status-danger/50 bg-obsidian-card px-4 py-3 shadow-card-hover">
        <p className="flex-1 text-[12.5px] font-semibold text-status-danger-text">{s.message}</p>
        {s.canRetryInstall && (
          <button type="button" className={PRIMARY} onClick={() => void installUpdate()}>
            <RefreshCw size={13} /> Ponovo
          </button>
        )}
        <button type="button" aria-label="Zatvori" onClick={dismissUpdate} className="text-ink-muted hover:text-ink"><X size={15} /></button>
      </div>
    );
  }

  const version = s.version;
  const working = s.status === 'downloading' || s.status === 'restarting';
  const notes = s.status === 'restarting' ? '' : s.notes;

  return (
    <div role="status" className="fixed bottom-5 left-[var(--rail-l,20px)] z-50 flex w-[380px] max-w-[calc(100vw-40px)] flex-col gap-2.5 rounded-xl border border-brand-accent/50 bg-obsidian-card px-4 py-3 shadow-glow-accent">
      <div className="flex items-start gap-3">
        <Download size={18} className="mt-0.5 shrink-0 text-brand-accent" />
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-bold text-ink">Nova verzija RiftSense v{version} je dostupna</p>
          {notes ? (
            <p className="mt-1 max-h-28 overflow-y-auto whitespace-pre-line text-[11.5px] leading-relaxed text-ink-muted">{notes}</p>
          ) : (
            !working && <p className="mt-0.5 text-[11.5px] text-ink-muted">Ispravke i poboljšanja.</p>
          )}
        </div>
        {!working && (
          <button type="button" aria-label="Kasnije" title="Kasnije" onClick={dismissUpdate} className="text-ink-muted hover:text-ink"><X size={15} /></button>
        )}
      </div>

      {s.status === 'downloading' && (
        <div className="h-1.5 overflow-hidden rounded-full bg-obsidian-bar">
          <div
            className={'h-full rounded-full bg-brand-accent transition-[width] duration-200' + (s.percent === null ? ' w-1/3 animate-pulse' : '')}
            style={s.percent === null ? undefined : { width: `${s.percent}%` }}
          />
        </div>
      )}

      <div className="flex items-center justify-end gap-2">
        {s.status === 'available' && (
          <button type="button" onClick={dismissUpdate} className="px-2 py-1.5 text-[12px] font-semibold text-ink-muted transition hover:text-ink">Kasnije</button>
        )}
        <button type="button" className={PRIMARY} disabled={working} onClick={() => void installUpdate()}>
          {working ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
          {s.status === 'downloading'
            ? `Preuzimam${s.percent !== null ? ` ${s.percent}%` : '…'}`
            : s.status === 'restarting'
              ? 'Restartujem…'
              : 'Ažuriraj i restartuj odmah'}
        </button>
      </div>
    </div>
  );
}

/** Text button for the settings window: "Provjeri ažuriranja". */
export function CheckUpdatesButton({ className }: { className?: string }) {
  const s = useUpdateState();
  return (
    <button type="button" className={className} disabled={s.status === 'checking' || s.status === 'downloading' || s.status === 'restarting'} onClick={() => void checkForUpdates(true)}>
      Provjeri ažuriranja
    </button>
  );
}
