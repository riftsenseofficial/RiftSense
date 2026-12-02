import { useEffect, useMemo, useState } from 'react';
import { skillPlan } from '../../engine/championGuide';
import { useChampionAbilities } from '../../hooks/useChampionAbilities';
import { useDDragon } from '../../hooks/useDDragon';
import { findLiveChampion } from '../../lib/liveChampion';
import type { LiveGame } from '../../types/live';
import { useOverlaySettings } from '../settings';
import { skillSlotRects } from '../skillHud';
import { DEFAULT_MAX, adviseSkills, type MaxRanks, type Ranks, type SkillKey } from '../skillOrder';
import { cx } from '../../lib/cx';
import { LevelUpIcon } from './hudKit';

/** Champions whose R swaps form (4-rank ultimate, rank 1 free at level 1). */
const FORM_CHAMPS = new Set(['Jayce', 'Elise', 'Nidalee']);

function useViewport() {
  const [v, setV] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const on = () => setV({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return v;
}

/**
 * HUD Skill Level-Up Highlight: an emerald frame and a ▼ arrow directly over the game's own Q/W/E/R
 * icon, ONLY while you have an unspent skill point (Live Client API: level vs. ranks taken).
 * It disappears on the next tick (~1 s) after you level the skill. In test mode it stays on Q-R
 * so it can be lined up with the HUD.
 */
export default function SkillLevelUp({ game, preview }: { game: LiveGame; preview: boolean }) {
  const dd = useDDragon();
  const settings = useOverlaySettings();
  const view = useViewport();
  const me = game.active;
  const champ = useMemo(
    () => (me ? findLiveChampion(dd.allChampions(), me) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [dd, me?.championName, me?.championId],
  );
  const abilities = useChampionAbilities(champ?.id);
  const plan = champ ? skillPlan(dd, champ.key) : null;
  if (!me) return null;

  const ranks: Ranks = { Q: 0, W: 0, E: 0, R: 0 };
  for (const a of me.abilities) if (a.key in ranks) ranks[a.key as SkillKey] = a.level;
  const max: MaxRanks = {
    Q: abilities.maxRank('Q') ?? DEFAULT_MAX.Q,
    W: abilities.maxRank('W') ?? DEFAULT_MAX.W,
    E: abilities.maxRank('E') ?? DEFAULT_MAX.E,
    R: abilities.maxRank('R') ?? DEFAULT_MAX.R,
  };
  const advice = plan ? adviseSkills(plan.priority, ranks, max, me.level) : null;
  const target = preview ? (advice?.next ?? 'Q') : advice && advice.unspent > 0 ? advice.next : null;
  if (!target) return null;

  const rects = skillSlotRects(settings.hud, view.w, view.h);
  const shown = preview ? rects : rects.filter((r) => r.key === target);

  // 18-level bar: levels already spent are dimmed, the rest come from the same planner that picks
  // `target`, simulated forward from the REAL ranks (so it always agrees with the frame).
  const spent = Math.max(0, me.level - (advice?.unspent ?? 0));
  const future = plan ? adviseSkills(plan.priority, ranks, max, me.level, Math.max(0, 18 - spent - 1)) : null;
  const seq: (SkillKey | null)[] = future ? [future.next, ...future.then] : [];
  const cells = Array.from({ length: 18 }, (_, i) => (i < spent ? null : (seq[i - spent] ?? null)));
  const nextLevel = spent + 1;
  const formSwap = Boolean(champ && FORM_CHAMPS.has(champ.id));
  const q = rects[0]!;
  const r4 = rects[3]!;
  const arrowFont = Math.max(16, q.size * 0.5);
  const barBottom = q.cy - q.size / 2 - q.size * 0.42 - 4 - arrowFont - 10;
  const barScale = Math.min(1.3, Math.max(0.8, q.size / 50));
  const nextIcon = abilities.icon(target);

  return (
    <div className="pointer-events-none fixed inset-0">
      <div
        className="rs-card absolute flex items-center gap-3 px-3 py-2"
        style={{ left: (q.cx + r4.cx) / 2, top: barBottom, transform: `translate(-50%, -100%) scale(${barScale})`, transformOrigin: 'bottom center' }}
      >
        <div className="flex items-center gap-2">
          <span className="relative h-9 w-9 shrink-0 overflow-hidden rounded-md border border-[#10B981] shadow-[0_0_10px_rgba(16,185,129,0.55)]">
            {nextIcon ? <img src={nextIcon} alt={target} className="h-full w-full" /> : <span className="flex h-full w-full items-center justify-center bg-[#0B1F18] text-[15px] font-black text-[#34D399]">{target}</span>}
            <span className="absolute bottom-0 right-0 rounded-tl bg-[#10B981] px-1 text-[9px] font-black leading-[13px] text-[#04120C]">{target}</span>
          </span>
          <span className="leading-tight">
            <span className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#34D399]">
              <LevelUpIcon size={11} />
              Level up
            </span>
            <span className="block max-w-[120px] truncate text-[12px] font-semibold text-white">{abilities.name(target) ?? `Skill ${target}`}</span>
            {formSwap && target === 'R' && <span className="block text-[9.5px] font-semibold text-[#FBBF24]">Form swap</span>}
          </span>
        </div>
        <div className="flex flex-col gap-0.5">
          <div className="flex gap-[3px]">
            {cells.map((_, i) => (
              <span key={i} className={cx('rs-num w-[22px] text-center text-[8.5px] font-semibold', i + 1 === nextLevel ? 'text-[#34D399]' : 'text-[#64748B]')}>
                {i + 1}
              </span>
            ))}
          </div>
          <div className="flex gap-[3px]">
            {cells.map((k, i) => (
              <span key={i} className="rs-lvl" data-done={i < spent} data-next={i + 1 === nextLevel} data-ult={k === 'R'}>
                {i < spent ? '•' : (k ?? '')}
              </span>
            ))}
          </div>
          {formSwap && (
            <span className="text-[9px] font-medium text-[#9CA3AF]">R swaps form (free rank at level 1) · Q / W / E ranks count for both forms</span>
          )}
        </div>
      </div>
      {shown.map((r) => {
        const main = r.key === target;
        return (
          <div key={r.key} className="absolute" style={{ left: r.cx - r.size / 2, top: r.cy - r.size / 2, width: r.size, height: r.size }}>
            <div className={main ? 'rs-skill-frame absolute inset-0 rounded-md' : 'absolute inset-0 rounded-md outline-dashed outline-1 outline-[#10B981]/60'} />
            {main && (
              <>
                {/* Emerald ring on the level-up button right above the icon. */}
                <div
                  className="absolute left-1/2 -translate-x-1/2 rounded-full border-2 border-[#10B981] shadow-[0_0_10px_rgba(16,185,129,0.8)]"
                  style={{ top: r.levelUpY - r.cy + r.size / 2 - r.size * 0.21, width: r.size * 0.62, height: r.size * 0.42 }}
                />
                <span
                  className="rs-skill-arrow absolute left-1/2 font-black leading-none text-[#34D399] drop-shadow-[0_0_6px_rgba(16,185,129,0.9)]"
                  style={{ bottom: r.size + r.size * 0.42 + 4, fontSize: Math.max(16, r.size * 0.5) }}
                >
                  ▼
                </span>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
