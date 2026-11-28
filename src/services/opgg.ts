import { invoke } from '@tauri-apps/api/core';
import { isTauri } from '../lib/tauri';
import { getDDragonState, initDDragon } from './ddragon';
import type { BuildStats, MetaMode, MetaRole, Tier, TierEntry, TierList } from './metaApi';

/**
 * Public champion statistics from OP.GG (lol-api-champion.op.gg), read through the Rust command
 * `meta_fetch` (src-tauri/src/meta.rs). This is what makes the Tier List and the Builds / Runes
 * work in the installed .exe without the RiftSense backend and without a Riot API key:
 *  - tier lists for Ranked Solo/Duo (Emerald+, per role), ARAM, URF and Arena;
 *  - per champion + role: the most played rune pages, summoner spells, starter / core items,
 *    boots, skill order and the matchups (counters), all with their real games and win rates.
 * Nothing is invented: when the source has no data for something, the field is empty.
 */

const SOURCE = 'OP.GG';
const RANKED_TIER = 'emerald_plus';

const POS_TO_ROLE: Record<string, MetaRole> = { TOP: 'TOP', JUNGLE: 'JUNGLE', MID: 'MIDDLE', ADC: 'BOTTOM', SUPPORT: 'UTILITY' };
const ROLE_TO_POS: Record<MetaRole, string> = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'mid', BOTTOM: 'adc', UTILITY: 'support' };

/** OP.GG modes per app mode. Modes OP.GG has no own sample for use the closest one, labelled. */
const MODE_SOURCE: Record<MetaMode, { path: string; fallbackOf?: string }> = {
  ranked: { path: `ranked?tier=${RANKED_TIER}` },
  aram: { path: 'aram' },
  aram_mayhem: { path: 'aram', fallbackOf: 'ARAM' },
  urf: { path: 'urf' },
  arena: { path: 'arena' },
  arena_3v3: { path: 'arena', fallbackOf: 'Arena' },
};

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

async function get(path: string): Promise<Json | null> {
  try {
    if (isTauri()) return await invoke<Json>('meta_fetch', { path: `global/champions/${path}` });
    // Browser preview (npm run dev): direct request, works when the source allows it.
    const res = await fetch(`https://lol-api-champion.op.gg/api/global/champions/${path}`);
    return res.ok ? ((await res.json()) as Json) : null;
  } catch (e) {
    console.warn('[meta] op.gg request failed:', path, e);
    return null;
  }
}

/** "16.23" (Data Dragon numbering) -> "26.23" (the name Riot gives the patch). */
export function displayPatch(version: string | null | undefined): string | null {
  const m = /^(\d+)\.(\d+)/.exec(version ?? '');
  if (!m) return null;
  const major = Number(m[1]);
  return `${major < 20 ? major + 10 : major}.${Number(m[2])}`;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

async function slugMap(): Promise<Map<number, string>> {
  await initDDragon().catch(() => undefined);
  const data = getDDragonState().data;
  const map = new Map<number, string>();
  if (data) for (const [key, c] of Object.entries(data.champions)) map.set(Number(key), c.id);
  return map;
}

/**
 * OP.GG tiers are 0 (OP) to 5. 0 -> S+, 1 -> S, 2 -> A, 3 -> B, 4 -> C, 5 -> D. A list with no
 * tier 0 (Ranked, ARAM) gets S+ for the 3 best-ranked champions of tier 1.
 */
function assignTiers(list: (TierEntry & { _t: number; _rank: number })[]): TierEntry[] {
  const hasOp = list.some((e) => e._t === 0);
  const best = new Set(hasOp ? [] : list.filter((e) => e._t <= 1).sort((a, b) => a._rank - b._rank).slice(0, 3).map((e) => e.champion_key));
  const map: Tier[] = ['S+', 'S', 'A', 'B', 'C', 'D'];
  return list
    .map(({ _t, _rank, ...e }) => ({ ...e, tier: best.has(e.champion_key) ? 'S+' : map[Math.min(5, Math.max(0, _t))] ?? 'D', score: -_rank }))
    .sort((a, b) => b.score - a.score);
}

/** Tier list for one mode, in the backend's TierList shape (so every screen keeps working). */
export async function fetchOpggTierList(mode: MetaMode): Promise<TierList | null> {
  const src = MODE_SOURCE[mode];
  const [json, slugs] = await Promise.all([get(src.path), slugMap()]);
  const rows: Json[] = Array.isArray(json?.data) ? json.data : [];
  if (!rows.length) return null;

  const roles: Record<string, TierEntry[]> = {};
  const championRoles: Record<string, MetaRole[]> = {};
  let plays = 0;
  for (const c of rows) {
    const slug = slugs.get(num(c.id));
    const s = c.average_stats;
    if (!slug || !s || c.is_rip) continue;
    if (mode === 'ranked') {
      for (const p of c.positions ?? []) {
        const role = POS_TO_ROLE[p.name];
        const st = p.stats;
        if (!role || !st) continue;
        const games = num(st.play);
        (roles[role] ??= []).push({
          champion: slug,
          champion_key: num(c.id),
          games,
          wins: Math.round(games * num(st.win_rate)),
          win_rate: num(st.win_rate),
          pick_rate: num(st.pick_rate),
          ban_rate: num(st.ban_rate),
          score: 0,
          tier: 'D',
          counters: (p.counters ?? []).map((x: Json) => num(x.champion_id)).filter((id: number) => slugs.has(id)),
          _t: num(st.tier_data?.tier ?? 5),
          _rank: num(st.tier_data?.rank ?? 999),
        } as TierEntry & { _t: number; _rank: number });
        (championRoles[slug] ??= []).push(role);
      }
    } else {
      const games = num(s.play);
      plays += games;
      const winRate = games ? num(s.win_rate) || num(s.win) / games : 0;
      (roles.ALL ??= []).push({
        champion: slug,
        champion_key: num(c.id),
        games,
        wins: Math.round(games * winRate),
        win_rate: winRate,
        pick_rate: num(s.pick_rate),
        ban_rate: num(s.ban_rate),
        score: 0,
        tier: 'D',
        _t: num(s.tier_data?.tier ?? s.tier ?? 5),
        _rank: num(s.tier_data?.rank ?? s.rank ?? 999),
      } as TierEntry & { _t: number; _rank: number });
    }
  }
  for (const k of Object.keys(roles)) roles[k] = assignTiers(roles[k] as (TierEntry & { _t: number; _rank: number })[]);

  const version: string | null = json?.meta?.version ?? null;
  // Arena has no match count: 8 duos = 16 champions per game.
  const games = num(json?.meta?.match_count) || (mode === 'arena' || mode === 'arena_3v3' ? Math.round(plays / 16) : 0);
  const label = mode === 'ranked' ? `${SOURCE} · Ranked Solo/Duo · Emerald+` : `${SOURCE}${src.fallbackOf ? ` · ${src.fallbackOf} statistics (no separate sample for this mode)` : ''}`;
  return {
    mode,
    available: true,
    patch: version,
    display_patch: displayPatch(version),
    games,
    platforms: ['global'],
    sample_ok: true,
    min_games: 0,
    source: label,
    roles,
    champion_roles: championRoles,
  };
}

// ------------------------------------------------------------------------------ builds

export type SkillKey = 'Q' | 'W' | 'E' | 'R';

export interface RealSkills {
  /** Max order, e.g. ['E', 'Q', 'W']. */
  priority: SkillKey[];
  /** First 15 level-ups as played. */
  order: SkillKey[];
  games: number;
  winRate: number;
  pickRate: number;
}

export interface Matchup {
  championKey: number;
  games: number;
  /** Win rate of THIS champion against that one (0-1). */
  winRate: number;
}

export interface OpggBuild extends BuildStats {
  source: string;
  core: number[];
  starter: number[];
  boots: number | null;
  skills: RealSkills | null;
  /** Lane matchups of this champion (role), most played first. */
  matchups: Matchup[];
  /** The role's own numbers (win rate, pick rate, OP.GG tier). */
  roleWinRate: number | null;
}

const row = (r: Json) => {
  const games = num(r.play);
  const wins = num(r.win);
  const winRate = games ? wins / games : 0;
  // Ranking score: win rate pulled towards 50 % for small samples (a few lucky games don't win).
  const score = (wins + 50) / (games + 100);
  return { games, wins, win_rate: winRate, pick_rate: num(r.pick_rate), score };
};

const buildMemo = new Map<string, { at: number; job: Promise<OpggBuild | null> }>();
const BUILD_TTL = 30 * 60 * 1000;

/** Real most-played build of one champion in one role (Ranked Solo/Duo, Emerald+). */
export function fetchOpggBuild(championKey: number, role: MetaRole | null): Promise<OpggBuild | null> {
  const key = `${championKey}:${role ?? ''}`;
  const hit = buildMemo.get(key);
  if (hit && Date.now() - hit.at < BUILD_TTL) return hit.job;
  const job = (async (): Promise<OpggBuild | null> => {
    const pos = role ? ROLE_TO_POS[role] : null;
    let json = await get(`ranked/${championKey}/${pos ?? 'mid'}?tier=${RANKED_TIER}`);
    // A role this champion is (almost) never played in has a tiny sample: use its main role.
    const positions: Json[] = json?.data?.summary?.positions ?? [];
    const playedHere = positions.some((p) => POS_TO_ROLE[p.name] === role);
    const main = positions[0]?.name ? POS_TO_ROLE[positions[0].name] : undefined;
    if (!playedHere && main) json = await get(`ranked/${championKey}/${ROLE_TO_POS[main]}?tier=${RANKED_TIER}`);
    const d = json?.data;
    if (!d) return null;
    const version: string | null = json?.meta?.version ?? null;
    const usedRole = playedHere ? role : (main ?? role);
    const position = (d.summary?.positions ?? []).find((p: Json) => POS_TO_ROLE[p.name] === usedRole) ?? d.summary?.positions?.[0];
    const games = num(position?.stats?.play) || num(d.summary?.average_stats?.play);
    const roleWin = position?.stats?.win_rate ?? null;

    const runes = ((d.runes ?? []) as Json[])
      .filter((r) => Array.isArray(r.primary_rune_ids) && Array.isArray(r.secondary_rune_ids) && Array.isArray(r.stat_mod_ids))
      .map((r) => ({ ...row(r), primary_style: num(r.primary_page_id), sub_style: num(r.secondary_page_id), perks: [...r.primary_rune_ids, ...r.secondary_rune_ids, ...r.stat_mod_ids].map(num) }))
      .filter((r) => r.perks.length === 9);
    // Pages of other rune trees (rune_pages[].builds) add the less played but real alternatives.
    for (const page of (d.rune_pages ?? []) as Json[]) {
      for (const b of (page.builds ?? []) as Json[]) {
        if (!Array.isArray(b.primary_rune_ids) || !Array.isArray(b.secondary_rune_ids) || !Array.isArray(b.stat_mod_ids)) continue;
        const perks = [...b.primary_rune_ids, ...b.secondary_rune_ids, ...b.stat_mod_ids].map(num);
        if (perks.length !== 9 || runes.some((r) => r.perks.join() === perks.join())) continue;
        runes.push({ ...row(b), pick_rate: num(b.pick_rate) * num(page.pick_rate), primary_style: num(b.primary_page_id), sub_style: num(b.secondary_page_id), perks });
      }
    }
    runes.sort((a, b) => b.games - a.games);

    const items = new Map<number, ReturnType<typeof row> & { id: number }>();
    for (const r of [...((d.last_items ?? []) as Json[]), ...((d.boots ?? []) as Json[])]) {
      const id = num(r.ids?.[0]);
      if (id && !items.has(id)) items.set(id, { id, ...row(r) });
    }
    const skillTop = (d.skill_masteries ?? [])[0] as Json | undefined;
    const orderTop = (skillTop?.builds ?? [])[0] ?? (d.skills ?? [])[0];
    const isKey = (s: unknown): s is SkillKey => s === 'Q' || s === 'W' || s === 'E' || s === 'R';
    const skills: RealSkills | null =
      skillTop && Array.isArray(skillTop.ids) && skillTop.ids.every(isKey)
        ? {
            priority: skillTop.ids as SkillKey[],
            order: (Array.isArray(orderTop?.order) ? orderTop.order : []).filter(isKey),
            games: num(skillTop.play),
            winRate: num(skillTop.play) ? num(skillTop.win) / num(skillTop.play) : 0,
            pickRate: num(skillTop.pick_rate),
          }
        : null;

    const matchups: Matchup[] = ((d.counters ?? []) as Json[])
      .map((c) => ({ championKey: num(c.champion_id), games: num(c.play), winRate: num(c.play) ? num(c.win) / num(c.play) : 0 }))
      .filter((m) => m.championKey > 0 && m.games > 0)
      .sort((a, b) => b.games - a.games);

    return {
      source: `${SOURCE} · Ranked Solo/Duo · Emerald+`,
      champion_key: championKey,
      role: usedRole,
      patch: version,
      display_patch: displayPatch(version),
      games,
      wins: roleWin != null ? Math.round(games * roleWin) : 0,
      min_games: 1,
      spells: ((d.summoner_spells ?? []) as Json[]).filter((s) => Array.isArray(s.ids) && s.ids.length === 2).map((s) => ({ ...row(s), ids: [num(s.ids[0]), num(s.ids[1])] as [number, number] })),
      runes,
      items: [...items.values()],
      core: ((d.core_items ?? [])[0]?.ids ?? []).map(num),
      starter: ((d.starter_items ?? [])[0]?.ids ?? []).map(num),
      boots: num((d.boots ?? [])[0]?.ids?.[0]) || null,
      skills,
      matchups,
      roleWinRate: roleWin,
    };
  })();
  buildMemo.set(key, { at: Date.now(), job });
  job.then((b) => b === null && buildMemo.delete(key)).catch(() => buildMemo.delete(key));
  return job;
}
