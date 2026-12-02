import { useEffect, useMemo, useState } from 'react';
import { skillPlan } from '../../engine/championGuide';
import { useChampionAbilities } from '../../hooks/useChampionAbilities';
import { useDDragon } from '../../hooks/useDDragon';
import { findLiveChampion } from '../../lib/liveChampion';
import type { LiveGame } from '../../types/live';
import { useOverlaySettings } from '../settings';
import { skillSlotRects } from '../skillHud';
import { DEFAULT_MAX, adviseSkills, type MaxRanks, type Ranks, type SkillKey } from '../skillOrder';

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
 * HUD Skill Level-Up Highlight: a gold frame and a ▼ arrow directly over the game's own Q/W/E/R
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
  return (
    <div className="pointer-events-none fixed inset-0">
      {shown.map((r) => {
        const main = r.key === target;
        return (
          <div key={r.key} className="absolute" style={{ left: r.cx - r.size / 2, top: r.cy - r.size / 2, width: r.size, height: r.size }}>
            <div className={main ? 'rs-skill-frame absolute inset-0 rounded-md' : 'absolute inset-0 rounded-md outline-dashed outline-1 outline-[#F5C451]/60'} />
            {main && (
              <>
                {/* Gold ring on the level-up button right above the icon. */}
                <div
                  className="absolute left-1/2 -translate-x-1/2 rounded-full border-2 border-[#F5C451] shadow-[0_0_10px_rgba(245,196,81,0.8)]"
                  style={{ top: r.levelUpY - r.cy + r.size / 2 - r.size * 0.21, width: r.size * 0.62, height: r.size * 0.42 }}
                />
                <span
                  className="rs-skill-arrow absolute left-1/2 font-black leading-none text-[#F5C451] drop-shadow-[0_0_6px_rgba(245,196,81,0.9)]"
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
