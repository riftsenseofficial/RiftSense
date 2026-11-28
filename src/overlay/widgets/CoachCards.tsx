import { AlertTriangle, Loader2, Mic, Sparkles } from 'lucide-react';
import { cx } from '../../lib/cx';
import type { CoachCard } from '../useCoachLive';

/** RiftSense Coach live cards, styled like the other HUD widgets (TrinketAlert). Newest on top. */
export default function CoachCards({ cards }: { cards: CoachCard[] }) {
  return (
    <div className="flex flex-col gap-2">
      {cards.map((c, i) => {
        const key = `${c.kind}-${c.title}-${i}`;

        // Push-to-talk (Alt+V held): recording / waiting for the answer.
        if (c.kind === 'ptt-listening' || c.kind === 'ptt-thinking') {
          const listening = c.kind === 'ptt-listening';
          return (
            <div key={key} className="glass-hud flex w-[340px] items-center gap-3 rounded-xl border-brand-accent px-3.5 py-2.5">
              {listening ? (
                <span className="relative flex h-[18px] w-[18px] shrink-0 items-center justify-center">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-status-danger/60" />
                  <Mic size={14} className="relative text-status-danger-text" />
                </span>
              ) : (
                <Loader2 size={18} className="shrink-0 animate-spin text-brand-accent" />
              )}
              <p className="text-[13px] font-bold text-ink">{c.text}</p>
            </div>
          );
        }

        // Answer to the player's question: "Ti: …" small, the coach's answer below.
        if (c.kind === 'answer') {
          return (
            <div key={key} className="glass-hud flex w-[340px] items-start gap-3 rounded-xl border-brand-accent px-3.5 py-2.5">
              <Sparkles size={18} className="mt-0.5 shrink-0 text-brand-accent" />
              <div>
                {c.question && <p className="text-[11px] text-ink-muted">Ti: {c.question}</p>}
                <p className="text-[13px] font-semibold text-ink">{c.text}</p>
              </div>
            </div>
          );
        }

        const critical = c.severity === 'critical';
        const warning = c.severity === 'warning';
        return (
          <div
            key={key}
            className={cx('glass-hud flex w-[340px] items-center gap-3 rounded-xl px-3.5 py-2.5', critical && 'animate-pulse border-status-danger', warning && 'border-status-warning')}
          >
            {critical || warning ? (
              <AlertTriangle size={18} className={cx('shrink-0', critical ? 'text-status-danger-text' : 'text-status-warning-text')} />
            ) : (
              <Sparkles size={18} className="shrink-0 text-brand-accent" />
            )}
            <div>
              <p className="text-[13px] font-bold text-ink">{c.title}</p>
              <p className="text-[12px] text-ink-muted">{c.text}</p>
            </div>
          </div>
        );
      })}
    </div>
  );
}
