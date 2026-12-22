import { useLang } from '../../i18n';
import { cx } from '../../lib/cx';

/** Kept apart from the views, so that opening Match History does not load the analysis. */
const TABS = {
  overview: { en: 'Match Overview', sr: 'Pregled meča' },
  coach: { en: 'Coach', sr: 'Coach' },
  trends: { en: 'Trends', sr: 'Trendovi' },
  timeline: { en: 'Timeline', sr: 'Timeline' },
  decisions: { en: 'Decisions', sr: 'Odluke' },
  objectives: { en: 'Objectives', sr: 'Objektivi' },
  economy: { en: 'Economy', sr: 'Ekonomija' },
  fights: { en: 'Team Fights', sr: 'Teamfightovi' },
  build: { en: 'Build', sr: 'Build' },
  training: { en: 'Training Plan', sr: 'Plan treninga' },
  video: { en: 'Video Review', sr: 'Pregled snimka' },
};
export type CoachTab = keyof typeof TABS;
/** Tabs about one match. The video review works with recordings instead. */
export type MatchTab = Exclude<CoachTab, 'overview' | 'video'>;

export function CoachTabs({ tab, onTab, overview = true }: { tab: CoachTab; onTab: (t: CoachTab) => void; overview?: boolean }) {
  const lang = useLang();
  return (
    <div data-no-i18n className="flex flex-wrap gap-x-5 border-b border-line" role="tablist" aria-label={lang === 'sr' ? 'Analiza meča' : 'Match analysis'}>
      {(Object.keys(TABS) as CoachTab[]).filter((t) => overview || t !== 'overview').map((t) => (
        <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => onTab(t)}
          className={cx('relative -mb-px border-b-2 pb-2 pt-1 text-[13.5px] font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent', tab === t ? 'border-brand-accent text-ink' : 'border-transparent text-ink-muted hover:text-ink')}>
          {TABS[t][lang]}
        </button>
      ))}
    </div>
  );
}
