import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  ChevronLeft,
  ExternalLink,
  Info,
  RefreshCw,
  Search,
  Sparkles,
  TrendingDown,
  TrendingUp,
  type LucideIcon,
} from 'lucide-react';
import { cx } from '../lib/cx';
import {
  takePatchFocus,
  usePatchNotes,
  type DetailGroup,
  type PatchBlock,
  type PatchEntry,
  type PatchSection,
  type RichNode,
  type StatLine,
} from '../services/patchNotes';
import type { PatchTag } from '../types';

const TAG_UI: Record<PatchTag, { label: string; icon: LucideIcon; text: string; tint: string; ring: string }> = {
  buff: { label: 'BUFF', icon: TrendingUp, text: 'text-status-success-text', tint: 'bg-status-success/15', ring: 'border-status-success/40' },
  nerf: { label: 'NERF', icon: TrendingDown, text: 'text-status-danger-text', tint: 'bg-status-danger/15', ring: 'border-status-danger/40' },
  new: { label: 'NEW', icon: Sparkles, text: 'text-status-success-text', tint: 'bg-status-success/15', ring: 'border-status-success/40' },
  adjusted: { label: 'ADJUSTED', icon: ArrowLeftRight, text: 'text-brand-accent', tint: 'bg-brand-accent/15', ring: 'border-brand-accent/40' },
};

const TAG_MEANING: Record<PatchTag, string> = {
  buff: 'Overall stronger after this patch.',
  nerf: 'Overall weaker after this patch.',
  new: 'New this patch.',
  adjusted: 'Mixed changes: stronger in some areas, weaker in others.',
};

type Filter = 'all' | 'buff' | 'nerf' | 'adjusted' | 'champion' | 'item';
const FILTER_LABEL: Record<Filter, string> = {
  all: 'All',
  buff: 'Buffs',
  nerf: 'Nerfs',
  adjusted: 'Adjusted',
  champion: 'Champions',
  item: 'Items',
};

async function openExternal(url: string) {
  try {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(url);
  } catch {
    window.open(url, '_blank', 'noopener');
  }
}

function Img({ src, size, className, alt = '' }: { src?: string; size: number; className?: string; alt?: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed)
    return <span aria-hidden className={cx('shrink-0 rounded-lg border border-line bg-obsidian-raised', className)} style={{ width: size, height: size }} />;
  return (
    <img
      src={src}
      alt={alt}
      width={size}
      height={size}
      loading="lazy"
      draggable={false}
      onError={() => setFailed(true)}
      className={cx('shrink-0 rounded-lg border border-line bg-obsidian object-cover', className)}
      style={{ width: size, height: size }}
    />
  );
}

function TagPill({ tag }: { tag: PatchTag }) {
  const t = TAG_UI[tag];
  const Icon = t.icon;
  return (
    <span className={cx('pill h-6 border', t.tint, t.text, t.ring)} title={TAG_MEANING[tag]}>
      <Icon size={12} strokeWidth={2.4} />
      {t.label}
    </span>
  );
}

const VERDICT_TEXT = { buff: 'text-status-success-text', nerf: 'text-status-danger-text', neutral: 'text-ink' } as const;

function Line({ line }: { line: StatLine }) {
  const hasDiff = line.before !== undefined && line.after !== undefined;
  return (
    <li className="rounded-lg border border-line-subtle bg-obsidian-raised px-3 py-2.5">
      {hasDiff ? (
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-[13px]">
          {line.label && <LineLabel label={line.label} />}
          {line.attr && <span className="font-semibold text-ink">{line.attr}</span>}
          <span className="text-ink-muted line-through decoration-ink-muted/50">{line.before}</span>
          <span aria-label="becomes" className="text-ink-muted">
            ⇒
          </span>
          <span className={cx('font-semibold', VERDICT_TEXT[line.verdict])}>{line.after}</span>
        </div>
      ) : (
        <div className="text-[13px] text-ink-body">
          {line.label && <LineLabel label={line.label} />}
          {line.attr ? (
            <>
              <span className="font-semibold text-ink">{line.attr}</span>
              {line.text.slice(line.text.indexOf(':'))}
            </>
          ) : (
            line.text
          )}
        </div>
      )}
      {line.explain && (
        <p className="mt-1.5 flex items-start gap-1.5 text-[12px] leading-relaxed text-ink-muted">
          <Info size={12} className="mt-[3px] shrink-0 text-brand-accent/70" />
          <span>{line.explain}</span>
        </p>
      )}
    </li>
  );
}

const LineLabel = ({ label }: { label: 'new' | 'removed' }) => (
  <span
    className={cx(
      'mr-1.5 rounded px-1.5 py-px text-micro font-bold',
      label === 'new' ? 'bg-status-success/20 text-status-success-text' : 'bg-status-danger/20 text-status-danger-text',
    )}
  >
    {label === 'new' ? 'NEW' : 'REMOVED'}
  </span>
);

function Group({ group }: { group: DetailGroup }) {
  return (
    <div className="flex flex-col gap-2">
      {group.title && (
        <h4 className="flex items-center gap-2 text-[13px] font-semibold text-brand-soft">
          {group.icon && <Img src={group.icon} size={26} className="rounded-md" />}
          {group.title}
        </h4>
      )}
      {group.notes.map((n, i) => (
        <p key={i} className="text-[12.5px] leading-relaxed text-ink-body">
          {n}
        </p>
      ))}
      {group.lines.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {group.lines.map((l, i) => (
            <Line key={i} line={l} />
          ))}
        </ul>
      )}
    </div>
  );
}

function EntryCard({ entry, highlight }: { entry: PatchEntry; highlight: boolean }) {
  return (
    <article
      id={`patch-${entry.id}`}
      className={cx(
        'panel scroll-mt-4 flex flex-col gap-4 px-5 py-4 transition-shadow duration-700',
        highlight && 'border-brand-active shadow-[0_0_0_1px_rgba(16,185,129,0.6),0_0_24px_rgba(16,185,129,0.25)]',
      )}
    >
      <header className="flex items-center gap-3">
        <Img src={entry.icon} size={48} alt={entry.name} />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-display text-lg font-semibold">{entry.name}</h3>
            <TagPill tag={entry.tag} />
          </div>
          <p className="text-[12px] text-ink-muted">
            {TAG_MEANING[entry.tag]}
            {(entry.buffs > 0 || entry.nerfs > 0) && (
              <>
                {' '}
                <span className="text-status-success-text">{entry.buffs} up</span>
                {' · '}
                <span className="text-status-danger-text">{entry.nerfs} down</span>
              </>
            )}
          </p>
        </div>
      </header>

      {(entry.summary || entry.context) && (
        <div className="rounded-lg border-l-2 border-brand-accent/60 bg-brand-primary/10 px-3 py-2.5">
          <p className="mb-1 text-eyebrow font-semibold uppercase text-brand-accent">Why Riot changed it</p>
          {entry.summary && <p className="text-[13px] font-medium text-ink">{entry.summary}</p>}
          {entry.context && <p className="text-[13px] leading-relaxed text-ink-body">{entry.context}</p>}
        </div>
      )}

      {entry.groups.map((g, i) => (
        <Group key={i} group={g} />
      ))}
    </article>
  );
}

function RichCard({ id, nodes }: { id: string; nodes: RichNode[] }) {
  return (
    <div id={`patch-${id}`} className="panel flex flex-col gap-2.5 px-5 py-4">
      {nodes.map((n, i) => {
        switch (n.t) {
          case 'h':
            return (
              <h4 key={i} className="mt-1 flex items-center gap-2 text-[14px] font-semibold text-brand-soft">
                {n.icon && <Img src={n.icon} size={26} className="rounded-md" />}
                {n.label && <LineLabel label={n.label} />}
                {n.text}
              </h4>
            );
          case 'quote':
            return (
              <p key={i} className="rounded-lg border-l-2 border-brand-accent/60 bg-brand-primary/10 px-3 py-2 text-[13px] leading-relaxed text-ink-body">
                {n.text}
              </p>
            );
          case 'line':
            return (
              <ul key={i}>
                <Line line={n.line} />
              </ul>
            );
          case 'img':
            return (
              <figure key={i} className="flex flex-col gap-1.5">
                <img src={n.src} alt={n.caption ?? ''} loading="lazy" draggable={false} className="max-h-[320px] w-full rounded-lg border border-line object-cover" />
                {n.caption && <figcaption className="text-[12px] font-semibold text-ink-muted">{n.caption}</figcaption>}
              </figure>
            );
          default:
            return (
              <p key={i} className="text-[13px] leading-relaxed text-ink-body">
                {n.text}
              </p>
            );
        }
      })}
    </div>
  );
}

function matches(entry: PatchEntry, filter: Filter, q: string): boolean {
  if (filter === 'champion' || filter === 'item') {
    if (entry.kind !== filter) return false;
  } else if (filter !== 'all' && entry.tag !== filter) return false;
  if (!q) return true;
  const hay = `${entry.name} ${entry.context ?? ''} ${entry.groups.map((g) => `${g.title} ${g.lines.map((l) => l.text).join(' ')}`).join(' ')}`;
  return hay.toLowerCase().includes(q);
}

function richMatches(nodes: RichNode[], q: string) {
  if (!q) return true;
  return nodes.some((n) => ('text' in n ? n.text : n.t === 'line' ? n.line.text : (n.caption ?? '')).toLowerCase().includes(q));
}

function visibleBlocks(section: PatchSection, filter: Filter, q: string): PatchBlock[] {
  return section.blocks.filter((b) => (b.kind === 'entry' ? matches(b.entry, filter, q) : filter === 'all' && richMatches(b.nodes, q)));
}

interface PatchNotesPageProps {
  onBack: () => void;
}

/** Full patch notes: every change of the current patch, with Riot's reasoning and a plain-language explanation per line. */
export default function PatchNotesPage({ onBack }: PatchNotesPageProps) {
  const { status, notes, error, reload } = usePatchNotes();
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const [focus, setFocus] = useState<string | null>(() => takePatchFocus());
  const scroller = useRef<HTMLDivElement>(null);
  const q = query.trim().toLowerCase();

  // Opened from a Home row: scroll to that change and flash it.
  useEffect(() => {
    if (!focus || !notes) return;
    const el = document.getElementById(`patch-${focus}`);
    if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
    const t = window.setTimeout(() => setFocus(null), 2200);
    return () => window.clearTimeout(t);
  }, [focus, notes]);

  const counts = useMemo(() => {
    const e = notes?.entries ?? [];
    return {
      buff: e.filter((x) => x.tag === 'buff').length,
      nerf: e.filter((x) => x.tag === 'nerf').length,
      adjusted: e.filter((x) => x.tag === 'adjusted').length,
      new: e.filter((x) => x.tag === 'new').length,
      champion: e.filter((x) => x.kind === 'champion').length,
      item: e.filter((x) => x.kind === 'item').length,
    };
  }, [notes]);

  const sections = useMemo(
    () => (notes?.sections ?? []).map((s) => ({ s, blocks: visibleBlocks(s, filter, q) })).filter((x) => x.blocks.length),
    [notes, filter, q],
  );

  const jump = (id: string) => document.getElementById(`sec-${id}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  const published = notes?.published ? new Date(notes.published) : null;

  return (
    <div ref={scroller} className="h-full overflow-y-auto bg-hub-glow px-8 pb-6 pt-5">
      <div className="mx-auto flex w-full max-w-[1360px] flex-col gap-5">
        {/* Header (same pattern as the game pages) */}
        <div className="flex items-center gap-3">
          <button
            type="button"
            aria-label="Back to hub"
            onClick={onBack}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-line text-ink-muted transition hover:bg-brand-primary/15 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent"
          >
            <ChevronLeft size={18} />
          </button>
          <h1 className="font-display text-xl font-bold">{notes ? `Patch ${notes.patch} Notes` : 'Patch Notes'}</h1>
          {published && !Number.isNaN(published.getTime()) && (
            <span className="text-[12px] text-ink-muted">
              {published.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}
            </span>
          )}
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={reload}
              disabled={status === 'loading'}
              className="flex h-8 items-center gap-1.5 rounded-lg border border-line px-3 text-[12px] font-semibold text-ink-muted transition hover:bg-brand-primary/15 hover:text-ink disabled:opacity-50"
            >
              <RefreshCw size={13} className={status === 'loading' ? 'animate-spin' : undefined} />
              Refresh
            </button>
            {notes && (
              <button
                type="button"
                onClick={() => void openExternal(notes.url)}
                className="flex h-8 items-center gap-1.5 rounded-lg border border-line px-3 text-[12px] font-semibold text-brand-accent transition hover:bg-brand-primary/15"
              >
                <ExternalLink size={13} />
                Official notes
              </button>
            )}
          </div>
        </div>

        {!notes ? (
          <div className="panel flex flex-col items-center gap-3 px-6 py-14 text-center">
            {status === 'error' ? (
              <>
                <p className="font-display text-base font-semibold">Couldn't load the patch notes</p>
                <p className="max-w-md text-[13px] text-ink-muted">
                  {error?.startsWith('offline')
                    ? 'Patch notes are downloaded by the desktop app. Start RiftSense with "npm run tauri dev" (not the plain browser preview).'
                    : 'Check your internet connection and try again.'}
                </p>
                <button type="button" onClick={reload} className="rounded-lg bg-brand-primary px-4 py-1.5 text-[12.5px] font-semibold text-obsidian hover:bg-brand-primary-hover">
                  Try again
                </button>
              </>
            ) : (
              <>
                <RefreshCw size={20} className="animate-spin text-brand-accent" />
                <p className="text-[13px] text-ink-muted">Loading the latest patch notes…</p>
              </>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-[260px_minmax(0,1fr)] items-start gap-5">
            {/* Sidebar: overview + contents */}
            <aside className="sticky top-0 flex flex-col gap-4">
              <div className="panel flex flex-col gap-3 px-4 py-4">
                <p className="text-eyebrow font-semibold uppercase text-ink-muted">At a glance</p>
                <div className="grid grid-cols-2 gap-2">
                  {(['buff', 'nerf', 'adjusted', 'new'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setFilter(t === 'new' ? 'all' : t)}
                      className={cx('flex flex-col items-start rounded-lg border px-2.5 py-2 text-left', TAG_UI[t].tint, TAG_UI[t].ring)}
                    >
                      <span className={cx('num text-lg font-bold', TAG_UI[t].text)}>{counts[t]}</span>
                      <span className="text-[11px] font-semibold text-ink-muted">{t === 'new' ? 'New' : FILTER_LABEL[t]}</span>
                    </button>
                  ))}
                </div>
                <p className="text-[11.5px] leading-relaxed text-ink-muted">
                  {counts.champion} champions and {counts.item} items changed. Each line shows the old value, the new value and what it means in practice.
                </p>
              </div>

              <nav aria-label="Sections" className="panel flex flex-col gap-0.5 px-2 py-3">
                <p className="px-2 pb-1 text-eyebrow font-semibold uppercase text-ink-muted">Contents</p>
                {notes.sections.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => jump(s.id)}
                    className="flex items-center justify-between rounded-md px-2 py-1.5 text-left text-[12.5px] text-ink-body transition hover:bg-brand-primary/15 hover:text-ink"
                  >
                    <span className="truncate">{s.title}</span>
                    <span className="num text-[11px] text-ink-muted">{s.blocks.length}</span>
                  </button>
                ))}
              </nav>
            </aside>

            <div className="flex min-w-0 flex-col gap-4">
              {/* Intro */}
              {(notes.intro || notes.banner) && (
                <div className="panel overflow-hidden">
                  {notes.banner && (
                    <img src={notes.banner} alt="" draggable={false} className="h-[180px] w-full object-cover opacity-80" loading="lazy" />
                  )}
                  <div className="flex flex-col gap-2 px-5 py-4">
                    <p className="text-eyebrow font-semibold uppercase text-brand-accent">{notes.title}</p>
                    {notes.intro && <p className="text-[13px] leading-relaxed text-ink-body">{notes.intro}</p>}
                    {notes.designers.length > 0 && <p className="text-[11.5px] text-ink-muted">{notes.designers.join(' · ')}</p>}
                  </div>
                </div>
              )}

              {/* Filters */}
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex rounded-lg border border-line bg-obsidian-bar p-0.5" role="group" aria-label="Filter changes">
                  {(Object.keys(FILTER_LABEL) as Filter[]).map((f) => (
                    <button
                      key={f}
                      type="button"
                      aria-pressed={filter === f}
                      onClick={() => setFilter(f)}
                      className={cx(
                        'rounded-md px-3 py-1 text-[12px] font-semibold transition',
                        filter === f ? 'bg-brand-primary text-obsidian' : 'text-ink-muted hover:text-ink',
                      )}
                    >
                      {FILTER_LABEL[f]}
                    </button>
                  ))}
                </div>
                <label className="flex h-8 min-w-[220px] flex-1 items-center gap-2 rounded-lg border border-line bg-obsidian-bar px-3 text-ink-muted focus-within:border-line-strong">
                  <Search size={14} />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search a champion, item or stat…"
                    className="w-full bg-transparent text-[12.5px] text-ink outline-none placeholder:text-ink-muted"
                  />
                </label>
              </div>

              {sections.length === 0 && (
                <div className="panel px-5 py-10 text-center text-[13px] text-ink-muted">No changes match this filter.</div>
              )}

              {sections.map(({ s, blocks }) => (
                <section key={s.id} id={`sec-${s.id}`} className="flex scroll-mt-4 flex-col gap-3">
                  <h2 className="font-display text-base font-semibold">{s.title}</h2>
                  {blocks.map((b) =>
                    b.kind === 'entry' ? (
                      <EntryCard key={b.entry.id} entry={b.entry} highlight={focus === b.entry.id} />
                    ) : (
                      <RichCard key={b.id} id={b.id} nodes={b.nodes} />
                    ),
                  )}
                </section>
              ))}

              <p className="pb-2 text-center text-[11px] text-ink-muted">
                Source: official League of Legends patch notes. Explanations are generated by RiftSense from the listed values.
                {error && ' (Showing the last downloaded copy: the refresh failed.)'}
              </p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
