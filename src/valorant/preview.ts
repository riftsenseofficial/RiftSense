import { AGENTS, AGENT_BY_ID } from './catalog/agents';
import { ACTS, MAPS, RANK_TIERS, WEAPONS } from './catalog/world';
import type {
  AgentPerformance,
  AgentStat,
  AgentStatsResult,
  LeaderboardEntry,
  LeaderboardResult,
  MapPerformance,
  MatchSummary,
  PlayerProfile,
  QueueMode,
  RankFilter,
  RankTier,
  Region,
  ValRole,
  WeaponPerformance,
} from './types';

/**
 * Built-in preview data of the VALORANT module: realistic, stable numbers (the same filter always
 * gives the same table) generated from a seed, so every screen is complete before the VALORANT
 * production API key is connected. The backend serves the same shapes from
 * backend/app/services/valorant.py; once it reports `source: "riot"`, the service uses it instead.
 */

// ---------- seeded random ----------
function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
export function rng(seed: string) {
  let t = hash(seed) || 1;
  const next = () => {
    t = (t + 0x6d2b79f5) | 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (lo: number, hi: number) => lo + (hi - lo) * next(),
    int: (lo: number, hi: number) => Math.floor(lo + (hi - lo + 1) * next()),
    pick: <T,>(arr: readonly T[]) => arr[Math.floor(next() * arr.length)],
    weighted: <T,>(items: readonly T[], weight: (x: T) => number) => {
      const total = items.reduce((s, x) => s + weight(x), 0);
      let r = next() * total;
      for (const x of items) {
        r -= weight(x);
        if (r <= 0) return x;
      }
      return items[items.length - 1];
    },
  };
}
const round = (v: number, d = 1) => Math.round(v * 10 ** d) / 10 ** d;

// ---------- agent meta ----------
/** [pick weight, base win %] per agent: the shape of a typical ranked act. */
const BASE: Record<string, [number, number]> = {
  jett: [14, 49.6], reyna: [10, 48.9], raze: [9, 50.1], phoenix: [4, 49.2], yoru: [3, 48.7], neon: [5, 49.5], iso: [3, 48.5], waylay: [4, 49.1],
  sova: [12, 50.4], breach: [4, 50.8], skye: [7, 50.2], kayo: [6, 50.6], fade: [8, 50.0], gekko: [6, 50.9], tejo: [6, 50.7],
  omen: [14, 50.3], brimstone: [5, 51.1], viper: [8, 50.5], astra: [3, 49.4], harbor: [2, 49.0], clove: [9, 50.2],
  sage: [8, 50.8], killjoy: [9, 50.9], cypher: [6, 50.1], chamber: [3, 49.3], deadlock: [2, 49.6], vyse: [7, 51.2], veto: [4, 50.4],
};
const ROLE_LINE: Record<ValRole, { score: number; dmg: number; hs: number; kd: number }> = {
  Duelist: { score: 248, dmg: 162, hs: 24, kd: 1.1 },
  Initiator: { score: 214, dmg: 140, hs: 22, kd: 1.01 },
  Controller: { score: 202, dmg: 133, hs: 21, kd: 0.96 },
  Sentinel: { score: 208, dmg: 136, hs: 22, kd: 0.99 },
};
/** Agents that shine on a map (pick and win boost). */
const MAP_FIT: Record<string, string[]> = {
  ascent: ['sova', 'killjoy', 'omen', 'jett', 'kayo'],
  haven: ['sova', 'breach', 'killjoy', 'jett', 'omen'],
  bind: ['brimstone', 'viper', 'raze', 'skye', 'cypher'],
  split: ['raze', 'omen', 'sage', 'cypher', 'skye'],
  breeze: ['viper', 'sova', 'chamber', 'jett', 'kayo'],
  icebox: ['viper', 'sova', 'killjoy', 'sage', 'jett'],
  lotus: ['fade', 'omen', 'viper', 'raze', 'killjoy'],
  sunset: ['omen', 'cypher', 'neon', 'gekko', 'breach'],
  pearl: ['astra', 'fade', 'killjoy', 'jett', 'harbor'],
  fracture: ['brimstone', 'breach', 'neon', 'fade', 'chamber'],
  abyss: ['omen', 'sova', 'jett', 'vyse', 'tejo'],
  corrode: ['clove', 'waylay', 'tejo', 'vyse', 'sova'],
};
/** Higher ranks lean to precise duelists and setup-heavy kits; lower ranks to simple ones. */
const HIGH_ELO = new Set(['jett', 'omen', 'sova', 'viper', 'fade', 'chamber', 'astra', 'yoru', 'neon']);
const LOW_ELO = new Set(['reyna', 'phoenix', 'sage', 'brimstone', 'gekko', 'clove', 'iso']);

function rankLevel(rank: RankFilter): number {
  if (rank === 'all') return 0.5;
  if (rank === 'immortal+') return 1;
  return RANK_TIERS.indexOf(rank) / (RANK_TIERS.length - 1);
}

function tierOf(score: number): AgentStat['tier'] {
  return score >= 0.78 ? 'S' : score >= 0.58 ? 'A' : score >= 0.38 ? 'B' : score >= 0.2 ? 'C' : 'D';
}

export function previewAgentStats(rank: RankFilter, map: string | 'all'): AgentStatsResult {
  const r = rng(`agents:${rank}:${map}`);
  const lvl = rankLevel(rank);
  const fit = map === 'all' ? [] : MAP_FIT[map] ?? [];
  const raw = AGENTS.map((ag) => {
    const [w, win] = BASE[ag.id] ?? [4, 50];
    const elo = HIGH_ELO.has(ag.id) ? 0.6 + lvl * 0.8 : LOW_ELO.has(ag.id) ? 1.4 - lvl * 0.8 : 1;
    const onMap = fit.includes(ag.id) ? 1.9 - fit.indexOf(ag.id) * 0.12 : map === 'all' ? 1 : 0.8;
    const weight = w * elo * onMap * r.range(0.85, 1.15);
    const winRate = win + (fit.includes(ag.id) ? 1.1 : 0) + (HIGH_ELO.has(ag.id) ? (lvl - 0.5) * 1.6 : 0) + r.range(-1.2, 1.2);
    return { ag, weight, winRate };
  });
  const total = raw.reduce((s, x) => s + x.weight, 0);
  const matches = Math.round((rank === 'all' ? 1_840_000 : rank === 'immortal+' ? 96_000 : 210_000) * (map === 'all' ? 1 : 0.14) * r.range(0.92, 1.08));
  const rows: AgentStat[] = raw.map(({ ag, weight, winRate }) => {
    const line = ROLE_LINE[ag.role];
    const skill = 0.9 + lvl * 0.22;
    const kd = line.kd * r.range(0.95, 1.05) * (0.97 + (winRate - 50) / 60);
    const assistsShare = ag.role === 'Initiator' ? 0.62 : ag.role === 'Controller' ? 0.55 : ag.role === 'Sentinel' ? 0.45 : 0.32;
    const pickRate = (weight / total) * 100;
    return {
      agentId: ag.id,
      pickRate: round(pickRate),
      winRate: round(winRate),
      avgScore: Math.round(line.score * r.range(0.96, 1.05) * skill),
      avgDamage: Math.round(line.dmg * r.range(0.95, 1.05) * skill),
      headshot: round(line.hs * r.range(0.92, 1.08) * (0.85 + lvl * 0.35)),
      kd: round(kd, 2),
      kda: round(kd + assistsShare * r.range(0.9, 1.1), 2),
      matches: Math.round((matches * pickRate) / 10),
      tier: 'B',
    };
  });
  // Tier: win rate counts most, pick rate a little.
  const maxPick = Math.max(...rows.map((x) => x.pickRate));
  for (const row of rows) {
    const s = Math.min(1, Math.max(0, (row.winRate - 47.5) / 5)) * 0.75 + (row.pickRate / maxPick) * 0.25;
    row.tier = tierOf(s);
  }
  rows.sort((x, y) => y.pickRate - x.pickRate);
  return { rank, map, patch: ACTS[0], matches, source: 'preview', rows };
}

// ---------- leaderboard ----------
const NAME_A = ['Night', 'Echo', 'Vanta', 'Hex', 'Cold', 'Aero', 'Rune', 'Flux', 'Nova', 'Ghost', 'Kairo', 'Lumen', 'Sable', 'Zeph', 'Onyx', 'Riven', 'Static', 'Volt', 'Mira', 'Talon', 'Juno', 'Kite', 'Sol', 'Drift'];
const NAME_B = ['fall', 'shot', 'line', 'byte', 'wave', 'peak', 'mark', 'fox', 'glass', 'core', 'hush', 'zero', 'lynx', 'tide', 'bloom', 'craft', 'arc', 'vow', 'dash', 'veil'];
const TAG: Record<Region, string[]> = {
  eu: ['EUW', 'EUNE', '0001', 'GG', 'SRB', 'DE1'],
  na: ['NA1', 'USA', '777', 'WEST', 'EAST'],
  ap: ['APAC', 'SG2', 'PH1', 'JP1', 'AU'],
  kr: ['KR1', 'KOR', '1004'],
  latam: ['LAS', 'LAN', 'MX1'],
  br: ['BR1', 'BRA', '011'],
};

export function previewLeaderboard(region: Region, act: string = ACTS[0], size = 200): LeaderboardResult {
  const r = rng(`lb:${region}:${act}`);
  const used = new Set<string>();
  const players: LeaderboardEntry[] = [];
  let rating = Math.round(r.range(1080, 1240));
  for (let i = 1; i <= size; i++) {
    let name = '';
    do {
      name = `${r.pick(NAME_A)}${r.pick(NAME_B)}${r.next() < 0.25 ? r.int(1, 99) : ''}`;
    } while (used.has(name));
    used.add(name);
    const wins = Math.round(r.range(70, 210) * (1 - i / (size * 2.2)));
    players.push({
      position: i,
      gameName: name,
      tagLine: r.pick(TAG[region]),
      rating,
      wins,
      tier: i <= Math.round(size * 0.6) ? 'Radiant' : 'Immortal',
      topAgent: r.weighted(AGENTS, (ag) => (HIGH_ELO.has(ag.id) ? 3 : 1)).id,
      winRate: round(r.range(54, 66) - i / 40),
    });
    rating -= Math.round(i < 10 ? r.range(4, 22) : r.range(1, 6));
  }
  return { region, act, source: 'preview', players };
}

// ---------- player profile ----------
const MODE_WEIGHT: Record<QueueMode, number> = { competitive: 0.62, unrated: 0.14, swiftplay: 0.1, spikerush: 0.06, deathmatch: 0.08 };
const WEAPON_SHARE: Record<string, number> = {
  vandal: 0.46, phantom: 0.16, operator: 0.06, sheriff: 0.07, spectre: 0.05, ghost: 0.05, classic: 0.03, guardian: 0.03, marshal: 0.02, outlaw: 0.015, judge: 0.015, bulldog: 0.012, stinger: 0.008, frenzy: 0.006, odin: 0.004, ares: 0.003, bucky: 0.003, shorty: 0.002, melee: 0.002,
};

/** A stable full profile for any Riot ID (name#tag), shaped like the VALORANT match history. */
export function previewProfile(gameName: string, tagLine: string, region: Region = 'eu'): PlayerProfile {
  const key = `${gameName.toLowerCase()}#${tagLine.toLowerCase()}`;
  const r = rng(`profile:${key}`);
  const skill = r.range(0.35, 0.92);
  const shuffled = [...AGENTS];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(r.next() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const mains = shuffled.slice(0, 5);
  const mainWeight = [0.38, 0.24, 0.16, 0.12, 0.1];
  const pool = MAPS.filter((m) => m.inPool || r.next() < 0.3);

  const matches: MatchSummary[] = [];
  const now = Date.now();
  let t = now - r.range(1, 5) * 3_600_000;
  for (let i = 0; i < 48; i++) {
    const mode = r.weighted(Object.keys(MODE_WEIGHT) as QueueMode[], (m) => MODE_WEIGHT[m]);
    const agent = r.weighted(mains, (ag) => mainWeight[mains.indexOf(ag)]);
    const map = r.pick(pool);
    const won = r.next() < 0.43 + skill * 0.15;
    const draw = mode === 'competitive' && r.next() < 0.03;
    const rounds = mode === 'spikerush' ? [4, r.int(0, 3)] : mode === 'swiftplay' ? [5, r.int(1, 4)] : mode === 'deathmatch' ? [0, 0] : [13, r.int(4, 11)];
    if (mode === 'competitive' && r.next() < 0.18) rounds[1] = 11; // close games
    const totalRounds = mode === 'deathmatch' ? 1 : rounds[0] + rounds[1];
    const duel = agent.role === 'Duelist' ? 1.15 : agent.role === 'Initiator' ? 1 : 0.92;
    const kills = mode === 'deathmatch' ? r.int(18, 40) : Math.max(2, Math.round(totalRounds * r.range(0.55, 1.15) * duel * (0.8 + skill * 0.5)));
    const deaths = mode === 'deathmatch' ? r.int(14, 32) : Math.max(3, Math.round(totalRounds * r.range(0.55, 0.85)));
    const assists = mode === 'deathmatch' ? 0 : Math.round(totalRounds * r.range(0.12, 0.4) * (agent.role === 'Duelist' ? 0.7 : 1.2));
    const acs = mode === 'deathmatch' ? Math.round(kills * r.range(8, 11)) : Math.round((kills / Math.max(1, totalRounds)) * 220 + r.range(25, 70));
    matches.push({
      id: `m${i}-${hash(key + i).toString(36)}`,
      playedAt: new Date(t).toISOString(),
      mode,
      mapId: map.id,
      agentId: agent.id,
      won: draw ? false : won,
      draw,
      roundsWon: draw ? 12 : won ? rounds[0] : rounds[1],
      roundsLost: draw ? 12 : won ? rounds[1] : rounds[0],
      kills,
      deaths,
      assists,
      acs,
      headshot: round(r.range(14, 30) * (0.8 + skill * 0.4)),
      adr: Math.round(acs * r.range(0.6, 0.7)),
      rrDelta: mode === 'competitive' ? (draw ? r.int(-2, 3) : won ? r.int(14, 27) : -r.int(10, 22)) : undefined,
      placement: r.int(1, 10),
    });
    // 2-6 games a session, sessions a day or two apart.
    t -= r.next() < 0.75 ? r.range(0.6, 1.1) * 3_600_000 : r.range(14, 40) * 3_600_000;
  }

  const ranked = matches.filter((m) => m.mode !== 'deathmatch');
  const sum = (f: (m: MatchSummary) => number, list = ranked) => list.reduce((s, m) => s + f(m), 0);
  const kills = sum((m) => m.kills);
  const deaths = sum((m) => m.deaths) || 1;
  const assists = sum((m) => m.assists);
  const wins = ranked.filter((m) => m.won).length;
  const roundsPlayed = sum((m) => m.roundsWon + m.roundsLost) || 1;
  const hs = round(sum((m) => m.headshot) / Math.max(1, ranked.length));

  const agents: AgentPerformance[] = mains
    .map((ag) => {
      const list = ranked.filter((m) => m.agentId === ag.id);
      if (!list.length) return null;
      const k = sum((m) => m.kills, list);
      const d = sum((m) => m.deaths, list) || 1;
      return {
        agentId: ag.id,
        matches: list.length,
        winRate: round((list.filter((m) => m.won).length / list.length) * 100),
        kd: round(k / d, 2),
        acs: Math.round(sum((m) => m.acs, list) / list.length),
        adr: Math.round(sum((m) => m.adr, list) / list.length),
        headshot: round(sum((m) => m.headshot, list) / list.length),
      };
    })
    .filter((x): x is AgentPerformance => x !== null)
    .sort((x, y) => y.matches - x.matches);

  const maps: MapPerformance[] = pool
    .map((mp) => {
      const list = ranked.filter((m) => m.mapId === mp.id);
      if (!list.length) return null;
      const w = list.filter((m) => m.won).length;
      const k = sum((m) => m.kills, list);
      const d = sum((m) => m.deaths, list) || 1;
      const wr = (w / list.length) * 100;
      return {
        mapId: mp.id,
        matches: list.length,
        wins: w,
        losses: list.length - w,
        winRate: round(wr),
        avgScore: Math.round(sum((m) => m.acs, list) / list.length),
        avgDamage: Math.round(sum((m) => m.adr, list) / list.length),
        kd: round(k / d, 2),
        attackWin: round(Math.min(80, Math.max(20, wr + r.range(-9, 7)))),
        defenseWin: round(Math.min(80, Math.max(20, wr + r.range(-6, 9)))),
      };
    })
    .filter((x): x is MapPerformance => x !== null)
    .sort((x, y) => y.matches - x.matches);

  const allKills = sum((m) => m.kills, matches);
  const weapons: WeaponPerformance[] = WEAPONS.map((w) => {
    const k = Math.round(allKills * (WEAPON_SHARE[w.id] ?? 0) * r.range(0.8, 1.2));
    const base = w.class === 'Sniper' ? 0.08 : w.id === 'sheriff' ? 0.55 : w.class === 'Shotgun' ? 0.12 : w.class === 'Sidearm' ? 0.3 : 0.3;
    const hsRate = w.id === 'melee' ? 0 : round(Math.min(78, base * 100 * (0.75 + skill * 0.5) * r.range(0.85, 1.15)));
    return {
      weaponId: w.id,
      kills: k,
      headshots: Math.round((k * hsRate) / 100),
      headshotRate: hsRate,
      avgDamage: Math.round((w.class === 'Sniper' ? 135 : w.class === 'Rifle' ? 128 : w.class === 'Shotgun' ? 112 : 96) * r.range(0.9, 1.08)),
      killsPerRound: round((k / roundsPlayed) * 1, 2),
    };
  })
    .filter((w) => w.kills > 0)
    .sort((x, y) => y.kills - x.kills);

  const tierIdx = Math.min(8, Math.max(1, Math.round(1 + skill * 7.2)));
  const tier: RankTier = RANK_TIERS[tierIdx];
  const division = tier === 'Radiant' ? null : (r.int(1, 3) as 1 | 2 | 3);
  const rr = tier === 'Radiant' ? r.int(450, 900) : r.int(4, 96);
  const peakIdx = Math.min(8, tierIdx + (r.next() < 0.6 ? 1 : 0));
  const comp = matches.filter((m) => m.mode === 'competitive').slice(0, 20).reverse();
  let rating = tierIdx * 300 + (division ?? 3) * 100 + rr - comp.reduce((s, m) => s + (m.rrDelta ?? 0), 0);
  const rrHistory = comp.map((m) => (rating += m.rrDelta ?? 0));
  const head = hs;
  const legs = round(r.range(2.5, 6.5));

  return {
    gameName,
    tagLine,
    region,
    level: r.int(60, 480),
    rank: { tier, division, rr },
    peak: { tier: RANK_TIERS[peakIdx], division: RANK_TIERS[peakIdx] === 'Radiant' ? null : (r.int(1, 3) as 1 | 2 | 3), act: r.pick(ACTS) },
    rrHistory,
    overview: {
      matches: ranked.length,
      winRate: round((wins / Math.max(1, ranked.length)) * 100),
      kd: round(kills / deaths, 2),
      kda: round((kills + assists) / deaths, 2),
      acs: Math.round(sum((m) => m.acs) / Math.max(1, ranked.length)),
      adr: Math.round(sum((m) => m.adr) / Math.max(1, ranked.length)),
      headshot: hs,
      clutches: r.int(4, 22),
      firstBloods: r.int(20, 90),
      hours: r.int(120, 1600),
    },
    hitDistribution: { head, body: round(100 - head - legs), legs },
    matches,
    agents,
    maps,
    weapons,
    source: 'preview',
  };
}

export const agentName = (id: string) => AGENT_BY_ID[id]?.name ?? id;
