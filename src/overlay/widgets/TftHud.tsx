import { Coins, Compass } from 'lucide-react';
import HexBoard from '../../components/tft/HexBoard';
import { compById } from '../../data/tftComps';
import { useGameData } from '../../intelligence/app/useGameData';
import { rulesOf } from '../../intelligence/tft/rules';
import { currentSet } from '../../intelligence/tft/sets';
import type { TftState } from '../tftState';

/**
 * TFT overlay. Riot's TFT policy allows fixed information during a match and forbids advice, scouting or
 * predictions from the state of the game, so nothing here reads gold, health, units or opponents.
 */
interface Props { state: TftState }

/** The comp the player chose to track, exactly as it is in the hub. */
export function TftPivotWidget({ state }: Props) {
  const comp = compById(state.trackedCompId);
  return (
    <div className="glass-hud w-[300px] rounded-xl p-3 shadow-glow-accent">
      <div className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wide text-brand-soft"><Compass size={12} /> Tracked comp</div>
      {comp ? (
        <>
          <p className="mb-1.5 text-[13.5px] font-bold text-ink" data-no-i18n>{comp.name}</p>
          <HexBoard units={comp.units} size={28} />
        </>
      ) : <p className="text-[12.5px] leading-snug text-ink-muted">Track a comp in the TFT hub to see its positions here.</p>}
    </div>
  );
}

/** Shop odds and XP of every level: the same table for everyone, all match long. */
export function TftEconomyWidget() {
  useGameData();
  const rules = rulesOf(currentSet());
  if (!rules) return null;
  return (
    <div className="glass-hud w-[300px] rounded-xl p-3">
      <div className="mb-2 flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-wide text-brand-soft"><Coins size={12} /> Shop odds &amp; XP</div>
      <table className="num w-full text-right text-[12px] text-ink-body" data-no-i18n>
        <thead><tr className="text-ink-muted"><th className="text-left font-semibold">Lvl</th>{[1, 2, 3, 4, 5].map((c) => <th key={c} className="font-semibold">{c}g</th>)}<th className="font-semibold">XP</th></tr></thead>
        <tbody>
          {Object.entries(rules.odds.value).filter(([l]) => Number(l) >= 3 && Number(l) <= rules.maxLevel).map(([l, odds]) => (
            <tr key={l}><td className="text-left font-semibold text-ink">{l}</td>{[0, 1, 2, 3, 4].map((i) => <td key={i}>{odds[i] ? `${odds[i]}%` : '–'}</td>)}<td>{rules.xpToNext.value[Number(l)] ?? '–'}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
