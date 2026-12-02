import { invoke } from '@tauri-apps/api/core';
import { getDDragonState } from '../services/ddragon';
import { fetchOpggBuild } from '../services/opgg';
import type { ChampSelectSession } from '../types/lcu';
import type { LivePlayer } from '../types/live';
import type { AdviceLine, PlayerScout, Position, ScoutBadge, ScoutingReport } from './api';

/**
 * Pre-Game Scouting computed ON THIS PC, from the League client itself (LCU), so it works in the
 * installed app with no RiftSense server and no Riot API key:
 *  - who plays: /lol-gameflow/v1/session (loading screen: both teams), champion select seats, or
 *    the Live Client player list (riot ids -> puuid through /lol-summoner/v1/alias/lookup);
 *  - rank + LP + season wins/losses: /lol-ranked/v1/ranked-stats/{puuid};
 *  - last 20 games (winrate / KDA / games on the current champion, streak, main role):
 *    /lol-match-history/v1/products/lol/{puuid}/matches;
 *  - the direct lane matchup: OP.GG Emerald+ win rate of your champion vs the enemy laner.
 * Same report shape as the backend version, so the Live Draft panel and the overlay show it as is.
 */

/* eslint-disable @typescript-eslint/no-explicit-any */
type Json = any;

const read = (path: string): Promise<Json | null> => invoke<Json>('lcu_read', { path }).catch(() => null);

const POSITIONS: Position[] = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
const POS_LABEL: Record<Position, string> = { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'mid', BOTTOM: 'bot', UTILITY: 'support' };
const TIERS = ['IRON', 'BRONZE', 'SILVER', 'GOLD', 'PLATINUM', 'EMERALD', 'DIAMOND', 'MASTER', 'GRANDMASTER', 'CHALLENGER'];
const SR_QUEUES = new Set([400, 420, 430, 440, 490, 700]);
const SMITE = 11;

const asPos = (v: unknown): Position | null => {
  const s = String(v ?? '').toUpperCase();
  if (s === 'MID') return 'MIDDLE';
  if (s === 'ADC' || s === 'BOT') return 'BOTTOM';
  if (s === 'SUPPORT') return 'UTILITY';
  return (POSITIONS as string[]).includes(s) ? (s as Position) : null;
};

interface Seat {
  team: 'ally' | 'enemy';
  isMe: boolean;
  puuid: string | null;
  riotId: string | null;
  championId: number | null;
  position: Position | null;
  positionSource: PlayerScout['position_source'];
  spells: number[];
}

const champName = (id: number | null) => (id ? (getDDragonState().data?.champions[id]?.name ?? null) : null);
function champIdByName(name: string): number | null {
  const data = getDDragonState().data;
  if (!data) return null;
  const n = name.toLowerCase();
  for (const [key, c] of Object.entries(data.champions)) if (c.name.toLowerCase() === n || c.id.toLowerCase() === n) return Number(key);
  return null;
}

// ------------------------------------------------------------------------- seats

/** Loading screen: both teams from the gameflow session. */
async function seatsFromGameflow(myPuuid: string | null): Promise<{ seats: Seat[]; gameId: number | null } | null> {
  const s = await read('/lol-gameflow/v1/session');
  const gd = s?.gameData;
  const one: Json[] = Array.isArray(gd?.teamOne) ? gd.teamOne : [];
  const two: Json[] = Array.isArray(gd?.teamTwo) ? gd.teamTwo : [];
  if (!one.length && !two.length) return null;
  const sel: Json[] = Array.isArray(gd?.playerChampionSelections) ? gd.playerChampionSelections : [];
  const selOf = (p: Json) => sel.find((x) => (x.puuid && x.puuid === p.puuid) || (x.summonerInternalName && x.summonerInternalName === p.summonerInternalName));
  const mineIsOne = myPuuid ? one.some((p) => p.puuid === myPuuid) : true;
  const seat = (team: 'ally' | 'enemy') => (p: Json): Seat => {
    const c = selOf(p);
    const name = p.gameName ? `${p.gameName}#${p.tagLine ?? ''}` : p.riotIdGameName ? `${p.riotIdGameName}#${p.riotIdTagLine ?? ''}` : p.summonerName || null;
    const spells = [Number(c?.spell1Id ?? 0), Number(c?.spell2Id ?? 0)].filter(Boolean);
    const assigned = asPos(p.selectedPosition);
    return {
      team,
      isMe: Boolean(myPuuid && p.puuid === myPuuid),
      puuid: p.puuid || null,
      riotId: name,
      championId: Number(p.championId || c?.championId || 0) || null,
      position: assigned ?? (spells.includes(SMITE) ? 'JUNGLE' : null),
      positionSource: assigned ? 'assigned' : spells.includes(SMITE) ? 'smite' : null,
      spells,
    };
  };
  const allies = (mineIsOne ? one : two).map(seat('ally'));
  const enemies = (mineIsOne ? two : one).map(seat('enemy'));
  return { seats: [...allies, ...enemies], gameId: Number(gd?.gameId) || null };
}

/** Champion select: your team with names, enemies usually champions only (Riot hides them). */
function seatsFromChampSelect(cs: ChampSelectSession): Seat[] {
  // A player whose name Riot hides (Ranked Solo/Duo champion select) is never looked up: no puuid,
  // no stats, only champion + position. Their card fills in on the loading screen, where names are public.
  const seat = (team: 'ally' | 'enemy') => (p: ChampSelectSession['myTeam'][number]): Seat => ({
    team,
    isMe: p.isLocal,
    puuid: p.isLocal || p.gameName ? p.puuid || null : null,
    riotId: p.gameName ? `${p.gameName}#${p.tagLine}` : null,
    championId: p.championId || p.hoveredChampionId || null,
    position: asPos(p.assignedPosition),
    positionSource: asPos(p.assignedPosition) ? 'assigned' : null,
    spells: [p.spell1Id, p.spell2Id].filter(Boolean),
  });
  return [...cs.myTeam.map(seat('ally')), ...cs.theirTeam.map(seat('enemy'))];
}

/** URL component the Rust read whitelist accepts (it allows only [A-Za-z0-9/-_?=&%#.]). */
const enc = (s: string) => encodeURIComponent(s).replace(/[!'()*~]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** "Name#TAG" -> puuid through the client (alias lookup). */
async function puuidOf(riotId: string): Promise<string | null> {
  const [gameName, tagLine] = riotId.split('#');
  if (!gameName || !tagLine) return null;
  const alias = await read(`/lol-summoner/v1/alias/lookup?gameName=${enc(gameName)}&tagLine=${enc(tagLine)}`);
  return typeof alias?.puuid === 'string' && alias.puuid ? alias.puuid : null;
}

/** puuid -> "Name#TAG" through the client (the loading screen often sends the puuid only). */
async function riotIdOf(puuid: string): Promise<string | null> {
  const s = await read(`/lol-summoner/v2/summoners/puuid/${enc(puuid)}`);
  return s?.gameName ? `${s.gameName}#${s.tagLine ?? ''}` : null;
}

/**
 * Fill in what the loading screen didn't give: real names (puuid -> Riot id), and from the Live
 * Client list (as soon as the game has loaded) the names and puuids of players still unknown,
 * matched by champion. Never invents anything: an unmatched seat stays as it is.
 */
async function completeSeats(seats: Seat[], livePlayers: LivePlayer[] | null): Promise<Seat[]> {
  const live = (livePlayers ?? []).map((p) => ({ p, id: champIdByName(p.championName) }));
  return Promise.all(
    seats.map(async (s) => {
      let { riotId, puuid } = s;
      if (!riotId && s.championId) riotId = live.find((x) => x.id === s.championId && x.p.riotId)?.p.riotId ?? null;
      if (!riotId && puuid) riotId = await riotIdOf(puuid);
      if (!puuid && riotId) puuid = await puuidOf(riotId);
      return { ...s, riotId, puuid };
    }),
  );
}

/** In game (Live Client player list): riot ids, then puuids through the client. */
async function seatsFromLive(players: LivePlayer[], myRiotId: string | null): Promise<Seat[]> {
  const me = players.find((p) => p.riotId === myRiotId);
  const myTeam = me?.team ?? 'ORDER';
  return Promise.all(
    players.map(async (p): Promise<Seat> => {
      const alias = p.riotId ? { puuid: await puuidOf(p.riotId) } : null;
      return {
        team: p.team === myTeam ? 'ally' : 'enemy',
        isMe: p.riotId === myRiotId,
        puuid: alias?.puuid ?? null,
        riotId: p.riotId || null,
        championId: champIdByName(p.championName),
        position: asPos(p.position),
        positionSource: asPos(p.position) ? 'assigned' : null,
        spells: [],
      };
    }),
  );
}

// ------------------------------------------------------------------------- stats

function roleOfGame(p: Json): Position | null {
  const lane = String(p?.timeline?.lane ?? '').toUpperCase();
  const role = String(p?.timeline?.role ?? '').toUpperCase();
  if (lane === 'JUNGLE') return 'JUNGLE';
  if (lane === 'TOP') return 'TOP';
  if (lane === 'MIDDLE' || lane === 'MID') return 'MIDDLE';
  if (lane === 'BOTTOM' || lane === 'BOT') return role === 'DUO_SUPPORT' ? 'UTILITY' : 'BOTTOM';
  return null;
}

/**
 * Ranked + match history per puuid, cached for 10 minutes: the loading screen retries every 10 s
 * until all 10 names are known, and must not re-download 10 histories every time.
 */
const dataCache = new Map<string, { at: number; job: Promise<{ ranked: Json | null; history: Json | null }> }>();
function playerData(puuid: string): Promise<{ ranked: Json | null; history: Json | null }> {
  const hit = dataCache.get(puuid);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.job;
  const job = Promise.all([
    read(`/lol-ranked/v1/ranked-stats/${enc(puuid)}`),
    read(`/lol-match-history/v1/products/lol/${enc(puuid)}/matches?begIndex=0&endIndex=19`),
  ]).then(([ranked, history]) => ({ ranked, history }));
  dataCache.set(puuid, { at: Date.now(), job });
  // A failed read is retried next time instead of being cached.
  void job.then((d) => !d.history && dataCache.delete(puuid));
  return job;
}

/** puuid -> game ids of the last 10 games (filled by `scout`). */
const recentGameIds = new Map<string, number[]>();

const PREMADE_LABEL: Record<number, string> = { 2: 'Premade Duo', 3: 'Premade Trio', 4: 'Premade 4', 5: 'Premade 5' };

/**
 * Premade groups: two players of the SAME team who shared at least 2 of their last 10 games
 * played them together (solo queue can't put the same strangers together twice in a row).
 * Groups are merged (A+B and B+C = trio). Adds a "Premade Duo / Trio" badge to each member.
 */
function markPremades(team: { p: PlayerScout; puuid: string | null }[]): void {
  const n = team.length;
  const parent = team.map((_, i) => i);
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i]!)));
  for (let i = 0; i < n; i++) {
    const a = team[i]!.puuid ? new Set(recentGameIds.get(team[i]!.puuid!) ?? []) : null;
    if (!a?.size) continue;
    for (let j = i + 1; j < n; j++) {
      const b = team[j]!.puuid ? recentGameIds.get(team[j]!.puuid!) ?? [] : [];
      if (b.filter((id) => a.has(id)).length >= 2) parent[root(j)] = root(i);
    }
  }
  const size = new Map<number, number>();
  for (let i = 0; i < n; i++) size.set(root(i), (size.get(root(i)) ?? 0) + 1);
  for (let i = 0; i < n; i++) {
    const s = size.get(root(i)) ?? 1;
    if (s >= 2) team[i]!.p.badges.unshift({ id: 'premade', label: PREMADE_LABEL[s] ?? `Premade ${s}`, tone: 'info' });
  }
}

async function scout(seat: Seat): Promise<PlayerScout> {
  const champion = champName(seat.championId);
  const base: PlayerScout = {
    riot_id: seat.riotId,
    team: seat.team,
    is_me: seat.isMe,
    champion,
    champion_id: seat.championId,
    position: seat.position,
    position_source: seat.positionSource,
    tier: null,
    division: null,
    lp: null,
    rank: null,
    wins: null,
    losses: null,
    winrate: null,
    hot_streak: false,
    mastery_points: null,
    mastery_level: null,
    champion_games: 0,
    champion_wins: 0,
    champion_winrate: null,
    champion_kda: null,
    recent_games: 0,
    recent_wins: 0,
    recent_kda: null,
    streak: 0,
    main_role: null,
    role_share: null,
    badges: [],
    threat: 50,
    gank_profile: null,
  };
  if (!seat.puuid) return base;

  const { ranked, history } = await playerData(seat.puuid);
  // Last 10 games (any queue) for the premade check: players who keep sharing games queue together.
  const allGames: Json[] = [...(history?.games?.games ?? [])].sort((a, b) => Number(b.gameCreation ?? 0) - Number(a.gameCreation ?? 0));
  recentGameIds.set(seat.puuid, allGames.slice(0, 10).map((g) => Number(g.gameId)).filter(Boolean));
  const solo = ranked?.queueMap?.RANKED_SOLO_5x5 ?? (Array.isArray(ranked?.queues) ? ranked.queues.find((q: Json) => q.queueType === 'RANKED_SOLO_5x5') : null);
  if (solo && solo.tier && solo.tier !== 'NONE' && solo.tier !== '') {
    base.tier = String(solo.tier).toUpperCase();
    base.division = solo.division && solo.division !== 'NA' ? String(solo.division) : null;
    base.lp = Number(solo.leaguePoints ?? 0);
    base.wins = Number(solo.wins ?? 0);
    base.losses = Number(solo.losses ?? 0);
    base.winrate = base.wins + base.losses > 0 ? base.wins / (base.wins + base.losses) : null;
    base.rank = `${base.tier}${base.division ? ` ${base.division}` : ''}`;
  }

  const games: Json[] = (history?.games?.games ?? []).filter((g: Json) => SR_QUEUES.has(Number(g.queueId)));
  games.sort((a, b) => Number(b.gameCreation ?? 0) - Number(a.gameCreation ?? 0));
  let k = 0, d = 0, a = 0, ck = 0, cd = 0, ca = 0;
  const roles: Partial<Record<Position, number>> = {};
  let streak = 0;
  let streakOpen = true;
  for (const g of games) {
    const p = (g.participants ?? [])[0];
    if (!p?.stats) continue;
    const win = Boolean(p.stats.win);
    base.recent_games += 1;
    if (win) base.recent_wins += 1;
    k += Number(p.stats.kills ?? 0);
    d += Number(p.stats.deaths ?? 0);
    a += Number(p.stats.assists ?? 0);
    if (streakOpen) {
      if (streak === 0) streak = win ? 1 : -1;
      else if ((streak > 0) === win) streak += win ? 1 : -1;
      else streakOpen = false;
    }
    const r = roleOfGame(p);
    if (r) roles[r] = (roles[r] ?? 0) + 1;
    if (seat.championId && Number(p.championId) === seat.championId) {
      base.champion_games += 1;
      if (win) base.champion_wins += 1;
      ck += Number(p.stats.kills ?? 0);
      cd += Number(p.stats.deaths ?? 0);
      ca += Number(p.stats.assists ?? 0);
    }
  }
  base.streak = streak;
  base.recent_kda = base.recent_games ? (k + a) / Math.max(1, d) : null;
  if (base.champion_games) {
    base.champion_winrate = base.champion_wins / base.champion_games;
    base.champion_kda = (ck + ca) / Math.max(1, cd);
  }
  const main = (Object.entries(roles) as [Position, number][]).sort((x, y) => y[1] - x[1])[0];
  if (main) base.main_role = main[0];
  if (!base.position && main && main[1] >= 3) {
    base.position = main[0];
    base.position_source = 'history';
  }
  const tagged = Object.values(roles).reduce((n, x) => n + (x ?? 0), 0);
  if (base.position && tagged) base.role_share = (roles[base.position] ?? 0) / tagged;
  base.badges = badges(base);
  return base;
}

function badges(p: PlayerScout): ScoutBadge[] {
  const b: ScoutBadge[] = [];
  const rg = p.recent_games;
  const cg = p.champion_games;
  if (p.champion && rg >= 5 && cg / rg >= 0.6) b.push({ id: 'otp', label: `OTP ${p.champion}`, tone: 'threat' });
  if (p.streak >= 3) b.push({ id: 'win_streak', label: p.streak < 5 ? `${p.streak} pobjede zaredom` : `${p.streak} pobjeda zaredom`, tone: 'threat' });
  if (p.streak <= -3) b.push({ id: 'tilt', label: `Tilt · ${-p.streak} poraza zaredom`, tone: 'weak' });
  if (p.position && rg >= 5 && p.role_share != null) {
    if ((p.position_source === 'assigned' || p.position_source === 'smite') ? p.role_share < 0.2 : rg >= 8 && p.role_share < 0.1) {
      b.push({ id: 'autofill', label: `Autofill ${POS_LABEL[p.position]}`, tone: 'weak' });
    }
  }
  const kda = cg >= 3 ? p.champion_kda : rg >= 5 ? p.recent_kda : null;
  if (kda != null && kda >= 4) b.push({ id: 'carry', label: `Carry · KDA ${kda.toFixed(1)}`, tone: 'threat' });
  if (p.champion && rg >= 5 && cg === 0) b.push({ id: 'first_time', label: `Prvi put na ${p.champion}`, tone: 'weak' });
  return b;
}

function threat(p: PlayerScout, avgTier: number | null): number {
  let s = 50;
  if (p.winrate != null && (p.wins ?? 0) + (p.losses ?? 0) >= 20) s += (p.winrate - 0.5) * 60;
  if (p.champion_winrate != null && p.champion_games >= 3) s += (p.champion_winrate - 0.5) * 40;
  if (p.tier && avgTier != null) s += (TIERS.indexOf(p.tier) - avgTier) * 5;
  const w: Record<ScoutBadge['id'], number> = { otp: 10, carry: 8, win_streak: 6, tilt: -10, autofill: -12, first_time: -12, premade: 4 };
  for (const x of p.badges) s += w[x.id];
  return Math.max(0, Math.min(100, Math.round(s)));
}

// ------------------------------------------------------------------------- advice

const nameOf = (p: PlayerScout) => (p.riot_id || p.champion || '?').split('#')[0]!;
const who = (p: PlayerScout) => (p.champion ? `${nameOf(p)} (${p.champion})` : nameOf(p));
function reasons(p: PlayerScout): string {
  const parts = p.badges.map((b) => b.label);
  if (p.champion_winrate != null && p.champion_games >= 3) parts.push(`${Math.round(p.champion_winrate * 100)}% na ${p.champion} (${p.champion_games} partija)`);
  else if (p.winrate != null && (p.wins ?? 0) + (p.losses ?? 0) >= 20) parts.push(`${Math.round(p.winrate * 100)}% winrate`);
  if (p.rank) parts.push(p.rank.charAt(0) + p.rank.slice(1).toLowerCase());
  return parts.slice(0, 3).join(', ') || 'bez posebnih podataka';
}

async function advice(me: PlayerScout | undefined, allies: PlayerScout[], enemies: PlayerScout[]): Promise<AdviceLine[]> {
  const out: AdviceLine[] = [];
  const has = (p: PlayerScout, ...ids: ScoutBadge['id'][]) => p.badges.some((b) => ids.includes(b.id));
  const known = enemies.filter((e) => e.champion || e.riot_id);
  const laneOpp = me?.position ? known.find((e) => e.position === me.position) : undefined;

  if (laneOpp && me) {
    // Direct champion matchup from real games (your champion vs theirs, same role).
    let matchup = '';
    if (me.champion_id && laneOpp.champion_id) {
      const stats = await fetchOpggBuild(me.champion_id, me.position).catch(() => null);
      const m = stats?.matchups.find((x) => x.championKey === laneOpp.champion_id);
      if (m && m.games >= 20) {
        const wr = Math.round(m.winRate * 1000) / 10;
        matchup = `${me.champion} protiv ${laneOpp.champion}: ${wr}% pobjeda u ${m.games.toLocaleString('en-US')} Emerald+ partija (OP.GG). ${wr >= 52 ? 'Matchup ti ide u korist: traži rane trejdove.' : wr <= 48 ? 'Težak matchup: igraj na farmu do prvog itema i čekaj junglera.' : 'Izjednačen matchup: odlučuju cooldown-i i jungle pritisak.'} `;
      }
    }
    let t: string;
    if (has(laneOpp, 'otp')) t = `${who(laneOpp)} je OTP (${laneOpp.champion_games}/${laneOpp.recent_games} zadnjih partija). Ne forsiraj rane trejdove.`;
    else if (has(laneOpp, 'tilt', 'autofill', 'first_time')) t = `${who(laneOpp)}: ${reasons(laneOpp)}. Kazni ga rano i traži prvi kill do 6. nivoa.`;
    else if (laneOpp.champion_winrate != null && laneOpp.champion_games >= 3) {
      const wr = Math.round(laneOpp.champion_winrate * 100);
      t = `${who(laneOpp)} ima ${wr}% u zadnjih ${laneOpp.champion_games} partija na njemu. ${wr >= 55 ? 'Igraj sigurno do prvog itema.' : 'Možeš igrati agresivno u ranim trejdovima.'}`;
    } else t = `${who(laneOpp)}: ${reasons(laneOpp)}. Trejduj kad potroši glavni spell.`;
    out.push({ kind: 'lane', title: `Tvoj lane: ${laneOpp.champion ?? nameOf(laneOpp)}`, text: (matchup + t).slice(0, 320), target: nameOf(laneOpp) });
  }

  const ranked = [...known].sort((a, b) => b.threat - a.threat);
  const top = ranked[0];
  if (top && top.threat >= 55) {
    out.push({ kind: 'watch', title: `Pazi na ${nameOf(top)}`, text: `Najopasniji kod protivnika: ${who(top)} – ${reasons(top)}. Ne daj mu rane killove i fokusiraj ga u teamfightu.`, target: nameOf(top) });
  }
  const weak = ranked[ranked.length - 1];
  if (weak && weak !== top && weak.threat <= 48) {
    out.push({ kind: 'weak_link', title: `Slaba karika: ${nameOf(weak)}`, text: `${who(weak)} – ${reasons(weak)}. Tu je najlakši prolaz: igraj sa junglerom na ${weak.position ? POS_LABEL[weak.position] : 'njegovu'} stranu.`, target: nameOf(weak) });
  }
  const jg = known.find((e) => e.position === 'JUNGLE');
  out.push(
    jg
      ? { kind: 'jungle', title: `Prati ${jg.champion ?? nameOf(jg)}`, text: `${who(jg)}: ${reasons(jg)}. Prvi gank obično stiže oko 3:00 – ward na rijeku do 2:45.`, target: nameOf(jg) }
      : { kind: 'jungle', title: 'Prati junglera', text: 'Ako ne vidiš protivničkog junglera 30 sekundi, igraj kao da je kod tebe. Ward na rijeku do 2:45.', target: null },
  );
  const weakAlly = allies.find((x) => !x.is_me && has(x, 'autofill', 'tilt', 'first_time'));
  if (weakAlly) out.push({ kind: 'ally', title: `Saigrač: ${nameOf(weakAlly)}`, text: `${who(weakAlly)} – ${reasons(weakAlly)}. Ne oslanjaj se rano na tu stranu mape.`, target: nameOf(weakAlly) });
  return out.slice(0, 5);
}

// ------------------------------------------------------------------------- report

async function report(phase: ScoutingReport['phase'], seats: Seat[], gameId: number | null): Promise<ScoutingReport | null> {
  if (!seats.length) return null;
  // A few players at a time: the client answers match history slowly.
  const out: PlayerScout[] = new Array(seats.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: 3 }, async () => {
      while (next < seats.length) {
        const i = next++;
        out[i] = await scout(seats[i]!);
      }
    }),
  );
  for (const team of ['ally', 'enemy'] as const) {
    markPremades(out.map((p, i) => ({ p, puuid: seats[i]!.puuid })).filter((x) => x.p.team === team));
  }
  const tiers = out.map((p) => (p.tier ? TIERS.indexOf(p.tier) : -1)).filter((x) => x >= 0);
  const avg = tiers.length ? tiers.reduce((a, b) => a + b, 0) / tiers.length : null;
  for (const p of out) p.threat = threat(p, avg);
  const order = (p: PlayerScout) => (p.position ? POSITIONS.indexOf(p.position) : 9);
  const my = out.filter((p) => p.team === 'ally').sort((a, b) => order(a) - order(b));
  const enemy = out.filter((p) => p.team === 'enemy').sort((a, b) => order(a) - order(b));
  const me = my.find((p) => p.is_me);
  // Loading screen: a player the client gave no id for has no stats (shown as "dio podataka nedostaje").
  const missing = phase === 'loading' ? seats.filter((x) => !x.puuid || !x.riotId).length : 0;
  return {
    phase,
    game_id: gameId,
    champion: me?.champion ?? '',
    my_team: my,
    enemy_team: enemy,
    advice: await advice(me, my, enemy),
    advice_source: 'rules',
    tips: [],
    partial: missing > 0,
  };
}

/** Loading screen / in game: both teams. Null when the client doesn't list the players yet. */
export async function localLoadingReport(myPuuid: string | null, myRiotId: string | null, livePlayers: LivePlayer[] | null): Promise<ScoutingReport | null> {
  const gf = await seatsFromGameflow(myPuuid);
  let seats = gf?.seats ?? [];
  // The gameflow session may not name the enemies: the Live Client list does, once the game runs.
  if (seats.filter((s) => s.team === 'enemy' && (s.puuid || s.riotId)).length < 1 && livePlayers?.length) seats = await seatsFromLive(livePlayers, myRiotId);
  if (!seats.length) return null;
  // Real names instead of "hidden": puuid -> Riot id, and the Live Client list once the game runs.
  seats = await completeSeats(seats, livePlayers);
  return report('loading', seats, gf?.gameId ?? null);
}

/** Champion select: your team (with names) and the enemy champions. */
export function localLobbyReport(cs: ChampSelectSession): Promise<ScoutingReport | null> {
  return report('champ_select', seatsFromChampSelect(cs), null);
}
