import { COMPS } from '../../data/tftComps';
import type { Tier } from '../../engine/tftTypes';
import { TierBadge, UnitTile } from './tftUi';

const TIERS: Tier[] = ['S', 'A', 'B'];

export default function TierList() {
  return (
    <div className="flex flex-col gap-3">
      {TIERS.map((t) => {
        const comps = COMPS.filter((c) => c.tier === t).sort((a, b) => a.avgPlace - b.avgPlace);
        if (!comps.length) return null;
        return (
          <div key={t} className="flex gap-4 rounded-xl border border-line bg-obsidian-card p-4">
            <TierBadge tier={t} />
            <div className="grid flex-1 grid-cols-2 gap-3">
              {comps.map((c) => {
                const carry = c.units.find((u) => u.carry) ?? c.units[0];
                return (
                  <div key={c.id} className="flex items-center gap-3 rounded-lg bg-obsidian-raised px-3 py-2">
                    <UnitTile name={carry.name} cost={carry.cost} starLevel={carry.stars} size={38} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-bold text-ink">{c.name}</p>
                      <p className="text-[11px] text-ink-muted">{c.playstyle}</p>
                    </div>
                    <p className="num text-right text-[11px] text-ink-body">{c.avgPlace.toFixed(2)} avg<br />{c.top4Rate.toFixed(1)}% top 4</p>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
