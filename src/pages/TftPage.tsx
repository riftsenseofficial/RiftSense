import PostGameCoach from '../components/tft/PostGameCoach';
import TftHistory from '../components/tft/lab/History';
import TftLab from '../components/tft/lab/TftLab';
import { invoke } from '@tauri-apps/api/core';
import { PageBanner } from '../components/brand/SceneArt';
import { ChevronLeft } from 'lucide-react';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import ComponentBar from '../components/tft/ComponentBar';
import CompCard from '../components/tft/CompCard';
import ItemCalculator from '../components/tft/ItemCalculator';
import SimulatorPanel from '../components/tft/SimulatorPanel';
import TeamPlanner from '../components/tft/TeamPlanner';
import TierList from '../components/tft/TierList';
import { COMPS, META_INFO, SAMPLE_LOBBY } from '../data/tftComps';
import { filterCompsByComponents } from '../engine/tftEngine';
import { useTftAdvice } from '../hooks/useTftAdvice';
import { cx } from '../lib/cx';
import { isTauri } from '../lib/tauri';
import { activeCount, useOverlaySettings } from '../overlay/settings';
import { patchTft, setOverlayMode, useTftState } from '../overlay/tftState';
import { useOverlayInfo } from '../overlay/useOverlayFeed';
import { consumeSearchNav, useSearchNav } from '../state/searchNav';
import OverlaysTab from './OverlaysTab';
import { TFT_TAB_CHANGED_EVENT, TFT_TAB_EVENT, type TftTab } from '../flow/gameNav';

const PersonalCoach = lazy(() => import('../components/personalcoach/PersonalCoach'));
const VisionReview = lazy(() => import('../components/vision/VisionReview'));

type Tab = TftTab;
const TABS: { id: Tab; label: string }[] = [
  { id: 'comps', label: 'Meta Comps' },
  { id: 'items', label: 'Item Calculator' },
  { id: 'tiers', label: 'Tier List' },
  { id: 'planner', label: 'Team Planner' },
  { id: 'review', label: 'Post-game Coach' },
  { id: 'coach', label: 'Personal Coach' },
  { id: 'video', label: 'Video Review' },
  { id: 'lab', label: 'Training Lab' },
  { id: 'overlays', label: 'In-Game Overlays' },
];
/** Tabs that show the comps of data/tftComps.ts. */
const SAMPLE_TABS = new Set<Tab>(['comps', 'items', 'tiers', 'planner']);
const PLAYSTYLES = [...new Set(COMPS.map((c) => c.playstyle))];

/**
 * Screen 2: TFT Hub. Everything the overlay shows comes from `useTftState` (edited here) and
 * `tftEngine`, so Step 7 can add match history without touching this page.
 */
export default function TftPage({ onBack }: { onBack: () => void }) {
  const state = useTftState();
  const advice = useTftAdvice(state);
  const overlay = useOverlayInfo();
  const settings = useOverlaySettings();
  const [tab, setTab] = useState<Tab>(() => {
    try {
      const t = localStorage.getItem('riftsense:tft-tab');
      return t && TABS.map((x) => x.id as string).includes(t as Tab) ? (t as Tab) : 'comps';
    } catch {
      return 'comps';
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('riftsense:tft-tab', tab);
    } catch {
      /* ignore */
    }
    window.dispatchEvent(new Event(TFT_TAB_CHANGED_EVENT));
  }, [tab]);
  // v3.0 sidebar: the TFT entries of the left menu switch the tab of an open TFT Hub.
  useEffect(() => {
    const on = (e: Event) => {
      const t = (e as CustomEvent<TftTab>).detail;
      if (TABS.some((x) => x.id === t)) setTab(t);
    };
    window.addEventListener(TFT_TAB_EVENT, on);
    return () => window.removeEventListener(TFT_TAB_EVENT, on);
  }, []);
  const [rank, setRank] = useState('All ranks');
  const [playstyle, setPlaystyle] = useState('All playstyles');
  // Title bar search: jump to a comp (or the first comp using a unit), the Item Calculator or the Tier List.
  const search = useSearchNav();
  const [flashId, setFlashId] = useState<string | null>(null);
  useEffect(() => {
    const t = search.target;
    if (!t) return;
    if (t.kind === 'tft-comp' || t.kind === 'tft-unit') {
      const id = t.kind === 'tft-comp' ? t.id : COMPS.find((c) => c.units.some((u) => u.name.toLowerCase() === t.name.toLowerCase()))?.id;
      setTab('comps');
      setPlaystyle('All playstyles');
      if (id) {
        // Picked comps must be visible even when the selected components filter them out.
        if (!filterCompsByComponents(state.components).some((f) => f.comp.id === id)) patchTft({ components: [] });
        setFlashId(id);
      }
    } else if (t.kind === 'tft-item') {
      setTab('items'); // ItemCalculator picks up the two components
      return;
    } else if (t.kind === 'tft-tiers') {
      setTab('tiers');
    } else return;
    consumeSearchNav(['tft-comp', 'tft-unit', 'tft-tiers']);
  }, [search.token]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!flashId) return;
    const raf = requestAnimationFrame(() => document.getElementById(`comp-${flashId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    const timer = window.setTimeout(() => setFlashId(null), 1600);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [flashId, search.token]);

  const fits = useMemo(() => filterCompsByComponents(state.components), [state.components]);
  const visible = fits.filter((f) => playstyle === 'All playstyles' || f.comp.playstyle === playstyle);
  const ready = activeCount(settings, 'tft') > 0;

  const previewing = overlay.preview;
  const togglePreview = async () => {
    setOverlayMode('tft');
    if (!isTauri()) {
      window.open('/overlay.html?preview=1', '_blank', 'width=1280,height=720');
      return;
    }
    try {
      await invoke('overlay_set_preview', { enabled: !previewing });
    } catch {
      /* overlay commands not registered: nothing to launch */
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-hub-glow px-8 pb-6 pt-5">
      <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-5">
        <PageBanner
          game="tft"
          icon={<img src="/games/icons/tft.png" alt="" draggable={false} className="h-9 w-9 object-contain" />}
          title={<span data-no-i18n>Teamfight Tactics</span>}
          subtitle="Example comps with positioning and items, plus the item calculator, your match review and the training lab."
          aside={
          <span className={cx('pill flex items-center gap-1.5 border', ready ? 'border-status-success/40 bg-obsidian text-status-success-text' : 'border-line bg-obsidian-card text-ink-muted')}>
            <span className={cx('h-1.5 w-1.5 rounded-full', ready ? 'bg-status-success' : 'bg-ink-muted')} />
            Auto-Overlay: {ready ? 'Ready' : 'Off'}
          </span>
          }
        />
        <div className="flex items-center gap-3">
          <button type="button" aria-label="Back to hub" onClick={onBack}
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-line text-ink-muted transition hover:bg-brand-primary/15 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent">
            <ChevronLeft size={18} />
          </button>
          <div className="flex flex-wrap rounded-lg border border-line bg-obsidian-bar p-0.5" role="tablist">
            {TABS.map((t) => (
              <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
                className={cx('rounded-md px-3 py-1 text-[13px] font-semibold transition', tab === t.id ? 'bg-brand-primary text-white' : 'text-ink-muted hover:text-ink')}>
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {META_INFO.isSample && SAMPLE_TABS.has(tab) && <p className="text-[12px] text-ink-muted">Example data: the comps, tiers, statistics and lobby numbers here are made up to show how the tool works. They do not come from the current patch.</p>}
        {tab === 'review' && <div className="flex flex-col gap-8"><TftHistory /><PostGameCoach /></div>}
        {tab === 'coach' && <Suspense fallback={null}><PersonalCoach game="tft" /></Suspense>}
        {tab === 'video' && <Suspense fallback={null}><VisionReview game="tft" /></Suspense>}
        {tab === 'lab' && <TftLab />}
        {tab === 'comps' && (
          <>
            <ComponentBar
              selected={state.components} onChange={(components) => patchTft({ components })}
              rank={rank} onRank={setRank} playstyle={playstyle} onPlaystyle={setPlaystyle} playstyles={PLAYSTYLES}
            />
            <div className="grid grid-cols-[68fr_32fr] items-start gap-5">
              <div className="flex flex-col gap-3">
                {visible.map((f) => (
                  <div key={f.comp.id} id={`comp-${f.comp.id}`} className={cx('rounded-xl transition-shadow duration-500', flashId === f.comp.id && 'shadow-glow-accent')}>
                    <CompCard
                      fit={f} showFit={state.components.length >= 2}
                      contested={SAMPLE_LOBBY[f.comp.id] ?? 0} tracked={state.trackedCompId === f.comp.id}
                      onToggleTrack={() => patchTft({ trackedCompId: state.trackedCompId === f.comp.id ? null : f.comp.id })}
                    />
                  </div>
                ))}
                {visible.length === 0 && <p className="rounded-xl border border-line bg-obsidian-card p-5 text-sm text-ink-muted">No comps match this playstyle.</p>}
              </div>
              <SimulatorPanel state={state} previewing={previewing} onPreview={() => void togglePreview()} />
            </div>
          </>
        )}

        {tab === 'items' && <ItemCalculator />}
        {tab === 'tiers' && <TierList />}
        {tab === 'planner' && <TeamPlanner state={state} focusId={advice.focus?.id ?? COMPS[0].id} />}
        {tab === 'overlays' && <OverlaysTab game="tft" />}
      </div>
    </div>
  );
}
