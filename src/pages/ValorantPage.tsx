import { useEffect, useRef } from 'react';
import { PageBanner } from '../components/brand/SceneArt';
import { cx } from '../lib/cx';
import AgentsSection from '../valorant/sections/AgentsSection';
import GuidesSection from '../valorant/sections/GuidesSection';
import HomeSection from '../valorant/sections/HomeSection';
import ProfileSection from '../valorant/sections/ProfileSection';
import StatsSection from '../valorant/sections/StatsSection';
import { useValAssets } from '../valorant/assets';
import { VAL_SECTION_META } from '../valorant/sectionMeta';
import { VAL_SECTIONS, openValSection, useValNav } from '../valorant/state';

/** Map shown in the banner of each section. */
const SECTION_MAP: Record<string, string> = { home: 'ascent', stats: 'haven', agents: 'lotus', guides: 'bind', profile: 'split' };

/**
 * v2.8.0 VALORANT module: opened from the VALORANT card of the Game Hub or the game picker in the
 * header. Five sections (Home, Statistics & Leaderboard, Agents, Guides, Player Profile); the left
 * icon rail shows the same five while the module is open.
 */
export default function ValorantPage() {
  const nav = useValNav();
  const assets = useValAssets();
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.scrollTo({ top: 0 });
  }, [nav.section, nav.agentId]);
  const meta = VAL_SECTION_META[nav.section];
  return (
    <div ref={box} className="h-full overflow-y-auto bg-hub-glow">
      <div className="mx-auto flex w-full max-w-[1480px] flex-col gap-5 px-5 pb-8 pt-6 min-[1150px]:px-8">
        <PageBanner
          game="valorant"
          src={assets.maps[SECTION_MAP[nav.section]]?.splash}
          focus="50% 45%"
          icon={<img src="/games/icons/val.png" alt="" draggable={false} className="h-9 w-9 object-contain brightness-0 invert" />}
          title={
            <>
              <span data-no-i18n>VALORANT</span> · {meta.label}
            </>
          }
          subtitle={meta.subtitle}
        />
        <nav aria-label="VALORANT sections" role="tablist" className="flex flex-wrap self-start gap-1 rounded-xl border border-line bg-obsidian-bar p-1">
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
                  'flex items-center gap-2 rounded-lg px-3 py-2 text-[13.5px] font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-primary',
                  on ? 'bg-brand-primary text-white' : 'text-ink-muted hover:bg-obsidian-raised hover:text-ink',
                )}
              >
                <m.Icon size={15} />
                <span className="">{m.label}</span>
              </button>
            );
          })}
        </nav>
        {nav.section === 'home' && <HomeSection />}
        {nav.section === 'stats' && <StatsSection />}
        {nav.section === 'agents' && <AgentsSection />}
        {nav.section === 'guides' && <GuidesSection />}
        {nav.section === 'profile' && <ProfileSection />}
      </div>
    </div>
  );
}
