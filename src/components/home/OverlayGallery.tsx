import { useRef } from 'react';
import { ChevronRight } from 'lucide-react';
import { cx } from '../../lib/cx';
import { MODULES, PACK_MODULES, useOverlaySettings, type ModuleId } from '../../overlay/settings';
import advisor from '../../assets/gallery/tactical-advisor.webp';
import jungle from '../../assets/gallery/jungle-timers.webp';
import objectives from '../../assets/gallery/objective-strip.webp';
import augments from '../../assets/gallery/augment-tiers.webp';
import relic from '../../assets/gallery/relic-timer.webp';
import wards from '../../assets/gallery/control-wards.webp';
import matchup from '../../assets/gallery/matchup-cards.webp';
import skills from '../../assets/gallery/skill-order.webp';

/** Real renders of our own overlay modules (sandbox sample data), not mockups. */
const ART: Partial<Record<ModuleId, string>> = {
  'tactical-advisor': advisor,
  'jungle-timers': jungle,
  'objective-strip': objectives,
  'augment-tiers': augments,
  'relic-timer': relic,
  'control-wards': wards,
  'matchup-cards': matchup,
  'skill-order': skills,
};

/** Horizontal strip of the 8 overlay modules; a click opens the Overlay Preview Sandbox. */
export default function OverlayGallery({ onOpen }: { onOpen: () => void }) {
  const { enabled } = useOverlaySettings();
  const strip = useRef<HTMLUListElement>(null);

  const next = () => {
    const el = strip.current;
    if (!el) return;
    const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 8;
    const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    el.scrollTo({ left: atEnd ? 0 : el.scrollLeft + el.clientWidth * 0.75, behavior });
  };

  return (
    <section aria-label="Overlay gallery" className="flex min-w-0 flex-col gap-3">
      <div className="flex items-baseline gap-3">
        <h2 className="font-display text-[16px] font-bold text-ink">OVERLAY GALLERY</h2>
        <p className="truncate text-[12px] text-ink-muted">Click a module to see all of them on your screen.</p>
      </div>
      <div className="relative">
        <ul ref={strip} className="flex snap-x gap-3 overflow-x-auto pr-16 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {PACK_MODULES.map((id) => {
            const on = enabled[id];
            return (
              <li key={id} className="shrink-0 snap-start">
                <button
                  type="button"
                  onClick={onOpen}
                  className="group flex w-[196px] flex-col overflow-hidden rounded-[18px] border border-line bg-obsidian-card text-left transition hover:border-brand-primary/60 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-primary"
                >
                  <span className="flex h-[118px] w-full items-center justify-center bg-obsidian-raised p-3">
                    <img src={ART[id]} alt="" draggable={false} className="max-h-full max-w-full object-contain transition duration-200 group-hover:scale-[1.04]" />
                  </span>
                  <span className="flex w-full items-center gap-2 px-3 py-2.5">
                    <span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-ink">{MODULES.find((m) => m.id === id)?.title}</span>
                    <span title={on ? 'On in game' : 'Off in game'} className={cx('h-2 w-2 shrink-0 rounded-full', on ? 'bg-brand-primary' : 'bg-ink-muted/30')} />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-24 bg-gradient-to-l from-obsidian to-transparent" />
        <button
          type="button"
          aria-label="More modules"
          onClick={next}
          className="absolute right-1 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-brand-primary text-obsidian shadow-card-hover transition hover:bg-brand-primary-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary"
        >
          <ChevronRight size={20} />
        </button>
      </div>
    </section>
  );
}
