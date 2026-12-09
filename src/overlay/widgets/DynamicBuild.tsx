import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { Coins, Hammer } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { dynamicBuild, type DynamicPick } from '../../engine/dynamicBuild';
import { useDDragon } from '../../hooks/useDDragon';
import { cx } from '../../lib/cx';
import { findLiveChampion } from '../../lib/liveChampion';
import { isTauri } from '../../lib/tauri';
import type { ItemSetInput } from '../../types/build';
import type { LiveGame } from '../../types/live';
import { loadCurrentBuild } from '../buildStore';
import { useOverlaySettings } from '../settings';

/** Pop-up when you can afford the top pick: this long, at most once per item per POPUP_GAP_MS. */
const POPUP_MS = 6000;
const POPUP_GAP_MS = 120_000;
/** Item set in the client: rewritten at most this often, and only when the picks changed. */
const ITEM_SET_GAP_MS = 45_000;

const STYLE_LABEL = { burst: 'Burst', sustained: 'Sustained fight', poke: 'Poke', tank: 'Tank / engage', neutral: '' } as const;

/** Alt+B (action "build:toggle"): open / close the panel. */
function useToggle(): [boolean, (v: boolean) => void] {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!isTauri()) return;
    let un: (() => void) | null = null;
    let alive = true;
    void listen<{ id: string }>('overlay:module-hotkey', (e) => {
      if (e.payload.id === 'build:toggle') setOpen((o) => !o);
    }).then((u) => {
      if (alive) un = u;
      else u();
    });
    return () => {
      alive = false;
      un?.();
    };
  }, []);
  return [open, setOpen];
}

function Pick({ p, gold, top, runeNote }: { p: DynamicPick; gold: number; top: boolean; runeNote: string | null }) {
  const dd = useDDragon();
  const icon = (id: number) => dd.item(id)?.iconUrl;
  const ready = gold >= p.cost;
  return (
    <div className={cx('flex flex-col gap-1 rounded-lg border px-2 py-1.5', top ? 'border-brand-accent bg-brand-primary/10' : 'border-line bg-obsidian/60')}>
      <div className="flex items-center gap-2">
        {icon(p.itemId) ? <img src={icon(p.itemId)} alt={p.name} className="h-8 w-8 shrink-0 rounded border border-line-strong" /> : <span className="h-8 w-8 shrink-0 rounded bg-obsidian-raised" />}
        <div className="min-w-0 flex-1">
          <p className="truncate text-[12.5px] font-bold text-ink">
            {p.name}
            <span className="num ml-1.5 text-[10.5px] font-semibold text-brand-soft" title="Fit for this game right now (enemy gold / KDA shares + meta win-rate delta)">{p.fit}%</span>
          </p>
          <p className={cx('num flex items-center gap-1 text-[10.5px]', ready ? 'text-status-success-text' : 'text-ink-muted')}>
            <Coins size={10} /> {ready ? 'Ready to buy' : `${Math.max(0, Math.ceil(p.cost - gold))}g missing`}
          </p>
        </div>
        {p.alts.length > 0 && (
          <div className="flex shrink-0 items-center gap-1" title={`Alternatives: ${p.alts.map((a) => a.name).join(', ')}`}>
            <span className="text-[9.5px] text-ink-muted">or</span>
            {p.alts.map((a) => (icon(a.itemId) ? <img key={a.itemId} src={icon(a.itemId)} alt={a.name} className="h-6 w-6 rounded border border-line opacity-80" /> : null))}
          </div>
        )}
      </div>
      <p className="text-[11px] leading-snug text-ink-body">{p.reason}</p>
      {p.math && <p className="num text-[10.5px] leading-snug text-ink-muted">{p.math}</p>}
      {runeNote && <p className="text-[10.5px] leading-snug text-brand-soft">{runeNote}</p>}
      {p.alts.length > 0 && <p className="truncate text-[10px] text-ink-muted">{`Alternatives: ${p.alts.map((a) => a.name).join(' · ')}`}</p>}
    </div>
  );
}

/**
 * Live Dynamic Build overlay (module "dynamic-build"). Re-computed from every Live Client sample
 * (1 s, same feed as every other module). Shown with Alt+B, or for 6 s when you have the gold for
 * the top pick. While on, the "RiftSense" item set in the client is kept up to date (LCU
 * /lol-item-sets), so the same items are in your item sets too.
 */
export default function DynamicBuildWidget({ game, preview }: { game: LiveGame; preview: boolean }) {
  const dd = useDDragon();
  const settings = useOverlaySettings();
  const [open] = useToggle();
  const build = useMemo(() => loadCurrentBuild(), [game.active?.championName]); // eslint-disable-line react-hooks/exhaustive-deps
  const result = useMemo(() => (dd.ready ? dynamicBuild(game, dd, build) : null), [game, dd, build]);
  const gold = game.active?.currentGold ?? 0;
  const top = result?.picks[0];

  // Pop-up when the top pick becomes affordable.
  const [popUntil, setPopUntil] = useState(0);
  const lastPop = useRef<Record<number, number>>({});
  useEffect(() => {
    if (!top || preview || gold < top.cost) return;
    const now = Date.now();
    if (now - (lastPop.current[top.itemId] ?? 0) < POPUP_GAP_MS) return;
    lastPop.current[top.itemId] = now;
    setPopUntil(now + POPUP_MS);
  }, [top?.itemId, gold >= (top?.cost ?? Infinity), preview]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!popUntil) return;
    const id = window.setTimeout(() => setPopUntil(0), Math.max(0, popUntil - Date.now()));
    return () => window.clearTimeout(id);
  }, [popUntil]);

  // Item set in the League client, rewritten when the picks change (throttled).
  const lastSync = useRef<{ key: string; at: number }>({ key: '', at: 0 });
  const key = result?.picks.map((p) => p.itemId).join(',') ?? '';
  useEffect(() => {
    if (preview || !isTauri() || !settings.autoItemSet || !result?.picks.length || !key) return;
    if (key === lastSync.current.key) return;
    const wait = Math.max(0, lastSync.current.at + ITEM_SET_GAP_MS - Date.now());
    const id = window.setTimeout(() => {
      const champ = game.active ? findLiveChampion(dd.allChampions(), game.active) : undefined;
      const picks = result.picks;
      const input: ItemSetInput = {
        title: `RiftSense Live · ${champ?.name ?? 'Build'}`,
        championId: champ?.key ?? null,
        blocks: [
          { name: 'Buy next (this game)', itemIds: picks.map((p) => p.itemId) },
          { name: 'Alternatives', itemIds: [...new Set(picks.flatMap((p) => p.alts.map((a) => a.itemId)))] },
          ...(build?.items.core.length ? [{ name: 'Core', itemIds: build.items.core }] : []),
          ...(build?.items.starter.length ? [{ name: 'Starter', itemIds: build.items.starter }] : []),
        ],
      };
      lastSync.current = { key, at: Date.now() };
      void invoke('import_item_set', { input }).catch((e) => console.warn('[dynamic build] item set:', e));
    }, wait);
    return () => window.clearTimeout(id);
  }, [key, settings.autoItemSet, preview]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!result || !result.picks.length) return null;
  const popup = popUntil > Date.now();
  if (!preview && !open && !popup) return null;
  const picks = popup && !open ? result.picks.slice(0, 1) : result.picks.slice(0, 2);

  return (
    <div className="glass-hud flex w-[330px] flex-col gap-1.5 rounded-xl px-3 py-2.5">
      <div className="flex items-center gap-1.5">
        <Hammer size={13} className="text-brand-accent" />
        <p className="font-display text-[13px] font-bold text-ink">{popup && !open ? 'Gold ready: buy now' : 'Dynamic Build'}</p>
        {result.keystone && (
          <span className="ml-auto truncate rounded-full border border-line px-1.5 text-[10px] font-semibold text-ink-muted">
            {result.keystone}
            {STYLE_LABEL[result.style] ? ` · ${STYLE_LABEL[result.style]}` : ''}
          </span>
        )}
      </div>
      {result.threatNote && <p className="text-[10.5px] leading-snug text-ink-muted">{result.threatNote}</p>}
      {picks.map((p, i) => <Pick key={p.itemId} p={p} gold={gold} top={i === 0} runeNote={result.runeNote} />)}
      {open && <p className="text-[10px] text-ink-muted">{`${settings.actionHotkeys['build:toggle'] || 'Alt+B'} to close · enemy runes are not shared by the game, only yours are used`}</p>}
    </div>
  );
}
