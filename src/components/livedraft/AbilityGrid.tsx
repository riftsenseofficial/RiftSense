import { realSkillPlan, skillPlan } from '../../engine/championGuide';
import type { RealSkills } from '../../services/opgg';
import { useChampionAbilities } from '../../hooks/useChampionAbilities';
import { useDDragon } from '../../hooks/useDDragon';
import DdIcon from '../DdIcon';
import { ChevronRight } from 'lucide-react';
import { cx } from '../../lib/cx';

const ROWS = ['Q', 'W', 'E', 'R'] as const;
const CELL: Record<string, string> = {
  Q: 'border-[#F97316]/70 bg-[#F97316]/15 text-[#FDBA74]',
  W: 'border-[#14B8A6]/70 bg-[#14B8A6]/15 text-[#5EEAD4]',
  E: 'border-[#A855F7]/70 bg-[#A855F7]/15 text-[#D8B4FE]',
  R: 'border-[#EAB308]/70 bg-[#EAB308]/15 text-[#FDE047]',
};

/** Ability max priority (Q > W > E with spell icons) + full-width 1-18 level grid. */
export default function AbilityGrid({ championId, real }: { championId: number; real?: RealSkills | null }) {
  const dd = useDDragon();
  const champ = dd.champion(championId);
  const abilities = useChampionAbilities(champ?.id);
  const realPlan = realSkillPlan(real);
  const plan = realPlan ?? (champ ? skillPlan(dd, championId) : null);
  if (!plan) return null;

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <h3 className="font-display text-[15px] font-semibold">Ability Max Order</h3>
          <span className="rounded-md bg-[#7B5CFA]/15 px-2 py-0.5 text-[12px] font-semibold text-[#34D399]">
            {realPlan && real ? <span className="num">{`${Math.round(real.pickRate * 100)}% of games · ${(real.winRate * 100).toFixed(1)}% WR`}</span> : plan.curated ? 'Max priority' : 'Typical for archetype'}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {plan.priority.map((s, i) => (
            <span key={s} className="flex items-center gap-1.5">
              {i > 0 && <ChevronRight size={14} className="text-ink-muted" />}
              <div className="relative">
                <DdIcon src={abilities.icon(s)} alt={`${s}: ${abilities.name(s) ?? ''}`} size={30} className="rounded-md" />
                <span className="absolute -bottom-1 -right-1 flex h-3.5 w-3.5 items-center justify-center rounded bg-[#0F1218] text-[10.5px] font-bold text-ink ring-1 ring-white/15">
                  {s}
                </span>
              </div>
            </span>
          ))}
        </div>
      </div>

      <div className="w-full overflow-x-auto">
        <table className="w-full table-fixed border-separate border-spacing-[3px]" aria-label="Ability level-up order">
          <thead>
            <tr>
              <th className="w-7" />
              {plan.levels.map((_, i) => (
                <th key={i} className="num pb-1 text-center text-[12px] font-semibold text-ink-muted">
                  {i + 1}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROWS.map((row) => (
              <tr key={row}>
                <td className="w-7">
                  <DdIcon src={abilities.icon(row)} alt={row} size={24} className="rounded-[5px]" />
                </td>
                {plan.levels.map((s, i) => (
                  <td
                    key={i}
                    className={cx(
                      'h-6 rounded-[4px] text-center text-[12px] font-bold transition-colors',
                      s === row ? cx('border', CELL[row]) : 'bg-[#181B22]/90'
                    )}
                  >
                    {s === row ? row : ''}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}