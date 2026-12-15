import { useEffect, useRef } from 'react';
import { cx } from '../lib/cx';
import AgentsSection from '../valorant/sections/AgentsSection';
import GuidesSection from '../valorant/sections/GuidesSection';
import HomeSection from '../valorant/sections/HomeSection';
import ProfileSection from '../valorant/sections/ProfileSection';
import StatsSection from '../valorant/sections/StatsSection';
import { VAL_SECTION_META } from '../valorant/sectionMeta';
import { VAL_SECTIONS, openValSection, useValNav } from '../valorant/state';

/**
 * v2.8.0 VALORANT module: opened from the VALORANT card of the Game Hub or the game picker in the
 * header. Five sections (Home, Statistics & Leaderboard, Agents, Guides, Player Profile); the left
 * icon rail shows the same five while the module is open.
 */
export default function ValorantPage() {
  const nav = useValNav();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollTo({ top: 0 });
  }, [nav.section, nav.agentId]);
  const meta = VAL_SECTION_META[nav.section];
  return (
    <div ref={box} className="h-full overflow-y-auto bg-hub-glow">
      <div className="mx-auto flex w-full max-w-[1480px] flex-col gap-5 px-5 pb-8 pt-6 min-[1150px]:px-8">
        <div className="flex flex-wrap items-center gap-4">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-brand-active/40 bg-gradient-to-br from-brand-primary/40 to-brand-accent/10 shadow-[0_0_24px_rgba(16,185,129,0.2)]">
            <img src="/games/icons/val.png" alt="" draggable={false} className="h-7 w-7 object-contain" />
          </span>
          <div className="min-w-0">
            <h1 className="font-display text-[22px] font-bold leading-tight text-ink">
              <span data-no-i18n>VALORANT</span> · {meta.label}
            </h1>
            <p className="mt-0.5 text-[12.5px] text-ink-muted">{meta.subtitle}</p>
          </div>
          <nav aria-label="VALORANT sections" role="tablist" className="ml-auto flex flex-wrap gap-1 rounded-xl border border-line bg-obsidian-bar p-1">
            {VAL_SECTIONS.map((s) => {
              const m = VAL_SECTION_META[s];
              const on = nav.section === s;
              return (
                <button
                  key={s}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => openValSection(s, s === 'agents' ? { agentId: null } : {})}
                  className={cx(
                    'flex items-center gap-2 rounded-lg px-3 py-2 text-[12.5px] font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-primary',
                    on ? 'bg-brand-primary text-obsidian' : 'text-ink-muted hover:bg-obsidian-raised hover:text-ink',
                  )}
                >
                  <m.Icon size={15} />
                  <span className="hidden min-[1200px]:inline">{m.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
        {nav.section === 'home' && <HomeSection />}
        {nav.section === 'stats' && <StatsSection />}
        {nav.section === 'agents' && <AgentsSection />}
        {nav.section === 'guides' && <GuidesSection />}
        {nav.section === 'profile' && <ProfileSection />}
      </div>
    </div>
  );
}
