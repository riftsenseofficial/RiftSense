import { ArrowLeftRight, Sparkles, TrendingDown, TrendingUp, type LucideIcon } from 'lucide-react';
import type { PatchChange, PatchTag } from '../types';

const TAGS: Record<PatchTag, { label: string; icon: LucideIcon; text: string; tint: string }> = {
  buff: { label: 'BUFF', icon: TrendingUp, text: 'text-status-success-text', tint: 'bg-status-success/15' },
  nerf: { label: 'NERF', icon: TrendingDown, text: 'text-status-danger-text', tint: 'bg-status-danger/15' },
  new: { label: 'NEW', icon: Sparkles, text: 'text-status-success-text', tint: 'bg-status-success/15' },
  adjusted: { label: 'ADJUSTED', icon: ArrowLeftRight, text: 'text-brand-accent', tint: 'bg-brand-accent/15' },
};

interface PatchHighlightsProps {
  changes: PatchChange[];
  onViewAll?: () => void;
}

export default function PatchHighlights({ changes, onViewAll }: PatchHighlightsProps) {
  return (
    <section aria-labelledby="meta-title" className="panel flex min-w-0 flex-col gap-3 px-[18px] py-4">
      <div className="flex h-7 items-center justify-between">
        <h2 id="meta-title" className="font-display text-base font-semibold">
          Live Meta &amp; Patch Highlights
        </h2>
        <button
          type="button"
          onClick={onViewAll}
          className="text-[12.5px] font-semibold text-brand-accent transition-colors hover:text-sky-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-accent"
        >
          View All
        </button>
      </div>
      <ul className="flex flex-col gap-2">
        {changes.map((c) => {
          const tag = TAGS[c.tag];
          const Icon = tag.icon;
          return (
            <li key={c.id} className="row-surface flex h-[58px] items-center gap-3 px-3">
              <span
                aria-hidden
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${tag.tint} ${tag.text}`}
              >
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
    </section>
  );
}
