import { invoke } from '@tauri-apps/api/core';
import { apiFetch } from '../coach/config';
import { isTauri } from '../lib/tauri';

/**
 * Player page data (profile, match pages, one match, timeline). First source: the RiftSense API
 * (backend/app/routers/players.py, Riot key on the server, VITE_API_URL). When the server can't
 * answer (not deployed yet, no key there, Riot error), the desktop app falls back to its own Rust
 * commands (src-tauri/src/riot.rs, local key in .env.local). Both return the same JSON shape.
 *
 * Errors are thrown as the same short codes the Rust commands use: 'not_found', 'rate_limited',
 * 'no_key', 'invalid_key', 'riot_error' (Riot does not answer) or 'network: <text>'.
 */
export async function riotCall<T>(apiPath: string, command: string, args: Record<string, unknown>): Promise<T> {
  let fallbackReason = 'network: Couldn’t reach the RiftSense server.';
  try {
    const res = await apiFetch(apiPath);
    if (res.ok) return (await res.json()) as T;
    const body = (await res.json().catch(() => null)) as { detail?: unknown } | null;
    const detail = typeof body?.detail === 'string' ? body.detail : '';
    if (res.status === 404 && detail === 'not_found') throw new RiotCodeError('not_found');
    if (res.status === 429) throw new RiotCodeError('rate_limited');
    fallbackReason = detail === 'no_key' || detail === 'riot_error' ? detail : `network: RiftSense server answered ${res.status}`;
  } catch (e) {
    if (e instanceof RiotCodeError) throw e.code;
    // fetch failed: server asleep / offline. Try the local path below.
  }
  if (!isTauri()) throw fallbackReason;
  // Almost nobody has a local key: then the reason of the server is the one to tell.
  return invoke<T>(command, args).catch((e: unknown) => { throw e === 'no_key' ? fallbackReason : e; });
}

class RiotCodeError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

const q = (params: Record<string, string | number | null | undefined>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== '') s.append(k, String(v));
  return s.toString();
};

/** `platform` (euw1, na1...) is a hint only: the server / Rust lookup finds the account's real region. */
export const playerLookupPath = (gameName: string, tagLine: string, platform?: string | null) =>
  `/api/v1/players/lookup?${q({ game_name: gameName, tag_line: tagLine, platform })}`;

export function matchPagePath(puuid: string, platform: string, start: number, count: number, queues: number[] | null): string {
  const base = q({ puuid, platform, start, count });
  return `/api/v1/players/matches?${base}${(queues ?? []).map((x) => `&queue=${x}`).join('')}`;
}

export const matchPath = (matchId: string, puuid: string) => `/api/v1/players/match/${encodeURIComponent(matchId)}?${q({ puuid })}`;

export const timelinePath = (matchId: string, participantId: number) =>
  `/api/v1/players/match/${encodeURIComponent(matchId)}/timeline?${q({ participant_id: participantId })}`;

/** The user's own finished TFT matches (the server keeps only their own row of each match). */
export const tftMatchesPath = (gameName: string, tagLine: string, platform: string | null, start: number, count: number) =>
  `/api/v1/players/tft/matches?${q({ game_name: gameName, tag_line: tagLine, platform, start, count })}`;
