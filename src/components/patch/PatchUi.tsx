import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeftRight, Sparkles, TrendingDown, TrendingUp, X, type LucideIcon } from 'lucide-react';
import { useDDragon } from '../../hooks/useDDragon';
import { cx } from '../../lib/cx';
import { useTftDragon } from '../../hooks/useTftDragon';
import { getTftState, tftChampionIconUrl, tftItemIconUrl } from '../../services/ddragon';
import type { PatchEntry, PatchGame } from '../../services/patchNotes';
import type { PatchTag } from '../../types';

export const TAG_UI: Record<PatchTag, { label: string; icon: LucideIcon; text: string; tint: string; ring: string; from: string }> = {
  buff: { label: 'BUFF', icon: TrendingUp, text: 'text-status-success-text', tint: 'bg-status-success/15', ring: 'border-status-success/40', from: 'from-status-success-text' },
  nerf: { label: 'NERF', icon: TrendingDown, text: 'text-status-danger-text', tint: 'bg-status-danger/15', ring: 'border-status-danger/40', from: 'from-status-danger-text' },
  new: { label: 'NEW', icon: Sparkles, text: 'text-status-success-text', tint: 'bg-status-success/15', ring: 'border-status-success/40', from: 'from-status-success-text' },
  adjusted: { label: 'ADJUSTED', icon: ArrowLeftRight, text: 'text-brand-accent', tint: 'bg-brand-accent/15', ring: 'border-brand-accent/40', from: 'from-brand-accent' },
};

export const TAG_MEANING: Record<PatchTag, string> = {
  buff: 'Overall stronger after this patch.',
  nerf: 'Overall weaker after this patch.',
  new: 'New this patch.',
  adjusted: 'Mixed changes: stronger in some areas, weaker in others.',
};

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Icon for a change: the portrait Riot puts in the patch notes (Data Dragon), else our own Data
 * Dragon lookup by name (LoL champions / items, TFT units / items). Undefined = neutral tile.
 */
export function useEntryIcon(): (game: PatchGame, entry: Pick<PatchEntry, 'name' | 'icon' | 'kind'>) => string | undefined {
  const dd = useDDragon();
  const tftReady = useTftDragon().ready; // loads the TFT set data and re-renders when it lands
  return useMemo(() => {
    let champs: Map<string, string> | undefined;
    return (game, entry) => {
      if (entry.icon) return entry.icon;
      if (game === 'lol') {
        champs ??= new Map(dd.allChampions().map((c) => [norm(c.name), c.iconUrl]));
        return champs.get(norm(entry.name));
      }
      const tft = getTftState().data;
      if (!tft) return undefined;
      const want = norm(entry.name);
      const unit = Object.values(tft.units).find((u) => norm(u.name) === want);
      if (unit) return tftChampionIconUrl(tft.version, unit.icon);
      const item = Object.values(tft.items).find((i) => norm(i.name) === want);
      return item ? tftItemIconUrl(tft.version, item.icon) : undefined;
    };
  }, [dd, tftReady]);
}

/** LoL / TFT mini badge. */
export const GameBadge = ({ game, className }: { game: PatchGame; className?: string }) => (
  <span
    className={cx(
      'rounded-[4px] border px-[3px] font-display text-[10px] font-bold leading-[11px] tracking-[0.04em]',
      game === 'lol' ? 'border-brand-active/60 bg-obsidian text-brand-soft' : 'border-[#FB7185]/60 bg-obsidian text-[#FDBA74]',
      className,
    )}
  >
    {game === 'lol' ? 'LoL' : 'TFT'}
  </span>
);

/**
 * Sharp portrait inside a 1px gradient frame (tag colour -> brand blue) with the game badge in the
 * corner. `size` is the outer size, so it drops into the existing 32px slot unchanged.
 */
export function FramedIcon({ src, tag, game, size = 32, badge = true }: { src?: string; tag: PatchTag; game: PatchGame; size?: number; badge?: boolean }) {
  const [failed, setFailed] = useState(false);
  const t = TAG_UI[tag];
  const Icon = t.icon;
  return (
    <span aria-hidden className={cx('relative block shrink-0 rounded-lg bg-gradient-to-br to-brand-primary/70 p-px', t.from)} style={{ width: size, height: size }}>
      <span className="flex h-full w-full items-center justify-center overflow-hidden rounded-[7px] bg-obsidian">
        {src && !failed ? (
          <img
            src={src}
            alt=""
            width={size * 2}
            height={size * 2}
            loading="lazy"
            decoding="async"
            draggable={false}
            onError={() => setFailed(true)}
            className="h-full w-full scale-[1.08] object-cover"
          />
        ) : (
          <Icon size={Math.round(size / 2)} strokeWidth={2.2} className={t.text} />
        )}
      </span>
      {badge && <GameBadge game={game} className="absolute -bottom-1 -right-1.5" />}
    </span>
  );
}

export function TagPill({ tag }: { tag: PatchTag }) {
  const t = TAG_UI[tag];
  const Icon = t.icon;
  return (
    <span className={cx('pill h-6 border', t.tint, t.text, t.ring)} title={TAG_MEANING[tag]}>
      <Icon size={12} strokeWidth={2.4} />
      {t.label}
    </span>
  );
}

/** Open dialogs, top last: Esc closes only the top one. */
const modalStack: object[] = [];

/** Centered dialog over the app (dark glass backdrop). Esc / backdrop click closes it. */
export function Modal({ title, onClose, children, width = 760, labelledBy }: { title?: ReactNode; onClose: () => void; children: ReactNode; width?: number; labelledBy?: string }) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const me = {};
    modalStack.push(me);
    panel.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && modalStack[modalStack.length - 1] === me) {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      modalStack.splice(modalStack.indexOf(me), 1);
      prev?.focus?.();
    };
  }, [onClose]);

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-obsidian/75 p-6 backdrop-blur-[6px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className="panel flex max-h-[min(86vh,820px)] w-full flex-col overflow-hidden shadow-[0_24px_80px_rgba(0,0,0,0.6)] outline-none"
        style={{ maxWidth: width }}
      >
        <div className="flex shrink-0 items-center gap-3 border-b border-line px-5 py-3.5">
          <div className="min-w-0 flex-1">{title}</div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-line text-ink-muted transition hover:bg-brand-primary/15 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent"
          >
            <X size={16} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
