import { ShoppingBag } from 'lucide-react';
import type { LiveAnalysis } from '../../engine/liveGameEngine';
import { useDDragon } from '../../hooks/useDDragon';

export default function ShopAdvice({ analysis }: { analysis: LiveAnalysis }) {
  const dd = useDDragon();
  const { advice, enemyDamage: d } = analysis;
  return (
    <div className="glass-hud w-[320px] rounded-xl p-3">
      <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-brand-soft">
        <span className="flex items-center gap-1.5"><ShoppingBag size={12} /> Adaptive shop</span>
        <span className="num normal-case text-ink-muted">
          AD {d.adPercent}% · AP {d.apPercent}% · Heal {d.healingThreat}
        </span>
      </div>
      {advice.length === 0 ? (
        <p className="text-[12px] text-ink-muted">No counter-item needed right now. Follow your core build.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {advice.map((a) => {
            const icon = dd.item(a.itemId)?.iconUrl;
            return (
              <li key={a.itemId} className="flex items-start gap-2.5">
                {icon && <img src={icon} alt="" className="h-9 w-9 shrink-0 rounded-md border border-line-strong" />}
                <p className="text-[12.5px] leading-snug text-ink-body">{a.reason}</p>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
