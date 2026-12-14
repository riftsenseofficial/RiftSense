import { useState } from 'react';
import { BarChart3, Layers, MonitorPlay, Radio, Square, Volume2, type LucideIcon } from 'lucide-react';
import { cx } from '../../lib/cx';
import { DDRAGON_CDN } from '../../services/ddragon';
import type { ResolvedChampion } from '../../types/ddragon';
import type { View } from '../../types';

const CARDS: { title: string; text: string; Icon: LucideIcon; view: View }[] = [
  { title: 'Adaptive Builds', text: 'Adjusted to the picks and to how the game is going.', Icon: BarChart3, view: 'champions' },
  { title: 'In-Game Overlay', text: 'Camp timers, vision control and ARAM mode.', Icon: Layers, view: 'overlays' },
  { title: 'Voice Coach (HD)', text: 'Spoken alerts in real time.', Icon: Volume2, view: 'overlays' },
];

/** Riot splash, cropped to the champion. `centered` first; a few champions only have the wide `splash`. */
function Portrait({ slug }: { slug: string }) {
  const sources = ['centered', 'splash'].map((k) => `${DDRAGON_CDN}/cdn/img/champion/${k}/${slug}_0.jpg`);
  const [step, setStep] = useState(0);
  if (step >= sources.length) return null;
  return (
    <img
      src={sources[step]}
      alt=""
      draggable={false}
      onError={() => setStep((s) => s + 1)}
      className="absolute inset-y-0 right-0 h-full w-[46%] object-cover object-[50%_18%] contrast-[1.12] saturate-[1.15]"
      style={{ clipPath: 'polygon(24% 0, 100% 0, 100% 100%, 0 100%)' }}
    />
  );
}

interface HeroProps {
  /** Champion being played / picked right now: it takes the title. */
  active: ResolvedChampion | undefined;
  /** Whose art to show. */
  art: ResolvedChampion | undefined;
  inGame: boolean;
  sandbox: { running: boolean; error: string | null; toggle: () => void };
  onNavigate: (view: View) => void;
}

export default function Hero({ active, art, inGame, sandbox, onNavigate }: HeroProps) {
  const title = (active?.name ?? 'RIFTSENSE').toUpperCase();
  return (
    <div className="grid gap-4 [grid-template-columns:minmax(0,1fr)_250px] min-[1340px]:[grid-template-columns:minmax(0,1fr)_290px]">
      <section aria-label="RiftSense" className="relative isolate min-h-[316px] overflow-hidden rounded-[22px] border border-line bg-obsidian-card">
        {/* Emerald to turquoise slab behind the portrait: the one loud element of the page. */}
        <div
          aria-hidden
          className="absolute inset-y-0 right-0 -z-10 w-[58%] overflow-hidden bg-gradient-to-br from-[#10B981] via-[#14B8A6] to-[#2DD4BF]"
          style={{ clipPath: 'polygon(26% 0, 100% 0, 100% 100%, 6% 100%)' }}
        >
          <div data-no-i18n className="absolute -left-2 top-1/2 -translate-y-1/2 -rotate-6 select-none whitespace-nowrap font-display text-[92px] font-extrabold leading-[0.92] text-transparent [-webkit-text-stroke:1.5px_rgba(11,15,25,0.28)]">
            <div>{title}</div>
            <div className="-translate-x-10">{title}</div>
            <div>{title}</div>
          </div>
        </div>
        {art && (
          <div className="absolute inset-0 -z-10">
            <Portrait key={art.id} slug={art.id} />
          </div>
        )}

        <div className="flex h-full max-w-[52%] flex-col items-start justify-center gap-4 py-7 pl-7 min-[1340px]:pl-9">
          <span data-no-i18n className="flex items-center gap-2 rounded-full bg-obsidian-raised px-3 py-1.5 text-[11px] font-bold text-ink-body">
            <span className={cx('h-2 w-2 rounded-full', inGame ? 'animate-pulse-soft bg-status-danger-text' : 'bg-brand-primary')} />
            LEAGUE OF LEGENDS • LIVE
          </span>
          <h1 data-no-i18n className={cx('font-display font-extrabold leading-none tracking-[-0.02em] text-ink', title.length > 10 ? 'text-[38px] min-[1340px]:text-[46px]' : 'text-[46px] min-[1340px]:text-[60px]')}>
            {title}
          </h1>
          <p className="max-w-[310px] min-[1340px]:max-w-[360px] text-[13.5px] leading-relaxed text-ink-body">Builds, overlay and voice that follow your game, from champion select to the last objective.</p>
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={sandbox.toggle}
              className="flex items-center gap-2 rounded-xl bg-brand-primary px-5 py-3 text-[13.5px] font-bold text-obsidian transition hover:bg-brand-primary-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary"
            >
              {sandbox.running ? <Square size={15} /> : <MonitorPlay size={16} />}
              {sandbox.running ? 'End overlay test' : 'Test the overlay'}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('live')}
              className="flex items-center gap-2 rounded-xl border border-white/15 bg-obsidian-raised px-5 py-3 text-[13.5px] font-semibold text-ink transition hover:border-line-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary"
            >
              <Radio size={16} className={inGame ? 'animate-pulse-soft text-status-danger-text' : undefined} />
              Live Game
            </button>
          </div>
          {sandbox.error && (
            <p role="alert" className="text-[12px] text-status-warning-text">
              {sandbox.error}
            </p>
          )}
        </div>
      </section>

      <div className="grid grid-rows-3 gap-3">
        {CARDS.map(({ title: t, text, Icon, view }) => (
          <button
            key={t}
            type="button"
            onClick={() => onNavigate(view)}
            className="group flex items-center gap-3.5 rounded-[18px] border border-line bg-obsidian-card px-4 text-left transition hover:border-line-strong hover:bg-obsidian-raised focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-primary"
          >
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[14px] bg-brand-primary/15 text-brand-primary transition group-hover:bg-brand-primary group-hover:text-obsidian">
              <Icon size={20} />
            </span>
            <span className="min-w-0">
              <span className="block text-[13.5px] font-bold text-ink">{t}</span>
              <span className="mt-0.5 block text-[11.5px] leading-snug text-ink-muted">{text}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
