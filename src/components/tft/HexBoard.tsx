import { useTftDragon } from '../../hooks/useTftDragon';
import type { CompUnit } from '../../engine/tftTypes';
import { COST_COLOR } from './tftUi';

const ROWS = 4;
const COLS = 7;
const HEX = 'polygon(50% 0%, 100% 25%, 100% 75%, 50% 100%, 0% 75%, 0% 25%)';

interface Props {
  units: CompUnit[];
  owned?: Set<string>;
  /** Hex width in px. */
  size?: number;
  /** Kept for API compatibility: portraits replaced the 3-letter labels. */
  showLabels?: boolean;
}

/**
 * 4x7 hex positioning grid. Row 0 is the frontline (top), odd rows are offset like the in-game
 * board. Every unit is its official portrait cropped to a hex, ringed in its cost color.
 */
export default function HexBoard({ units, owned, size = 34 }: Props) {
  const tft = useTftDragon();
  const h = size * 1.1;
  const byPos = new Map(units.map((u) => [`${u.row}:${u.col}`, u]));
  return (
    <div className="inline-flex flex-col" role="img" aria-label="Hex positioning grid">
      {Array.from({ length: ROWS }, (_, r) => (
        <div key={r} className="flex" style={{ marginLeft: r % 2 ? size / 2 : 0, marginTop: r ? -h * 0.16 : 0, gap: 2 }}>
          {Array.from({ length: COLS }, (_, c) => {
            const u = byPos.get(`${r}:${c}`);
            const have = u && owned ? owned.has(u.id.toLowerCase().replace(/[^a-z0-9]/g, '')) : true;
            const src = u ? tft.unitIcon(u.name) : undefined;
            return (
              <div
                key={c}
                title={u ? `${u.name} (${u.cost}g)${u.carry ? ' · carry' : ''}${have ? '' : ' · not owned'}` : undefined}
                style={{
                  width: size,
                  height: h,
                  clipPath: HEX,
                  background: u ? COST_COLOR[u.cost] : 'rgba(148,163,184,0.12)',
                  opacity: u && !have ? 0.4 : 1,
                  padding: u ? 2 : 0,
                }}
              >
                {u && (
                  <div className="h-full w-full bg-obsidian" style={{ clipPath: HEX }}>
                    {src && <img src={src} alt={u.name} draggable={false} className="h-full w-full object-cover" />}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ))}
      <div className="mt-1.5 flex justify-between text-[10.5px] uppercase tracking-wide text-ink-muted"><span>Front</span><span>Back</span></div>
    </div>
  );
}
