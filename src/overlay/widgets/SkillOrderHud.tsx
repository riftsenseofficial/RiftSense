import { ChevronRight, Wand2 } from 'lucide-react';
import { useMemo } from 'react';
import { skillPlan } from '../../engine/championGuide';
import { useChampionAbilities } from '../../hooks/useChampionAbilities';
import { useDDragon } from '../../hooks/useDDragon';
import { cx } from '../../lib/cx';
import DdIcon from '../../components/DdIcon';
import type { LiveGame } from '../../types/live';
import { DEFAULT_MAX, SKILL_KEYS, adviseSkills, type MaxRanks, type Ranks, type SkillKey } from '../skillOrder';

/** Same Q/W/E/R colours as the Live Draft "Ability Max Order" grid. */
const TONE: Record<SkillKey, string> = {
  Q: 'border-[#F97316]/70 bg-[#F97316]/15 text-[#FDBA74]',
  W: 'border-[#14B8A6]/70 bg-[#14B8A6]/15 text-[#5EEAD4]',
  E: 'border-[#A855F7]/70 bg-[#A855F7]/15 text-[#D8B4FE]',
  R: 'border-[#EAB308]/70 bg-[#EAB308]/15 text-[#FDE047]',
};

/**
 * Recommended Skill Order: live level + skill ranks from the Live Client API (activePlayer), the
 * champion's max priority from championGuide, and the next point to spend, highlighted.
 */
export default function SkillOrderHud({ game }: { game: LiveGame }) {
  const dd = useDDragon();
  const me = game.active;
  const champ = useMemo(() => {
    const name = me?.championName.toLowerCase();
    return name ? dd.allChampions().find((c) => c.name.toLowerCase() === name) : undefined;
  }, [dd, me?.championName]);
  const abilities = useChampionAbilities(champ?.id);
  const plan = champ ? skillPlan(dd, champ.key) : null;
  if (!me || !champ || !plan) return null;

  const ranks: Ranks = { Q: 0, W: 0, E: 0, R: 0 };
  for (const a of me.abilities) if (a.key in ranks) ranks[a.key as SkillKey] = a.level;
  const max: MaxRanks = {
    Q: abilities.maxRank('Q') ?? DEFAULT_MAX.Q,
    W: abilities.maxRank('W') ?? DEFAULT_MAX.W,
    E: abilities.maxRank('E') ?? DEFAULT_MAX.E,
    R: abilities.maxRank('R') ?? DEFAULT_MAX.R,
  };
  const advice = adviseSkills(plan.priority, ranks, max, me.level);
  const levelUp = advice.unspent > 0;

  return (
    <div className={cx('glass-hud w-[300px] rounded-xl p-3', levelUp && 'shadow-glow-accent')}>
      <div className="mb-2 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-brand-soft">
        <span className="flex items-center gap-1.5"><Wand2 size={12} /> Skill order</span>
        <span className="num text-ink-muted normal-case">Lvl {me.level} · Max {plan.priority.join(' > ')}</span>
      </div>

      <div className="flex items-end justify-between gap-2">
        {SKILL_KEYS.map((k) => {
          const isNext = advice.next === k;
          return (
            <div key={k} className="flex flex-col items-center gap-1">
              <div className={cx('relative flex rounded-lg', isNext && cx('ring-2 ring-brand-accent', levelUp && 'animate-pulse'))}>
                <DdIcon src={abilities.icon(k)} alt={`${k}: ${abilities.name(k) ?? ''}`} size={40} className="rounded-lg" />
                <span className={cx('absolute -bottom-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded border px-0.5 text-[10px] font-bold', TONE[k])}>
                  {k}
                </span>
              </div>
              <div className="flex gap-[3px]" aria-label={`${k} rank ${ranks[k]} of ${max[k]}`}>
                {Array.from({ length: max[k] }, (_, i) => (
                  <span key={i} className={cx('h-1.5 w-1.5 rounded-full', i < ranks[k] ? 'bg-brand-accent' : 'bg-white/15')} />
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {advice.next && (
        <p className={cx('mt-2.5 flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px]', levelUp ? 'bg-brand-primary/25 text-ink' : 'bg-white/5 text-ink-body')}>
          <span className="font-semibold">{levelUp ? `Level up ${advice.next} now` : `Next at level ${me.level + 1}: ${advice.next}`}</span>
          {advice.unspent > 1 && <span className="text-ink-muted">({advice.unspent} points)</span>}
          {advice.then.length > 0 && (
            <span className="ml-auto flex items-center gap-0.5 text-[11px] text-ink-muted">
              then
              {advice.then.map((k, i) => (
                <span key={i} className="flex items-center">
                  {i > 0 && <ChevronRight size={10} />}
                  <b className="ml-0.5 text-ink-body">{k}</b>
                </span>
              ))}
            </span>
          )}
        </p>
      )}
    </div>
  );
}
