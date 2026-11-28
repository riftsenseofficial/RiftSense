import { useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useDDragon } from '../../hooks/useDDragon';
import { rolesOf } from '../../engine/championGuide';
import type { Role } from '../../engine/types';
import { cx } from '../../lib/cx';
import { META_ROLES, META_ROLE_LABEL, pct, useTierList, type MetaRole, type TierEntry } from '../../services/metaApi';
import { shortDescription, type PatchEntry, type PatchGame, type PatchNotes } from '../../services/patchNotes';
import { FramedIcon, Modal, TAG_UI, useEntryIcon } from './PatchUi';

type Tab = MetaRole | 'items' | 'tft';
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

function ChangeRow({ game, entry, onOpen }: { game: PatchGame; entry: PatchEntry; onOpen: () => void }) {
  const iconOf = useEntryIcon();
  const t = TAG_UI[entry.tag];
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="row-surface flex h-[58px] w-full items-center gap-3 px-3 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent"
      >
        <FramedIcon src={iconOf(game, entry)} tag={entry.tag} game={game} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-center gap-2">
            <span className="text-[13px] font-semibold">{entry.name}</span>
            <span className={cx('text-micro font-bold tracking-[0.05em]', t.text)}>{t.label}</span>
          </span>
          <span className="truncate text-xs text-ink-muted">{shortDescription(entry)}</span>
        </span>
      </button>
    </li>
  );
}

const TIER_STYLE: Record<TierEntry['tier'], string> = {
  'S+': 'border-[#F59E0B]/60 bg-[#F59E0B]/20 text-[#FBBF24]',
  S: 'border-status-success/50 bg-status-success/15 text-status-success-text',
  A: 'border-brand-active/50 bg-brand-primary/20 text-brand-soft',
  B: 'border-line bg-white/5 text-ink-muted',
  C: 'border-line bg-white/5 text-ink-muted',
  D: 'border-line bg-white/5 text-ink-muted',
};

function STierColumn({ role, changed }: { role: MetaRole; changed: Map<string, PatchEntry> }) {
  const tl = useTierList();
  const dd = useDDragon();
  const data = tl.data;
  const picks = (data?.roles[role] ?? []).filter((e) => e.tier === 'S+' || e.tier === 'S').slice(0, 10);
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">S-Tier picks · {META_ROLE_LABEL[role]}</h3>
        {data && <span className="text-[11px] text-ink-muted">patch {data.display_patch}</span>}
      </div>
      {tl.status === 'loading' && <p className="text-[12px] text-ink-muted">Loading the tier list…</p>}
      {tl.status === 'offline' && (
        <p className="rounded-lg border border-line bg-obsidian-raised px-3 py-2.5 text-[12px] leading-relaxed text-ink-muted">
          The RiftSense server isn't reachable, so there are no live tier numbers right now. Start the backend (docker compose up) and press refresh.
        </p>
      )}
      {data && picks.length === 0 && (
        <p className="rounded-lg border border-line bg-obsidian-raised px-3 py-2.5 text-[12px] leading-relaxed text-ink-muted">
          Not enough high-elo games for this role yet ({data.games} games sampled, a champion needs {data.min_games}). The list fills in as games are collected.
        </p>
      )}
      <ol className="flex flex-col gap-1.5">
        {picks.map((e) => {
          const champ = dd.championBySlug(e.champion);
          const change = changed.get(norm(champ?.name ?? e.champion));
          return (
            <li key={e.champion} className="row-surface flex h-[46px] items-center gap-2.5 px-2.5">
              {champ ? (
                <img src={champ.iconUrl} alt="" width={30} height={30} draggable={false} className="h-[30px] w-[30px] rounded-md border border-line" />
              ) : (
                <span className="h-[30px] w-[30px] rounded-md border border-line bg-obsidian-raised" />
              )}
              <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">
                {champ?.name ?? e.champion}
                {change && <span className={cx('ml-1.5 text-micro font-bold', TAG_UI[change.tag].text)}>{TAG_UI[change.tag].label}</span>}
              </span>
              <span className="num w-[52px] text-right text-[12px] text-ink-body" title="Win rate">{pct(e.win_rate)}</span>
              <span className="num w-[44px] text-right text-[11px] text-ink-muted" title="Pick rate">{pct(e.pick_rate)}</span>
              <span className={cx('inline-flex h-6 min-w-8 items-center justify-center rounded-md border px-1 font-display text-[12px] font-extrabold', TIER_STYLE[e.tier])}>{e.tier}</span>
            </li>
          );
        })}
      </ol>
      {data && picks.length > 0 && (
        <p className="text-[11px] leading-relaxed text-ink-muted">
          {data.games.toLocaleString()} ranked solo games of Challenger / Grandmaster players ({data.platforms.join(', ').toUpperCase()}). Win rate · pick rate · tier.
          {!data.sample_ok && ' Small sample so far: treat as early.'}
        </p>
      )}
    </section>
  );
}

interface PatchOverviewModalProps {
  lol: PatchNotes | null;
  tft: PatchNotes | null;
  onClose: () => void;
  onOpen: (game: PatchGame, entry: PatchEntry) => void;
}

/** View All: every change of the current patch by role, items and TFT, plus S-Tier picks per role. */
export default function PatchOverviewModal({ lol, tft, onClose, onOpen }: PatchOverviewModalProps) {
  const dd = useDDragon();
  const tl = useTierList();
  const [tab, setTab] = useState<Tab>('MIDDLE');

  const lolChampions = useMemo(() => (lol?.entries ?? []).filter((e) => e.kind === 'champion'), [lol]);
  const items = useMemo(() => (lol?.entries ?? []).filter((e) => e.kind === 'item'), [lol]);
  const tftEntries = useMemo(() => tft?.entries ?? [], [tft]);
  const changedByName = useMemo(() => new Map(lolChampions.map((e) => [norm(e.name), e])), [lolChampions]);

  // Roles: where the champion is really played in high elo (backend), else the app's champion profiles.
  const byRole = useMemo(() => {
    const out: Record<MetaRole, PatchEntry[]> = { TOP: [], JUNGLE: [], MIDDLE: [], BOTTOM: [], UTILITY: [] };
    const champs = new Map(dd.allChampions().map((c) => [norm(c.name), c]));
    for (const e of lolChampions) {
      const c = champs.get(norm(e.name));
      const live = c ? tl.data?.champion_roles[c.id] : undefined;
      const roles: Role[] = live?.length ? live : c ? rolesOf(c.id, c.tags) : [];
      for (const r of roles) if (r in out) out[r as MetaRole].push(e);
    }
    return out;
  }, [lolChampions, dd, tl.data]);

  const tabs: { id: Tab; label: string; count: number }[] = [
    ...META_ROLES.map((r) => ({ id: r as Tab, label: META_ROLE_LABEL[r], count: byRole[r].length })),
    { id: 'items', label: 'Items', count: items.length },
    { id: 'tft', label: 'TFT', count: tftEntries.length },
  ];

  const list = tab === 'items' ? items : tab === 'tft' ? tftEntries : byRole[tab];
  const game: PatchGame = tab === 'tft' ? 'tft' : 'lol';
  const patchLabel = [lol && `LoL ${lol.patch}`, tft && `TFT ${tft.patch}`].filter(Boolean).join(' · ');

  return (
    <Modal
      onClose={onClose}
      width={980}
      labelledBy="patch-overview-title"
      title={
        <div className="flex flex-wrap items-center gap-3">
          <h2 id="patch-overview-title" className="font-display text-lg font-semibold">
            Patch overview
          </h2>
          {patchLabel && <span className="text-[12px] text-ink-muted">{patchLabel}</span>}
          <button
            type="button"
            onClick={tl.reload}
            className="ml-auto flex h-7 items-center gap-1.5 rounded-lg border border-line px-2.5 text-[11.5px] font-semibold text-ink-muted transition hover:bg-brand-primary/15 hover:text-ink"
          >
            <RefreshCw size={12} className={tl.status === 'loading' ? 'animate-spin' : undefined} /> Refresh meta
          </button>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap rounded-lg border border-line bg-obsidian-bar p-0.5 self-start" role="tablist">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={cx('rounded-md px-3 py-1 text-[12px] font-semibold transition', tab === t.id ? 'bg-brand-primary text-white' : 'text-ink-muted hover:text-ink')}
            >
              {t.label} <span className="num opacity-70">{t.count}</span>
            </button>
          ))}
        </div>

        <div className={cx('grid gap-5', tab === 'items' || tab === 'tft' ? 'grid-cols-1' : 'grid-cols-[minmax(0,1fr)_minmax(0,1fr)]')}>
          <section className="flex min-w-0 flex-col gap-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
              {tab === 'items' ? 'Item changes' : tab === 'tft' ? 'TFT changes' : `Patch changes · ${META_ROLE_LABEL[tab]}`}
            </h3>
            {list.length ? (
              <ul className="flex flex-col gap-2">
                {list.map((e) => (
                  <ChangeRow key={e.id} game={game} entry={e} onOpen={() => onOpen(game, e)} />
                ))}
              </ul>
            ) : (
              <p className="rounded-lg border border-line bg-obsidian-raised px-3 py-2.5 text-[12px] text-ink-muted">
                {(tab === 'tft' ? tft : lol) ? 'No changes here this patch.' : 'Patch notes are still loading (or the desktop app is offline).'}
              </p>
            )}
          </section>
          {tab !== 'items' && tab !== 'tft' && <STierColumn role={tab} changed={changedByName} />}
        </div>
      </div>
    </Modal>
  );
}
