import type { GameId, PlayerAlias } from '../core/index.ts';
import type { MatchSummary as AppMatch, MatchTimeline as AppTimeline } from '../../types/match.ts';
import { history } from '../../engine/tftReview.ts';
import { DataError, errorText } from '../data/errors.ts';
import { fromAppMatch, fromAppTimeline, fromTftJournal, fromTftMatchV1, type MatchDraft, type PlayerDraft } from '../data/adapters.ts';
import type { DataStore } from '../data/store.ts';
import type { CoachingMemory } from '../memory/memory.ts';
import { excludedBecause } from '../memory/metrics.ts';

/** What the sync needs from the app; the tests give their own. */
export interface SyncSource {
  recentMatches(count: number, beg: number): Promise<AppMatch[]>;
  timeline(gameId: number, participantId: number): Promise<AppTimeline | null>;
  /** Raw content of the ranked TFT journal, null when there is none. */
  tftJournal(): string | null;
  now(): number;
}

export interface LocalPlayer {
  puuid: string;
  gameName: string;
  tagLine: string;
}

const PAGE = 50;
const FIRST_SYNC = 100;
const NEXT_SYNC = 20;
const TIMELINES_PER_SYNC = 5;

/** Tauri commands reject with plain text; here every such failure means "try again later". */
async function ask<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (e) {
    throw e instanceof DataError ? e : new DataError('unavailable', errorText(e));
  }
}

export function playerDraft(p: LocalPlayer): PlayerDraft {
  const riotId = p.gameName && p.tagLine ? `${p.gameName}#${p.tagLine}` : null;
  const aliases: PlayerAlias[] = [{ kind: 'lcu_puuid', value: p.puuid }];
  if (riotId) aliases.push({ kind: 'riot_id', value: riotId });
  return { aliases, riotId };
}

/**
 * The signed-in League account's own history -> RS Data + RS Memory. `waitFor` = the game that just
 * ended: the client shows it a few seconds late, so "not there yet" is a retryable failure.
 */
export async function syncHistory(data: DataStore, memory: CoachingMemory, src: SyncSource, profileId: string, player: LocalPlayer, waitFor: number | null = null): Promise<{ added: number; timelines: number }> {
  const draft = playerDraft(player);
  const known = (await data.players()).find((p) => p.aliases.some((a) => a.kind === 'lcu_puuid' && a.value === player.puuid));
  const first = !known || (await data.matches(known.playerId, 'lol')).length === 0;
  const seen: AppMatch[] = [];
  for (let beg = 0; beg < (first ? FIRST_SYNC : NEXT_SYNC); beg += PAGE) {
    const count = first ? PAGE : NEXT_SYNC;
    const page = await ask(() => src.recentMatches(count, beg));
    seen.push(...page);
    if (page.length < count) break;
  }
  const report = await data.ingest(draft, seen.map((m) => fromAppMatch(m, 'league_client', src.now())), { automatic: true });
  const { playerId } = report;
  await memory.linkPlayer(profileId, playerId);

  // Timelines are large, so only the newest matches that count get one.
  const have = new Set((await data.timelines(playerId)).map((t) => t.matchId));
  const wanted = (await data.matches(playerId, 'lol')).slice(0, 20).filter((m) => !excludedBecause(m) && !have.has(m.identity.matchId)).slice(0, TIMELINES_PER_SYNC);
  let timelines = 0;
  for (const m of wanted) {
    const app = seen.find((x) => String(x.gameId) === m.identity.sourceId);
    if (!app) continue;
    // A timeline is a bonus: the client does not have one for every match.
    const tl = await src.timeline(app.gameId, app.participantId).catch(() => null);
    if (tl?.frames.length && (await data.ingestTimeline(playerId, fromAppTimeline(tl, app, 'league_client', src.now())))) timelines++;
  }
  await memory.snapshot(profileId, playerId, 'lol');
  if (waitFor !== null && !seen.some((m) => m.gameId === waitFor)) throw new DataError('unavailable', 'the finished match is not in the history yet');
  return { added: report.added.length, timelines };
}

/**
 * The TFT journal does not say whose games it holds, so it gets a player of its own instead of being
 * attached to whichever League account is signed in.
 */
export async function syncTftJournal(data: DataStore, memory: CoachingMemory, src: SyncSource, profileId: string): Promise<number> {
  const raw = src.tftJournal();
  if (!raw) return 0;
  let rows;
  try {
    rows = history(JSON.parse(raw));
  } catch {
    throw new DataError('invalid', 'the TFT journal cannot be read');
  }
  if (!rows.length) return 0;
  const report = await data.ingest({ aliases: [{ kind: 'local', value: 'tft-journal' }], riotId: null }, rows.map((r) => fromTftJournal(r, src.now())), { automatic: true });
  await memory.linkPlayer(profileId, report.playerId);
  const game: GameId = 'tft';
  await memory.snapshot(profileId, report.playerId, game);
  return report.added.length;
}

/** One page of GET /api/v1/players/tft/matches: Match-V1 documents holding only this player's row. */
export interface TftPage { puuid: string; matches: unknown[]; fetched: number; allOk: boolean }
export interface TftLoad { added: number; found: number; rejected: number; complete: boolean; more: boolean }

/**
 * The signed-in player's own finished TFT matches, asked for by a click. `player` is always the account
 * of the running client: there is no way to load somebody else here.
 */
export async function syncTftMatches(data: DataStore, memory: CoachingMemory, page: (start: number, count: number) => Promise<TftPage>, profileId: string, player: LocalPlayer, start: number, now: number): Promise<TftLoad> {
  const count = 20;
  const got = await page(start, count);
  const drafts: MatchDraft[] = [];
  let rejected = 0;
  for (const raw of got.matches) {
    try { drafts.push(fromTftMatchV1(raw, got.puuid, 'riot_api', now)); } catch { rejected++; }
  }
  const report = await data.ingest(playerDraft(player), drafts, { automatic: false });
  await memory.linkPlayer(profileId, report.playerId);
  await memory.snapshot(profileId, report.playerId, 'tft');
  return { added: report.added.length, found: got.fetched, rejected, complete: got.allOk, more: got.fetched === count };
}
