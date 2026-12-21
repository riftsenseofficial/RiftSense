import { useEffect, useRef, useState } from 'react';
import { fmtClock, remainingCost, type LiveAnalysis, type LiveDD } from '../engine/liveGameEngine';
import type { Build } from '../types/build';
import type { LiveGame, ObjectiveKind } from '../types/live';
import type { ModuleId } from './settings';
import { gameStarted } from './voice';

/**
 * Smart in-game pop-ups: instead of boxes that stay on screen the whole game, each module shows a
 * short card only at the moment it matters, then hides itself.
 *
 *  runes      once, at the very start (fountain), 7 s                  - module Live Build & Runes
 *  trinket    at level 9 (and 10 if not swapped yet), 4.5 s            - module Trinket Alert
 *  objective  exactly 1 minute before a spawn, 4.5 s, only the one objective that is the main
 *             priority at that moment (never several at once)          - module Gold/CS & Objectives
 *  shop       gold for the next item of the build order
 *             (Starter -> Boots -> 1st core -> 2nd core -> situational), or right after a
 *             respawn at base, 4.5 s                                   - module Live Build & Runes
 *  recall     gold for an important item spike AND a good moment to go back (alive, no objective
 *             in the next 45 s, past 3:00), 4 s                        - module Live Build & Runes
 *
 * Every input is real Live Client data (game clock, level, gold, items, objectives). The Live
 * Client API has no "recall started" event, so the shop card uses gold and respawns instead.
 */

export type PopupKind = 'runes' | 'trinket' | 'objective' | 'shop' | 'recall';

export interface ShopStep {
  /** Which step of the order this is. */
  step: 'starter' | 'boots' | 'core1' | 'core2' | 'situational';
  itemId: number;
  name: string;
  cost: number;
}

export interface Popup {
  key: string;
  kind: PopupKind;
  module: ModuleId;
  /** Wall-clock ms when it hides, and how long it shows in total. */
  until: number;
  ms: number;
  title: string;
  detail?: string;
  itemId?: number;
  objective?: ObjectiveKind;
  secondsUntil?: number;
}

const MS = { runes: 7000, trinket: 4500, objective: 4500, shop: 4500, recall: 4000 } as const;
const STEALTH_WARD = 3340;
const PRIORITY: Record<ObjectiveKind, number> = { Baron: 5, 'Elder Dragon': 4, Dragon: 3, Herald: 2, Voidgrubs: 1 };

/** Next purchase in the fixed order Starter -> Boots -> 1st core -> 2nd core -> situational. */
export function nextShopStep(build: Build | null, ownedIds: number[], gameTime: number, dd: LiveDD): ShopStep | null {
  if (!build) return null;
  const owned = new Set(ownedIds);
  const has = (id: number) => owned.has(id);
  const info = (id: number) => dd.item(id);
  const isBoots = (id: number) => (info(id)?.tags ?? []).includes('Boots');
  const step = (s: ShopStep['step'], id: number): ShopStep => {
    const have = new Map<number, number>();
    ownedIds.forEach((o) => have.set(o, (have.get(o) ?? 0) + 1));
    return { step: s, itemId: id, name: info(id)?.name ?? `Item ${id}`, cost: remainingCost(id, have, dd) };
  };

  // 1) Starter: only at the very start, before anything is bought.
  const starter = build.items.starter.filter((id) => info(id));
  if (gameTime < 120 && ownedIds.filter((id) => id !== STEALTH_WARD).length === 0 && starter[0]) return step('starter', starter[0]);

  const core = build.items.core.filter((id) => info(id));
  const boots = core.find(isBoots);
  const legendaries = core.filter((id) => !isBoots(id));
  // 2) Boots: done once any finished (tier 2+) boots are owned.
  const ownsFinishedBoots = ownedIds.some((id) => isBoots(id) && (info(id)?.gold ?? 0) > 300);
  if (boots && !has(boots) && !ownsFinishedBoots) return step('boots', boots);
  // 3) / 4) Core items in order.
  if (legendaries[0] && !has(legendaries[0])) return step('core1', legendaries[0]);
  if (legendaries[1] && !has(legendaries[1])) return step('core2', legendaries[1]);
  // 5) Situational: biggest threat first (the build already orders the blocks).
  const order = build.situationalOrder ?? (Object.keys(build.items.situational) as (keyof Build['items']['situational'])[]);
  for (const k of order) {
    const id = (build.items.situational[k] ?? []).find((x) => info(x) && !has(x));
    if (id) return step('situational', id);
  }
  return null;
}

const STEP_LABEL: Record<ShopStep['step'], string> = {
  starter: 'Starter',
  boots: 'Boots',
  core1: '1st core item',
  core2: '2nd core item',
  situational: 'Situational item',
};
export const shopStepLabel = (s: ShopStep['step']) => STEP_LABEL[s];

interface Ctx {
  game: LiveGame | null;
  analysis: LiveAnalysis | null;
  build: Build | null;
  dd: LiveDD;
  enabled: Partial<Record<ModuleId, boolean>>;
}

/** Pop-ups to draw right now. Re-evaluated on every Live Client tick (about once a second). */
export function usePopups({ game, analysis, build, dd, enabled }: Ctx): Popup[] {
  const shown = useRef(new Set<string>());
  const gameStart = useRef<number | null>(null);
  const wasDead = useRef(false);
  const [popups, setPopups] = useState<Popup[]>([]);
  const [tick, setTick] = useState(0);

  // Hide expired cards even when no new game data arrives.
  useEffect(() => {
    if (popups.length === 0) return;
    const next = Math.min(...popups.map((p) => p.until)) - Date.now();
    const id = window.setTimeout(() => setTick((t) => t + 1), Math.max(50, next));
    return () => window.clearTimeout(id);
  }, [popups]);

  useEffect(() => {
    const now = Date.now();
    const alive = popups.filter((p) => p.until > now);
    // Nothing during the loading screen: a card shown there (runes, starter) was gone before the
    // player could see the map. Wait until the match clock really runs (same rule as Voice Alerts).
    if (!game || !game.active || !gameStarted(game)) {
      if (alive.length !== popups.length) setPopups(alive);
      return;
    }
    // A new game (clock went back / start moved): forget what was shown.
    const start = now / 1000 - game.gameTime;
    if (gameStart.current === null || Math.abs(gameStart.current - start) > 120) {
      gameStart.current = start;
      shown.current = new Set();
    }
    const add: Popup[] = [];
    const once = (p: Omit<Popup, 'until' | 'ms'>, ms: number) => {
      if (shown.current.has(p.key)) return;
      shown.current.add(p.key);
      add.push({ ...p, until: now + ms, ms });
    };
    const t = game.gameTime;
    const me = game.players.find((p) => p.isActive);
    const gold = game.active.currentGold;

    // Runes: once at the start, while still in the fountain.
    if (enabled['shop-overlay'] && build && build.runes.selectedPerkIds.length > 0 && t <= 90) once({ key: 'runes', kind: 'runes', module: 'shop-overlay', title: 'Your runes' }, MS.runes);

    // Trinket swap at level 9 (again at 10 if the Stealth Ward is still there).
    if (enabled['trinket-alert'] && me) {
      const trinket = me.items.find((i) => i.slot === 6);
      if (trinket?.id === STEALTH_WARD && (me.level === 9 || me.level === 10)) {
        const sweeper = me.position === 'JUNGLE' || me.position === 'UTILITY';
        const id = sweeper ? 3364 : 3363;
        const name = dd.item(id)?.name ?? (sweeper ? 'Oracle Lens' : 'Farsight Alteration');
        once({ key: `trinket:${me.level}`, kind: 'trinket', module: 'trinket-alert', title: `Level ${me.level}: swap your trinket`, detail: `Stealth Ward → ${name} on your next recall`, itemId: id }, MS.trinket);
      }
    }

    // Objective: 1 minute before the spawn, only the main priority of that moment.
    const soon = (analysis?.objectives ?? []).filter((o) => o.phase !== 'taken' && o.phase !== 'up' && o.secondsUntil !== null && o.secondsUntil <= 60 && o.secondsUntil > 45);
    if (enabled['minimap-objectives'] && soon.length) {
      const main = [...soon].sort((a, b) => PRIORITY[b.kind] - PRIORITY[a.kind] || (a.secondsUntil ?? 0) - (b.secondsUntil ?? 0))[0]!;
      const spawnAt = Math.round(t + (main.secondsUntil ?? 0));
      const key = `obj:${main.kind}:${Math.round(spawnAt / 10)}`;
      once({ key, kind: 'objective', module: 'minimap-objectives', title: `${main.kind} spawns in ${fmtClock(main.secondsUntil ?? 60)}`, detail: main.detail ?? undefined, objective: main.kind, secondsUntil: main.secondsUntil ?? 60 }, MS.objective);
      // The others of this minute are not shown later either: one objective per window.
      for (const o of soon) shown.current.add(`obj:${o.kind}:${Math.round((t + (o.secondsUntil ?? 0)) / 10)}`);
    }

    // Shop / recall: the next item of the build order.
    if (enabled['shop-overlay'] && me && build) {
      const next = nextShopStep(build, me.items.map((i) => i.id), t, dd);
      const respawned = wasDead.current && !me.isDead;
      wasDead.current = me.isDead;
      if (next && !me.isDead) {
        const ready = next.cost > 0 && gold >= next.cost;
        const objectiveSoon = (analysis?.objectives ?? []).some((o) => o.secondsUntil !== null && o.secondsUntil > 0 && o.secondsUntil <= 45 && o.phase !== 'taken');
        const spike = next.step === 'core1' || next.step === 'core2' || next.step === 'situational';
        if (ready && spike && t > 180 && !objectiveSoon) {
          once({ key: `recall:${next.itemId}`, kind: 'recall', module: 'shop-overlay', title: 'Gold for your next item', detail: `${Math.floor(gold)}g: ${next.name} is ready`, itemId: next.itemId }, MS.recall);
          shown.current.add(`shop:${next.itemId}`);
        } else if (ready || next.step === 'starter') {
          once({ key: `shop:${next.itemId}`, kind: 'shop', module: 'shop-overlay', title: `${STEP_LABEL[next.step]}: ${next.name}`, detail: next.step === 'starter' ? 'Buy before leaving the fountain' : `You have the gold (${next.cost}g)`, itemId: next.itemId }, MS.shop);
        } else if (respawned) {
          once({ key: `shop:respawn:${Math.round(t)}`, kind: 'shop', module: 'shop-overlay', title: `Next: ${next.name}`, detail: `${STEP_LABEL[next.step]} · ${Math.max(0, Math.ceil(next.cost - gold))}g missing`, itemId: next.itemId }, MS.shop);
        }
      }
    }

    if (add.length || alive.length !== popups.length) setPopups([...alive, ...add]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game, analysis, build, enabled, tick]);

  return popups.filter((p) => p.until > Date.now());
}

/** Sample cards for "Test live on screen" of one module (stay up while the test runs). */
export function previewPopups(module: ModuleId, game: LiveGame, analysis: LiveAnalysis | null, build: Build | null, dd: LiveDD): Popup[] {
  const until = Date.now() + 60_000;
  const ms = 60_000;
  const me = game.players.find((p) => p.isActive);
  if (module === 'shop-overlay') {
    const next = me ? nextShopStep(build, me.items.map((i) => i.id), game.gameTime, dd) : null;
    const out: Popup[] = [];
    if (build) out.push({ key: 'runes', kind: 'runes', module, until, ms, title: 'Your runes' });
    if (next) out.push({ key: 'shop', kind: 'shop', module, until, ms, title: `${STEP_LABEL[next.step]}: ${next.name}`, detail: `You have the gold (${next.cost}g)`, itemId: next.itemId });
    if (next) out.push({ key: 'recall', kind: 'recall', module, until, ms, title: 'Gold for your next item', detail: `${Math.floor(game.active?.currentGold ?? 0)}g: ${next.name} is ready`, itemId: next.itemId });
    return out;
  }
  if (module === 'trinket-alert') return [{ key: 'trinket', kind: 'trinket', module, until, ms, title: 'Level 9: swap your trinket', detail: `Stealth Ward → ${dd.item(3363)?.name ?? 'Farsight Alteration'} on your next recall`, itemId: 3363 }];
  if (module === 'minimap-objectives') {
    const o = analysis?.objectives.find((x) => x.phase === 'countdown' || x.phase === 'prespawn');
    return [{ key: 'obj', kind: 'objective', module, until, ms, title: `${o?.kind ?? 'Dragon'} spawns in 1:00`, detail: o?.detail ?? undefined, objective: o?.kind ?? 'Dragon', secondsUntil: 60 }];
  }
  return [];
}
