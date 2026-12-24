import { useEffect } from 'react';
import { Crosshair, Eye, Flag, Hammer, Loader2, Lock, Skull, Sparkles, Wheat } from 'lucide-react';
import type { ReactNode } from 'react';
import { openPaywall } from '../../coach/paywall';
import { requestCoachInsight, useCoachAccessVersion, useCoachInsight } from '../../state/coachInsight';

/** Serbian labels + icons for the backend's mistake categories. */
const CATEGORY: Record<string, { label: string; icon: ReactNode }> = {
  deaths: { label: 'Smrti', icon: <Skull size={13} /> },
  objective: { label: 'Objektivi', icon: <Flag size={13} /> },
  farming: { label: 'Farma', icon: <Wheat size={13} /> },
  vision: { label: 'Vizija', icon: <Eye size={13} /> },
  build: { label: 'Build', icon: <Hammer size={13} /> },
};

const ERROR: Record<string, string> = {
  backend_unreachable: 'RiftSense Coach server trenutno nije dostupan.',
  match_not_found: 'Riot još nema ovu partiju (custom i practice partije se ne analiziraju).',
  player_not_in_match: 'Ova partija nije sa Riot naloga povezanog sa Coach-om.',
  riot_not_configured: 'Riot API ključ nije podešen na serveru.',
  riot_rate_limited: 'Riot API je trenutno zauzet, pokušaj ponovo za minut.',
  unknown_platform: 'Server (region) naloga nije poznat.',
};

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/**
 * RiftSense Coach post-game review (backend/ /coach/postgame) for the selected game, under the existing
 * turning points. Same card classes as TurningPointCards so it reads as part of the screen.
 */
export default function CoachInsightPanel({ gameId, demo }: { gameId: number | null; demo: boolean }) {
  const entry = useCoachInsight(demo ? null : gameId);
  const version = useCoachAccessVersion();

  // Selected game changed (or login / purchase happened): ask quietly, no paywall pop-up from browsing.
  useEffect(() => {
    if (!demo && gameId !== null) void requestCoachInsight(gameId, { paywall: false });
  }, [gameId, demo, version]);

  if (demo || gameId === null) return null;

  const report = entry.status === 'ready' ? entry.report : undefined;
  return (
    <section aria-label="RiftSense Coach">
      <div className="mb-2 flex items-center gap-2">
        <h2 className="font-display text-[15px] font-bold">RiftSense Coach</h2>
        {report && (
          <span className="pill border border-line bg-obsidian-card text-ink-muted" title={report.source === 'gemini' ? 'Greške mjere pravila, savjete piše Google Gemini.' : 'Greške i savjeti iz pravila Coach-a.'}>
            {report.source === 'gemini' ? 'Gemini' : 'Pravila'}
          </span>
        )}
        {report?.deep && <span className="pill border border-brand-accent/40 bg-brand-primary/20 text-brand-soft">Premium</span>}
      </div>

      {entry.status === 'locked' && (
        <div className="panel flex items-center gap-3 px-4 py-3.5">
          <Lock size={15} className="text-brand-accent" />
          <p className="flex-1 text-[13.5px] text-ink-body">Top 3 greške iz ove partije i savjet RiftSense Coach-a za sljedeću.</p>
          <button
            type="button"
            onClick={() => void openPaywall('insight')}
            className="flex h-[30px] items-center gap-1.5 whitespace-nowrap rounded-lg border border-brand-accent/35 bg-brand-primary/20 px-3 text-xs font-semibold text-brand-soft transition-colors duration-150 hover:border-brand-primary hover:bg-brand-primary hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-accent"
          >
            <Sparkles size={13} />
            Otključaj RiftSense Coach
          </button>
        </div>
      )}

      {(entry.status === 'loading' || entry.status === 'idle') && (
        <p className="panel flex items-center gap-2 px-4 py-3.5 text-[13px] text-ink-muted">
          <Loader2 size={14} className="animate-spin" /> RiftSense Coach analizira partiju…
        </p>
      )}

      {entry.status === 'error' && (
        <p className="panel px-4 py-3.5 text-[13px] text-ink-muted">{ERROR[entry.error ?? ''] ?? 'RiftSense Coach trenutno ne može da analizira ovu partiju.'}</p>
      )}

      {report && (
        report.mistakes.length === 0 ? (
          <p className="panel px-4 py-3.5 text-[13px] text-ink-body">Nema većih grešaka u ovoj partiji. Odlično odigrano.</p>
        ) : (
          <div className="grid grid-cols-3 gap-3">
            {report.mistakes.slice(0, 3).map((m, i) => {
              const cat = CATEGORY[m.category] ?? { label: m.category, icon: <Crosshair size={13} /> };
              return (
                <div key={`${m.category}-${i}`} className="panel flex flex-col gap-2 px-4 py-3.5 text-left">
                  <div className="flex items-center gap-2">
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-brand-primary text-[12px] font-bold text-white">{i + 1}</span>
                    <span className="pill ml-auto gap-1 border border-line bg-obsidian-raised text-ink-body">{cat.icon} {cat.label}</span>
                  </div>
                  <p className="text-[13.5px] leading-snug text-ink">{m.text}</p>
                  {m.lesson && (
                    <p className="text-[13px] leading-snug text-ink-muted">
                      <span className="font-semibold text-ink-body">{m.lesson.title}:</span> {m.lesson.text}
                    </p>
                  )}
                  {m.times_seconds.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {m.times_seconds.slice(0, 6).map((t) => (
                        <span key={t} className="pill num border border-line bg-obsidian-raised text-ink-body">{mmss(t)}</span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )
      )}
    </section>
  );
}
