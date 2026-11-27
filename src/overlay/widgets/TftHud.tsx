import EconomyCard from '../../components/tft/EconomyCard';
import PivotCopilot from '../../components/tft/PivotCopilot';
import type { TftAdvice } from '../../hooks/useTftAdvice';
import type { TftState } from '../tftState';

interface Props {
  advice: TftAdvice;
  state: TftState;
}

/** Compact Auto-Pivot + hex positioning copilot for the overlay. */
export function TftPivotWidget({ advice, state }: Props) {
  return (
    <div className="glass-hud w-[300px] rounded-xl p-3 shadow-glow-accent">
      <PivotCopilot advice={advice} state={state} boardSize={28} />
    </div>
  );
}

/** Economy & leveling advisor with the next opponent. */
export function TftEconomyWidget({ advice, state }: Props) {
  return (
    <div className="glass-hud w-[300px] rounded-xl p-3">
      <EconomyCard advice={advice} state={state} />
    </div>
  );
}
