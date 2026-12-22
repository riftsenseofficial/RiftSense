import { lazy, Suspense, useEffect, useState } from 'react';
import { useDDragon } from '../../hooks/useDDragon';
import { useLang } from '../../i18n';
import type { StoredRecord } from '../../intelligence/lol';
import { cx } from '../../lib/cx';
import DdIcon from '../DdIcon';
import LolCoach from './LolCoach';
import { CoachTabs, type CoachTab } from './tabs';

const VisionReview = lazy(() => import('../vision/VisionReview'));

/** While the League client is closed: the newest matches that are stored in full on this computer. */
export default function StoredReviews() {
  const lang = useLang();
  const dd = useDDragon();
  const [records, setRecords] = useState<StoredRecord[] | null>(null);
  const [at, setAt] = useState(0);
  const [tab, setTab] = useState<CoachTab>('coach');
  useEffect(() => {
    let off = false;
    import('../../intelligence/app').then((m) => m.lol.records()).then((r) => { if (!off) setRecords(r); }, (e) => { console.warn('[lol coach]', e); if (!off) setRecords([]); });
    return () => { off = true; };
  }, []);
  if (!records) return null;
  const r = records[at]?.record, video = <Suspense fallback={null}><VisionReview game="lol" /></Suspense>;
  if (!r) return video;
  const say = (en: string, sr: string) => (lang === 'sr' ? sr : en);
  return (
    <div className="flex flex-col gap-4">
      <section data-no-i18n className="panel px-5 py-4">
        <h2 className="font-display text-[15px] font-bold text-ink">{say('Stored on this computer', 'Sačuvano na ovom računaru')}</h2>
        <p className="mt-0.5 text-[12.5px] text-ink-muted">{say('Your newest analysed matches can be reviewed without the League client.', 'Tvoje najnovije analizirane mečeve možeš pregledati i bez League klijenta.')}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {records.map(({ record: x, championId, playerId }, i) => {
            const win = x.teams.find((t) => t.id === (x.me <= 5 ? 100 : 200))?.win ?? null;
            return (
              <button key={`${playerId}${x.identity.matchId}`} type="button" aria-pressed={i === at} onClick={() => setAt(i)} className={cx('row-surface flex items-center gap-2.5 px-3 py-2 text-left', i === at && 'border border-brand-active')}>
                <DdIcon src={dd.champion(championId)?.iconUrl} alt={dd.championName(championId)} size={32} />
                <span>
                  <span className={cx('block text-[13px] font-semibold', win === null ? 'text-ink' : win ? 'text-status-success-text' : 'text-status-danger-text')}>{win === null ? dd.championName(championId) : win ? say('Victory', 'Pobjeda') : say('Defeat', 'Poraz')}</span>
                  {x.playedAt && <span className="num text-[12px] text-ink-muted">{new Date(x.playedAt).toLocaleDateString(lang === 'sr' ? 'sr-Latn' : 'en-GB')}</span>}
                </span>
              </button>
            );
          })}
        </div>
      </section>
      <CoachTabs tab={tab} onTab={setTab} overview={false} />
      {tab === 'video' ? video : tab !== 'overview' && <LolCoach key={r.identity.matchId} match={{ gameId: r.identity.sourceId, platform: r.identity.platform, participantId: r.me, championId: records[at]!.championId }} tab={tab} onTab={setTab} />}
    </div>
  );
}
