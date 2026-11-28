import { useMemo, useState } from 'react';
import { ArrowLeftRight, Sparkles, TrendingDown, TrendingUp, type LucideIcon } from 'lucide-react';
import type { PatchChange, PatchTag } from '../types';
import { highlightEntries, shortDescription, usePatchNotes, type PatchEntry, type PatchGame } from '../services/patchNotes';
import PatchChangeModal from './patch/PatchChangeModal';
import PatchOverviewModal from './patch/PatchOverviewModal';
import { FramedIcon, useEntryIcon } from './patch/PatchUi';

const TAGS: Record<PatchTag, { label: string; icon: LucideIcon; text: string; tint: string }> = {
  buff: { label: 'BUFF', icon: TrendingUp, text: 'text-status-success-text', tint: 'bg-status-success/15' },
  nerf: { label: 'NERF', icon: TrendingDown, text: 'text-status-danger-text', tint: 'bg-status-danger/15' },
  new: { label: 'NEW', icon: Sparkles, text: 'text-status-success-text', tint: 'bg-status-success/15' },
  adjusted: { label: 'ADJUSTED', icon: ArrowLeftRight, text: 'text-brand-accent', tint: 'bg-brand-accent/15' },
};

interface PatchHighlightsProps {
  /** Shown only until the real patch notes have loaded (or when they can't be loaded). */
  changes: PatchChange[];
  /** Optional override; by default View All opens the patch overview. */
  onViewAll?: () => void;
}

type Open = { game: PatchGame; patch: string; entry: PatchEntry };

/**
 * Home card: three real changes of the newest LoL patch (plus one TFT change when there is room),
 * with Data Dragon icons. A row opens the change detail; View All opens the whole patch.
 */
export default function PatchHighlights({ changes, onViewAll }: PatchHighlightsProps) {
  const lol = usePatchNotes('lol');
  const tft = usePatchNotes('tft');
  const iconOf = useEntryIcon();
  const [open, setOpen] = useState<Open | null>(null);
  const [overview, setOverview] = useState(false);

  const live = useMemo(() => {
    const rows: Open[] = [];
    if (lol.notes) for (const entry of highlightEntries(lol.notes, tft.notes ? 2 : 3)) rows.push({ game: 'lol', patch: lol.notes.patch, entry });
    if (tft.notes) for (const entry of highlightEntries(tft.notes, 3 - rows.length)) rows.push({ game: 'tft', patch: tft.notes.patch, entry });
    return rows.slice(0, 3);
  }, [lol.notes, tft.notes]);

  const viewAll = onViewAll ?? (() => setOverview(true));

  return (
    <section aria-labelledby="meta-title" className="panel flex min-w-0 flex-col gap-3 px-[18px] py-4">
      <div className="flex h-7 items-center justify-between">
        <h2 id="meta-title" className="font-display text-base font-semibold">
          Live Meta &amp; Patch Highlights
        </h2>
        <button
          type="button"
          onClick={viewAll}
          className="text-[12.5px] font-semibold text-brand-accent transition-colors hover:text-sky-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-accent"
        >
          View All
        </button>
      </div>
      <ul className="flex flex-col gap-2">
        {live.length
          ? live.map((r) => {
              const tag = TAGS[r.entry.tag];
              return (
                <li key={`${r.game}:${r.entry.id}`} className="row-surface flex h-[58px] items-center gap-3 px-3">
                  <button
                    type="button"
                    onClick={() => setOpen(r)}
                    title={`${r.entry.name}: see every number that changed`}
                    className="flex h-full min-w-0 flex-1 items-center gap-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent"
                  >
                    <FramedIcon src={iconOf(r.game, r.entry)} tag={r.entry.tag} game={r.game} />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-[13px] font-semibold">{r.entry.name}</span>
                        <span className={`text-micro font-bold tracking-[0.05em] ${tag.text}`}>{tag.label}</span>
                      </span>
                      <span className="truncate text-xs text-ink-muted">{shortDescription(r.entry)}</span>
                    </span>
                  </button>
                </li>
              );
            })
          : changes.length === 0
            ? [
                <li key="empty" className="row-surface flex h-[58px] items-center px-3 text-[12.5px] text-ink-muted">
                  {lol.status === 'error' && tft.status === 'error' ? "Patch notes couldn't be loaded right now." : 'Loading the latest patch notes…'}
                </li>,
              ]
            : changes.map((c) => {
              const tag = TAGS[c.tag];
              const Icon = tag.icon;
              return (
                <li key={c.id} className="row-surface flex h-[58px] items-center gap-3 px-3">
                  <span aria-hidden className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${tag.tint} ${tag.text}`}>
                    <Icon size={16} strokeWidth={2.2} />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex items-center gap-2">
                      <span className="text-[13px] font-semibold">{c.title}</span>
                      <span className={`text-micro font-bold tracking-[0.05em] ${tag.text}`}>{tag.label}</span>
                    </span>
                    <span className="truncate text-xs text-ink-muted">{c.description}</span>
                  </span>
                </li>
              );
            })}
      </ul>

      {overview && (
        <PatchOverviewModal
          lol={lol.notes}
          tft={tft.notes}
          onClose={() => setOverview(false)}
          onOpen={(game, entry) => {
            const patch = (game === 'tft' ? tft.notes : lol.notes)?.patch;
            if (patch) setOpen({ game, patch, entry });
          }}
        />
      )}
      {open && (
        <PatchChangeModal
          game={open.game}
          patch={open.patch}
          entry={open.entry}
          onClose={() => setOpen(null)}
          onViewAll={overview ? undefined : () => setOverview(true)}
        />
      )}
    </section>
  );
}
