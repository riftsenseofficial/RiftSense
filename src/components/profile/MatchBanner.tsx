import { Sparkles } from 'lucide-react';
import DdIcon from '../DdIcon';
import { useDDragon } from '../../hooks/useDDragon';
import type { MatchAnalysis } from '../../engine/postMatchEngine';
import { LANE_LABEL, ago, damageShare, duration, kdaRatio, queueName } from '../../lib/matchFormat';
import { cx } from '../../lib/cx';
import type { MatchSummary } from '../../types/match';

const Stat = ({ label, value, sub }: { label: string; value: string; sub?: string }) => (
  <div className="min-w-[84px]">
    <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted">{label}</p>
    <p className="num font-display text-[20px] font-bold leading-tight text-ink">{value}</p>
    {sub && <p className="num text-[11px] text-ink-muted">{sub}</p>}
  </div>
);

/** Victory / Defeat banner with KDA, gold, damage share and the cyan AI Score badge. */
export default function MatchBanner({ match: m, analysis }: { match: MatchSummary; analysis: MatchAnalysis | null }) {
  const dd = useDDragon();
  const share = damageShare(m);
  return (
    <section
      className={cx('panel flex flex-wrap items-center gap-x-6 gap-y-3 border-l-4 px-5 py-4', m.win ? 'border-l-status-success' : 'border-l-status-danger')}
      aria-label="Match summary"
    >
      <DdIcon src={dd.champion(m.championId)?.iconUrl} alt={dd.championName(m.championId)} size={56} />
      <div className="min-w-[150px]">
        <p className={cx('font-display text-[22px] font-extrabold leading-none', m.win ? 'text-status-success-text' : 'text-status-danger-text')}>{m.win ? 'VICTORY' : 'DEFEAT'}</p>
        <p className="mt-1 text-[12px] text-ink-muted">
          {queueName(m)}{LANE_LABEL[m.lane] ? ` • ${LANE_LABEL[m.lane]}` : ''} • {duration(m.durationSec)} • {ago(m.createdAt)}
        </p>
        <p className="text-[12px] text-ink-body">{dd.championName(m.championId)}</p>
      </div>

      <div className="flex flex-1 flex-wrap items-center gap-6">
        <Stat label="KDA" value={`${m.kills} / ${m.deaths} / ${m.assists}`} sub={`${kdaRatio(m)} ratio`} />
        <Stat label="Gold" value={`${(m.gold / 1000).toFixed(1)}k`} sub={`${m.cs} CS`} />
        <Stat label="Damage share" value={share === null ? '—' : `${share}%`} sub={`${(m.damage / 1000).toFixed(1)}k dmg`} />
      </div>

      {analysis && (
        <div
          className="flex items-center gap-2.5 rounded-xl border border-brand-accent/50 bg-brand-accent/10 px-4 py-2.5 shadow-glow-accent"
          title={analysis.subScores.map((s) => `${s.label} ${s.value}`).join(' · ')}
        >
          <Sparkles size={18} className="text-brand-accent" />
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wide text-brand-soft">RiftSense Score</p>
            <p className="num font-display text-[22px] font-extrabold leading-none text-brand-accent">
              {analysis.score}<span className="ml-1.5 text-[13px] font-bold text-ink">({analysis.badge})</span>
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
