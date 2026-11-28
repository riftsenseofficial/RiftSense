import { Clock, Eye, ShoppingBag, Sparkles, Swords } from 'lucide-react';
import type { ReactNode } from 'react';
import DdIcon from '../../components/DdIcon';
import ShardIcon from '../../components/ShardIcon';
import { useDDragon } from '../../hooks/useDDragon';
import { cx } from '../../lib/cx';
import type { Build } from '../../types/build';
import type { Popup } from '../popups';

const ICON: Record<Popup['kind'], ReactNode> = {
  runes: <Sparkles size={13} />,
  trinket: <Eye size={13} />,
  objective: <Swords size={13} />,
  shop: <ShoppingBag size={13} />,
  recall: <Clock size={13} />,
};
const TONE: Record<Popup['kind'], string> = {
  runes: 'text-brand-soft',
  trinket: 'text-[#FBBF24]',
  objective: 'text-[#F87171]',
  shop: 'text-[#34D399]',
  recall: 'text-[#38BDF8]',
};

function RunesCard({ build }: { build: Build }) {
  const dd = useDDragon();
  const perks = build.runes.selectedPerkIds;
  const primary = dd.style(build.runes.primaryStyleId)?.name;
  const secondary = dd.style(build.runes.subStyleId)?.name;
  return (
    <div className="flex items-center gap-1.5">
      {perks.slice(0, 6).map((id, i) => {
        const icon = dd.perkIcon(id);
        return icon ? (
          <img key={`${id}-${i}`} src={icon} alt={dd.perkName(id)} title={dd.perkName(id)} className={i === 0 ? 'h-9 w-9 rounded-full border border-brand-accent' : 'h-7 w-7 rounded-full border border-line-strong'} />
        ) : (
          <span key={`${id}-${i}`} className="h-7 w-7 rounded-full border border-line-strong bg-white/5" />
        );
      })}
      <span className="mx-1 h-6 w-px bg-white/15" />
      {perks.slice(6, 9).map((id, i) => (
        <span key={`s-${id}-${i}`} className="flex h-6 w-6 items-center justify-center rounded-full border border-line-strong bg-obsidian/80">
          <ShardIcon id={id} size={16} title={dd.perkName(id)} />
        </span>
      ))}
      <span className="ml-1 max-w-[150px] truncate text-[11px] text-ink-muted">{[primary, secondary].filter(Boolean).join(' + ')}</span>
    </div>
  );
}

/**
 * The pop-up layer: short cards high on the screen, just under the scoreboard, that appear at the
 * right moment and hide themselves (see overlay/popups.ts).
 */
export default function PopupStack({ popups, build, test }: { popups: Popup[]; build: Build | null; test?: boolean }) {
  const dd = useDDragon();
  if (popups.length === 0) return null;
  return (
    <div className="pointer-events-none absolute left-1/2 top-[7.5%] flex -translate-x-1/2 flex-col items-center gap-2">
      {popups.map((p) => (
        <div
          key={p.key}
          className={cx('glass-hud rs-popup flex min-w-[260px] max-w-[520px] items-center gap-3 rounded-xl px-3.5 py-2.5', test && 'outline-dashed outline-2 outline-offset-4 outline-brand-accent')}
          style={{ animationDuration: `${p.ms}ms` }}
        >
          {p.kind === 'runes' && build ? (
            <div className="flex flex-col gap-1.5">
              <span className={cx('flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide', TONE.runes)}>{ICON.runes} {p.title}</span>
              <RunesCard build={build} />
            </div>
          ) : (
            <>
              {p.itemId ? <DdIcon src={dd.item(p.itemId)?.iconUrl} alt={dd.item(p.itemId)?.name ?? ''} size={36} className="rounded-lg" /> : null}
              <div className="min-w-0">
                <p className={cx('flex items-center gap-1.5 text-[13px] font-bold', TONE[p.kind])}>
                  {ICON[p.kind]} <span className="truncate text-ink">{p.title}</span>
                </p>
                {p.detail && <p className="truncate text-[11.5px] text-ink-body">{p.detail}</p>}
              </div>
            </>
          )}
        </div>
      ))}
    </div>
  );
}
