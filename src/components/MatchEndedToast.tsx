import { useEffect } from 'react';
import { Sparkles, X } from 'lucide-react';
import { useMatchEnded } from '../hooks/useMatchHistory';
import { openMatchInsight } from '../state/profileFocus';
import { requestCoachInsight } from '../state/coachInsight';

/** "Game finished" notification fed by the Rust `lcu:match-ended` event. Mount once in App. */
export default function MatchEndedToast({ onOpen }: { onOpen: () => void }) {
  const { ended, dismiss } = useMatchEnded();
  // Same corner as the toast stack: lift the toasts above this card while it is shown, so the two never overlap.
  useEffect(() => {
    if (!ended) return;
    const root = document.documentElement.style;
    root.setProperty('--toast-lift', '84px');
    return () => {
      root.removeProperty('--toast-lift');
    };
  }, [ended]);
  if (!ended) return null;
  const result = ended.win === null ? 'Game finished' : ended.win ? 'Victory' : 'Defeat';

  return (
    <div role="status" className="fixed bottom-5 right-[var(--rail-r,20px)] z-50 flex items-center gap-3 rounded-xl border border-brand-accent/50 bg-obsidian-card px-4 py-3 shadow-glow-accent">
      <Sparkles size={18} className="text-brand-accent" />
      <div>
        <p className="text-[13px] font-bold text-ink">{result} · Match Review ready</p>
        <p className="text-[11.5px] text-ink-muted">See your score, turning points and gold curve.</p>
      </div>
      <button
        type="button"
        onClick={() => { openMatchInsight(ended.gameId); onOpen(); dismiss(); void requestCoachInsight(ended.gameId); }}
        className="rounded-lg bg-brand-primary px-3 py-1.5 text-[12px] font-semibold text-obsidian transition hover:brightness-110"
      >
        Open review
      </button>
      <button type="button" aria-label="Dismiss" onClick={dismiss} className="text-ink-muted hover:text-ink"><X size={15} /></button>
    </div>
  );
}
