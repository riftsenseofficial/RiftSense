import { useEffect, useMemo, useState } from 'react';
import { Bot, Info, ListTree } from 'lucide-react';
import { cx } from '../../lib/cx';
import { META_ROLE_LABEL, fetchPatchTip, pct, useTierList, type MetaRole, type PatchTip, type TierEntry } from '../../services/metaApi';
import type { DetailGroup, PatchEntry, PatchGame, StatLine } from '../../services/patchNotes';
import { FramedIcon, GameBadge, Modal, TAG_MEANING, TagPill, useEntryIcon } from './PatchUi';

const VERDICT_TEXT = { buff: 'text-status-success-text', nerf: 'text-status-danger-text', neutral: 'text-ink' } as const;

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

/** One "attribute: old ⇒ new" line with the plain-language explanation under it. */
export function Line({ line }: { line: StatLine }) {
  const hasDiff = line.before !== undefined && line.after !== undefined;
  return (
    <li className="rounded-lg border border-line-subtle bg-obsidian-raised px-3 py-2.5">
      {hasDiff ? (
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-[13px]">
          {line.label && <LineLabel label={line.label} />}
          {line.attr && <span className="font-semibold text-ink">{line.attr}</span>}
          <span className="num text-ink-muted line-through decoration-ink-muted/50">{line.before}</span>
          <span aria-label="becomes" className="text-ink-muted">
            →
          </span>
          <span className={cx('num font-semibold', VERDICT_TEXT[line.verdict])}>{line.after}</span>
        </div>
      ) : (
        <div className="text-[13px] text-ink-body">
          {line.label && <LineLabel label={line.label} />}
          {line.text}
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

function Group({ group }: { group: DetailGroup }) {
  return (
    <div className="flex flex-col gap-2">
      {group.title && (
        <h4 className="flex items-center gap-2 text-[13px] font-semibold text-brand-soft">
          {group.icon && <img src={group.icon} alt="" width={26} height={26} draggable={false} className="h-[26px] w-[26px] rounded-md border border-line" />}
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

const TIP_SOURCE: Record<PatchTip['source'], string> = {
  gemini: 'Coach tip (Gemini)',
  rules: 'Tip from the numbers (Coach unavailable)',
  local: 'Tip from the numbers (RiftSense server offline)',
};

function AiTip({ game, patch, entry }: { game: PatchGame; patch: string; entry: PatchEntry }) {
  const [tip, setTip] = useState<PatchTip | null>(null);
  useEffect(() => {
    let live = true;
    setTip(null);
    void fetchPatchTip(game, patch, entry).then((t) => live && setTip(t));
    return () => {
      live = false;
    };
  }, [game, patch, entry]);
  return (
    <div className="rounded-lg border border-brand-active/40 bg-gradient-to-br from-brand-primary/20 to-transparent px-3.5 py-3">
      <p className="mb-1 flex items-center gap-1.5 text-eyebrow font-semibold uppercase text-brand-accent">
        <Bot size={13} /> {tip ? TIP_SOURCE[tip.source] : 'Coach tip'}
      </p>
      {tip ? (
        <>
          <p className="text-[13.5px] font-semibold text-ink">{tip.title}</p>
          <p className="text-[13px] leading-relaxed text-ink-body">{tip.text}</p>
        </>
      ) : (
        <div className="flex flex-col gap-1.5 py-0.5" aria-label="Loading tip">
          <span className="h-3 w-1/3 animate-pulse rounded bg-white/10" />
          <span className="h-3 w-5/6 animate-pulse rounded bg-white/10" />
        </div>
      )}
    </div>
  );
}

/** Real high-elo numbers for this champion (backend tier list), per role it is played in. */
function MetaNow({ name }: { name: string }) {
  const tl = useTierList();
  const rows = useMemo(() => {
    const data = tl.data;
    if (!data) return [];
    const want = name.toLowerCase().replace(/[^a-z0-9]/g, '');
    const out: { role: MetaRole; e: TierEntry }[] = [];
    for (const role of Object.keys(data.roles) as MetaRole[])
      for (const e of data.roles[role] ?? []) if (e.champion.toLowerCase().replace(/[^a-z0-9]/g, '') === want) out.push({ role, e });
    return out.sort((a, b) => b.e.games - a.e.games);
  }, [tl.data, name]);
  if (!tl.data || !rows.length) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-eyebrow font-semibold uppercase text-ink-muted">
        Right now in Challenger / Grandmaster · patch {tl.data.display_patch}
      </p>
      <div className="flex flex-wrap gap-2">
        {rows.map(({ role, e }) => (
          <span key={role} className="flex items-center gap-2 rounded-lg border border-line bg-obsidian-raised px-2.5 py-1.5 text-[12px]">
            <span className="font-semibold text-ink">{META_ROLE_LABEL[role]}</span>
            <span className="font-display font-bold text-brand-soft">{e.tier}</span>
            <span className="num text-ink-body">{pct(e.win_rate)} WR</span>
            <span className="num text-ink-muted">{pct(e.pick_rate)} PR</span>
            <span className="num text-ink-muted">{e.games} games</span>
          </span>
        ))}
      </div>
      {!tl.data.sample_ok && <p className="text-[11px] text-ink-muted">Small sample so far ({tl.data.games} games): treat these numbers as early.</p>}
    </div>
  );
}

interface PatchChangeModalProps {
  game: PatchGame;
  patch: string;
  entry: PatchEntry;
  onClose: () => void;
  onViewAll?: () => void;
}

/** Detail of one change: every number old → new, Riot's reasoning, a short AI tip. */
export default function PatchChangeModal({ game, patch, entry, onClose, onViewAll }: PatchChangeModalProps) {
  const iconOf = useEntryIcon();
  const titleId = `patch-change-${entry.id}`;
  return (
    <Modal
      onClose={onClose}
      width={720}
      labelledBy={titleId}
      title={
        <div className="flex items-center gap-3">
          <FramedIcon src={iconOf(game, entry)} tag={entry.tag} game={game} size={48} badge={false} />
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id={titleId} className="font-display text-lg font-semibold">
                {entry.name}
              </h2>
              <TagPill tag={entry.tag} />
              <GameBadge game={game} className="px-1 text-[10px] leading-[14px]" />
            </div>
            <p className="text-[12px] text-ink-muted">
              Patch {patch} · {TAG_MEANING[entry.tag]}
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
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <AiTip game={game} patch={patch} entry={entry} />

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

        {game === 'lol' && entry.kind === 'champion' && <MetaNow name={entry.name} />}

        {onViewAll && (
          <button
            type="button"
            onClick={onViewAll}
            className="flex items-center justify-center gap-1.5 self-start rounded-lg border border-line px-3 py-1.5 text-[12.5px] font-semibold text-brand-accent transition hover:bg-brand-primary/15"
          >
            <ListTree size={14} /> All changes of this patch
          </button>
        )}
      </div>
    </Modal>
  );
}
