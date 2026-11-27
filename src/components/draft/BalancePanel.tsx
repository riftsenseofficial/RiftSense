import { cx } from '../../lib/cx';
import type { Rating, TeamBalance, TraitScore } from '../../engine/types';

const RATING_STYLE: Record<Rating, string> = {
  Low: 'border-status-warning/40 bg-status-warning/10 text-status-warning-text',
  Good: 'border-brand-accent/40 bg-brand-accent/10 text-brand-soft',
  High: 'border-status-success/40 bg-status-success/10 text-status-success-text',
};

function Pill({ label, score, picked }: { label: string; score: TraitScore; picked: number }) {
  return (
    <span
      className={cx(
        'flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[12px] font-semibold',
        picked ? RATING_STYLE[score.rating] : 'border-line bg-obsidian-raised text-ink-muted',
      )}
    >
      {label}
      <span className="num">{picked ? score.rating : '—'}</span>
    </span>
  );
}

/** Team Damage & Role Balance: AD / AP / True bar plus four tactical trait pills. */
export default function BalancePanel({ balance }: { balance: TeamBalance }) {
  const { adPercent: ad, apPercent: ap, truePercent: tr, picked } = balance;
  const empty = picked === 0;

  return (
    <section aria-label="Team balance" className="rounded-xl border border-line bg-obsidian-card p-4">
      <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">Team damage & role balance</h2>

      <div
        role="img"
        aria-label={empty ? 'No picks yet' : `${ad}% AD, ${ap}% AP, ${tr}% true damage`}
        className="flex h-3 w-full overflow-hidden rounded-full bg-obsidian-raised"
      >
        {!empty && (
          <>
            <span className="bg-status-warning transition-[width] duration-300" style={{ width: `${ad}%` }} />
            <span className="bg-brand-accent transition-[width] duration-300" style={{ width: `${ap}%` }} />
            <span className="bg-slate-200 transition-[width] duration-300" style={{ width: `${tr}%` }} />
          </>
        )}
      </div>
      <div className="num mt-2 flex justify-between text-[12px] font-semibold">
        <span className="text-status-warning-text">{empty ? '—' : `${ad}%`} AD</span>
        <span className="text-brand-soft">{empty ? '—' : `${ap}%`} AP</span>
        <span className="text-slate-200">{empty ? '—' : `${tr}%`} True</span>
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <Pill label="Engage" score={balance.engage} picked={picked} />
        <Pill label="Frontline" score={balance.frontline} picked={picked} />
        <Pill label="Waveclear" score={balance.waveclear} picked={picked} />
        <Pill label="Scaling" score={balance.scaling} picked={picked} />
      </div>
    </section>
  );
}
