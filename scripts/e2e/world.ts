/**
 * The world around the app in the end-to-end tests: a League client, Supabase and Riot, all on this PC.
 * Test accounts and matches written down here; nothing reaches a real account and no real match is in it.
 */
import { createHmac, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer as http, type IncomingMessage, type ServerResponse } from 'node:http';
import { createServer as https } from 'node:https';
import { join } from 'node:path';
import { clientMatch, riotMatch, type Script } from '../tests/lolFixture.ts';

export const SECRET = 'e2e-test-secret-at-least-32-bytes-long';
export const ADMIN_KEY = 'e2e-test-admin-key-at-least-24-chars';
export const PORTS = { api: 8010, riot: 8011, supabase: 8443, league: 8444, debug: 9333 };
export const ME = { puuid: 'e2e-puuid-0000000000000000', gameName: 'Test Igrac', tagLine: 'E2E' };
const DAY = 86_400_000;

/** Self-signed certificate for the two https fakes, made once per run and never stored in the repository. */
export function certificate(dir: string): { key: Buffer; cert: Buffer } {
  const [key, cert] = [join(dir, 'key.pem'), join(dir, 'cert.pem')];
  if (!existsSync(cert)) {
    mkdirSync(dir, { recursive: true });
    const exe = [String.raw`C:\Program Files\Git\usr\bin\openssl.exe`, 'openssl'].find((p) => p === 'openssl' || existsSync(p))!;
    const r = spawnSync(exe, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=127.0.0.1', '-keyout', key, '-out', cert], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`openssl: ${r.error?.message ?? r.stderr}`);
  }
  return { key: readFileSync(key), cert: readFileSync(cert) };
}

const body = async (req: IncomingMessage) => {
  let s = '';
  for await (const c of req) s += c;
  return s ? JSON.parse(s) : {};
};
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*, authorization, apikey, content-type, prefer, x-client-info, x-supabase-api-version, accept-profile, content-profile', 'access-control-allow-methods': '*, GET, POST, PATCH, PUT, DELETE', 'access-control-expose-headers': '*' };
const send = (res: ServerResponse, status: number, data?: unknown) => {
  res.writeHead(status, { ...CORS, 'content-type': 'application/json' });
  res.end(data === undefined ? undefined : JSON.stringify(data));
};
type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;
const guard = (h: Handler) => (req: IncomingMessage, res: ServerResponse) => void h(req, res).catch((e) => send(res, 500, { message: String(e) }));

// ------------------------------------------------------------------ matches

/** Champion, role and result of participant 2 (the tester) in the matches, newest first. */
export const MATCHES = 24;
export function script(i: number): Script {
  const win = i % 3 !== 0;
  // Every second match: the tester dies 40 s before the enemy takes the dragon.
  const dies = i % 2 === 0;
  return {
    id: 7_000_000_100 - i, queueId: 420, minutes: 28 + (i % 5), blueWins: win, playedAt: Date.now() - (i + 1) * DAY / 2,
    jungleRate: [win ? 5.5 : 4.2, 5],
    goldDiff: (m) => (win ? 180 : -200) * m,
    kills: [[190, 2, 8, [3]], [420, 7, 1, [8]], [610, 2, 6, [1]], ...(dies ? [[860, 7, 2, [8, 9]] as [number, number, number, number[]]] : []), [1150, 9, 4, [10]], [1300, 2, 9, [5]]],
    monsters: [[900, 'DRAGON', dies ? 7 : 2, dies ? [8] : [3]], [1500, 'BARON_NASHOR', win ? 2 : 7, []]],
    towers: [[840, win ? 200 : 100, win ? 3 : 8], [1400, win ? 200 : 100, win ? 4 : 9]],
    buys: [[5, 2, 1102], [400, 2, 3067], [760, 2, 6692]],
  };
}

const named = (match: any) => {
  match.participantIdentities = match.participants.map((p: any) => ({ participantId: p.participantId, player: p.participantId === 2 ? { ...ME, summonerName: ME.gameName } : { puuid: `other-${p.participantId}`, gameName: `Player ${p.participantId}`, tagLine: 'E2E' } }));
  match.gameMode = 'CLASSIC';
  return match;
};
const league = Array.from({ length: MATCHES }, (_, i) => { const m = clientMatch(script(i)); return { match: named(m.match), timeline: m.timeline }; });

const SET = JSON.parse(readFileSync(new URL('../../src/intelligence/tft/data/set19.json', import.meta.url), 'utf8'));
/** Placements of the tester's TFT matches, newest first: average 4.0, seven of twelve in the top four. */
export const TFT_PLACES = [2, 5, 1, 4, 7, 3, 6, 4, 8, 2, 5, 1];
export function tftMatch(i: number): any {
  const units = SET.units.slice(i % 4, (i % 4) + 8);
  const traits = [...new Set(units.flatMap((u: any) => u.traits))].slice(0, 5);
  const row = (puuid: string, placement: number) => ({
    puuid, placement, level: 8, gold_left: 3 + i, last_round: 34, players_eliminated: 1, total_damage_to_players: 80, time_eliminated: 2000,
    units: units.map((u: any, k: number) => ({ character_id: u.id, tier: 1 + (k % 3), itemNames: k < 2 ? SET.items.slice(k * 3, k * 3 + 3).map((x: any) => x.id) : [] })),
    traits: traits.map((name) => ({ name, num_units: 2, tier_current: 1 })),
  });
  // Every fourth match is a normal game: it must not count as ranked.
  return {
    metadata: { match_id: `EUN1_${8_000_000_100 - i}` },
    info: { game_datetime: Date.now() - (i + 1) * DAY / 3, game_length: 2100, game_version: 'Version 16.24.735.1', queue_id: i % 4 === 3 ? 1090 : 1100, tft_game_type: 'standard', tft_set_number: 19, participants: [row(ME.puuid, TFT_PLACES[i]!), row('other', 8)] },
  };
}

// ------------------------------------------------------------------ League client (LCU)

export interface Fake { close(): Promise<void>; log: string[] }
const start = (server: ReturnType<typeof http>, port: number, log: string[], extra: object = {}): Promise<Fake & any> =>
  new Promise((ok, no) => server.once('error', no).listen(port, '127.0.0.1', () => ok({ log, ...extra, close: () => new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); }) })));

/** What the League client answers. The lockfile is found through LCU_LOCKFILE. */
export async function leagueClient(dir: string): Promise<Fake & { state: { phase: string }; lockfile: string }> {
  const log: string[] = [];
  const state = { phase: 'None' };
  const password = randomUUID();
  const auth = `Basic ${Buffer.from(`riot:${password}`).toString('base64')}`;
  const server = https(certificate(dir), guard(async (req, res) => {
    if (req.headers.authorization !== auth) return send(res, 401, {});
    const u = new URL(req.url!, 'https://x');
    log.push(`${req.method} ${u.pathname}`);
    const p = u.pathname;
    const game = p.match(/^\/lol-match-history\/v1\/(games|game-timelines)\/(\d+)$/);
    if (game) {
      const m = league.find((x) => x.match.gameId === Number(game[2]));
      return m ? send(res, 200, game[1] === 'games' ? m.match : m.timeline) : send(res, 404, {});
    }
    if (p === '/lol-gameflow/v1/gameflow-phase') return send(res, 200, state.phase);
    if (p === '/lol-summoner/v1/current-summoner') return send(res, 200, { ...ME, summonerId: 1, accountId: 1, summonerLevel: 120, profileIconId: 29, percentCompleteForNextLevel: 40 });
    if (p === '/riotclient/region-locale') return send(res, 200, { locale: 'en_GB', region: 'EUW', webLanguage: 'en', webRegion: 'euw' });
    if (p === '/lol-ranked/v1/current-ranked-stats') {
      const q = (tier: string, division: string, leaguePoints: number, wins: number, losses: number) => ({ tier, division, leaguePoints, wins, losses });
      return send(res, 200, { queueMap: { RANKED_SOLO_5x5: q('GOLD', 'II', 45, 61, 58), RANKED_TFT: q('PLATINUM', 'IV', 12, 33, 30) } });
    }
    if (p.startsWith('/lol-match-history/v1/products/lol/')) {
      const [a, b] = [Number(u.searchParams.get('begIndex')), Number(u.searchParams.get('endIndex'))];
      // The list holds only the own row, like the real client.
      return send(res, 200, { games: { games: league.slice(a, b).map(({ match }) => ({ ...match, participants: match.participants.filter((x: any) => x.participantId === 2), participantIdentities: match.participantIdentities.filter((x: any) => x.participantId === 2) })) } });
    }
    send(res, 404, { errorCode: 'RESOURCE_NOT_FOUND' });
  }));
  const lockfile = join(dir, 'lockfile');
  writeFileSync(lockfile, `LeagueClient:1:${PORTS.league}:${password}:https`);
  return start(server as any, PORTS.league, log, { state, lockfile });
}

/** A well-formed minisign signature made with a key that is not ours (src-tauri/tests/vision uses the same kind). */
const FAKE_SIGNATURE = readFileSync(new URL('../../src-tauri/tests/vision/module.zip.sig', import.meta.url), 'utf8').trim();

// ------------------------------------------------------------------ Riot (behind the test server)

/** http://127.0.0.1:8011/<host>/<path>: what scripts/e2e/server.py asks instead of api.riotgames.com. */
export async function riot(): Promise<Fake & { state: { down: boolean; update: string | null } }> {
  const log: string[] = [];
  const state: { down: boolean; update: string | null } = { down: false, update: null };
  const server = http(guard(async (req, res) => {
    const p = decodeURIComponent(new URL(req.url!, 'http://x').pathname).replace(/^\/[^/]+/, '');
    log.push(p);
    // Updates for the test build: a new version whose file is not signed by us (the app must refuse it).
    if (p === '/latest.json') return state.update ? send(res, 200, { version: state.update, notes: 'E2E notes', pub_date: '2026-12-24T00:00:00Z', platforms: { 'windows-x86_64': { signature: FAKE_SIGNATURE, url: `http://127.0.0.1:${PORTS.riot}/updates/setup.exe` } } }) : send(res, 204);
    if (p === '/setup.exe') { res.writeHead(200, { 'content-type': 'application/octet-stream' }); res.end(Buffer.from('not an installer')); return; }
    if (state.down) return send(res, 503, {});
    if (p.startsWith('/riot/account/v1/accounts/by-riot-id/')) return p.toLowerCase().endsWith(`/${ME.gameName}/${ME.tagLine}`.toLowerCase()) ? send(res, 200, ME) : send(res, 404, {});
    if (p.startsWith('/riot/account/v1/region/')) return send(res, 200, { puuid: ME.puuid, region: 'euw1' });
    if (p.startsWith('/lol/summoner/v4/')) return send(res, 200, { puuid: ME.puuid, profileIconId: 29, summonerLevel: 120 });
    if (p.startsWith('/lol/league/v4/')) return send(res, 200, [{ queueType: 'RANKED_SOLO_5x5', tier: 'GOLD', rank: 'II', leaguePoints: 45, wins: 61, losses: 58 }]);
    if (p.startsWith('/tft/match/v1/matches/by-puuid/')) return send(res, 200, TFT_PLACES.map((_, i) => tftMatch(i).metadata.match_id));
    const tft = p.match(/^\/tft\/match\/v1\/matches\/(EUN1_\d+)$/);
    if (tft) { const m = TFT_PLACES.map((_, i) => tftMatch(i)).find((x) => x.metadata.match_id === tft[1]); return m ? send(res, 200, m) : send(res, 404, {}); }
    if (/^\/lol\/match\/v5\/matches\/by-puuid\//.test(p)) return send(res, 200, league.map((m) => `EUW1_${m.match.gameId}`));
    const lol = p.match(/^\/lol\/match\/v5\/matches\/EUW1_(\d+)(\/timeline)?$/);
    if (lol) {
      const i = league.findIndex((m) => m.match.gameId === Number(lol[1]));
      if (i < 0) return send(res, 404, {});
      const { match, timeline } = riotMatch(script(i));
      match.info.participants[1].puuid = ME.puuid;
      return send(res, 200, lol[2] ? { info: timeline } : { metadata: { matchId: `EUW1_${lol[1]}` }, ...match });
    }
    send(res, 404, {});
  }));
  return start(server, PORTS.riot, log, { state });
}

// ------------------------------------------------------------------ Supabase

export interface Account { id: string; email: string; password: string }
export const account = (name: string): Account => ({ id: randomUUID(), email: `${name}@riftsense.test`, password: `e2e-${randomUUID()}` });

export function token(a: Account, seconds = 3600): string {
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const head = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: a.id, email: a.email, aud: 'authenticated', role: 'authenticated', iat: now, exp: now + seconds })}`;
  return `${head}.${createHmac('sha256', SECRET).update(head).digest('base64url')}`;
}

export async function supabase(dir: string, accounts: Account[]): Promise<Fake & { tables: Record<string, any[]>; state: { down: boolean } }> {
  const log: string[] = [];
  const state = { down: false };
  const tables: Record<string, any[]> = { profiles: [], user_profiles: [], user_flags: [], founder_claims: [] };
  const user = (a: Account) => ({ id: a.id, aud: 'authenticated', role: 'authenticated', email: a.email, email_confirmed_at: '2026-12-01T00:00:00Z', app_metadata: { provider: 'email' }, user_metadata: {}, identities: [], created_at: '2026-12-01T00:00:00Z' });
  const session = (a: Account) => ({ access_token: token(a), token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: a.id, user: user(a) });
  const who = (req: IncomingMessage) => {
    try { return accounts.find((a) => a.id === JSON.parse(Buffer.from(req.headers.authorization!.split('.')[1]!, 'base64url').toString()).sub) ?? null; } catch { return null; }
  };
  const server = https(certificate(dir), guard(async (req, res) => {
    if (req.method === 'OPTIONS') return send(res, 204);
    const u = new URL(req.url!, 'https://x');
    log.push(`${req.method} ${u.pathname}`);
    if (state.down) return send(res, 503, { message: 'down' });
    if (u.pathname === '/auth/v1/token') {
      const b = await body(req);
      const a = u.searchParams.get('grant_type') === 'refresh_token' ? accounts.find((x) => x.id === b.refresh_token) : accounts.find((x) => x.email === b.email && x.password === b.password);
      return a ? send(res, 200, session(a)) : send(res, 400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
    }
    const me = who(req);
    if (u.pathname === '/auth/v1/logout') return send(res, 204);
    if (u.pathname === '/auth/v1/user') return me ? send(res, 200, user(me)) : send(res, 401, { msg: 'no user' });
    const table = u.pathname.match(/^\/rest\/v1\/(\w+)$/)?.[1];
    if (table) {
      const rows = tables[table];
      if (!rows) return send(res, 404, { code: 'PGRST205', message: `no table ${table}` });
      // Row level security: only the own row.
      const mine = me ? rows.filter((r) => (r.id ?? r.user_id) === me.id) : [];
      const one = (req.headers.accept ?? '').includes('pgrst.object');
      const out = (r: any[]) => (one ? (r[0] ? send(res, 200, r[0]) : send(res, 406, { code: 'PGRST116', message: '0 rows' })) : send(res, 200, r));
      if (req.method === 'GET') return out(mine);
      const b = await body(req);
      if (req.method === 'PATCH') { mine.forEach((r) => Object.assign(r, b)); return out(mine); }
      if (req.method === 'POST') {
        const row = Array.isArray(b) ? b[0] : b;
        if (!me || (row.id ?? row.user_id) !== me.id) return send(res, 403, { code: '42501', message: 'row-level security' });
        if (mine[0]) Object.assign(mine[0], row); else rows.push(row);
        return out([mine[0] ?? row]);
      }
    }
    send(res, 404, { message: 'not found' });
  }));
  return start(server as any, PORTS.supabase, log, { tables, state });
}
