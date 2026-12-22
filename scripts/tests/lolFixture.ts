/**
 * Deterministic Match-V5 matches for the tests. No player, name or real match in it: everything the
 * analysis reads is written down here, so each expected value can be checked by hand.
 */
export interface Script {
  id?: number;
  queueId?: number;
  minutes?: number;
  /** The blue team (participants 1 to 5) wins. */
  blueWins?: boolean;
  playedAt?: number;
  /** [second, killer, victim, assists, position] */
  kills?: [number, number, number, number[]?, [number, number]?][];
  /** [second, type, killer, assists] */
  monsters?: [number, string, number, number[]?][];
  /** [second, team that loses it, killer] */
  towers?: [number, 100 | 200, number][];
  /** [second, participant, item] */
  buys?: [number, number, number][];
  /** Blue minus red team gold at a minute. */
  goldDiff?: (minute: number) => number;
  /** Jungle CS per minute of participants 2 and 7. */
  jungleRate?: [number, number];
  remake?: boolean;
  roles?: string[];
  smite?: number[];
}

const ROLES = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'];
export const CHAMPIONS = [266, 64, 103, 222, 412, 122, 254, 238, 51, 89];
export const T0 = Date.UTC(2026, 10, 1, 18);
export const MID: [number, number] = [7400, 7400];
export const DRAGON_PIT: [number, number] = [9866, 4414];
export const TOP_LANE: [number, number] = [1500, 12000];

export function riotMatch(s: Script = {}): { match: any; timeline: any } {
  const minutes = s.minutes ?? 30;
  const roles = s.roles ?? [...ROLES, ...ROLES];
  const smite = s.smite ?? [2, 7];
  const [jb, jr] = s.jungleRate ?? [5, 5];
  const kills = s.kills ?? [];
  const rate = (id: number) => (id === 2 ? jb : id === 7 ? jr : 0);
  const lane = (id: number) => (id === 2 || id === 7 ? 0.5 : id === 5 || id === 10 ? 1 : 7);
  const gold = (id: number, m: number) => Math.round(500 + 380 * m + ((id <= 5 ? 1 : -1) * (s.goldDiff?.(m) ?? 0)) / 10);
  const count = (f: (k: (typeof kills)[number]) => boolean) => kills.filter(f).length;
  const participants = CHAMPIONS.map((championId, i) => {
    const id = i + 1;
    const k = count((x) => x[1] === id);
    return {
      participantId: id, teamId: id <= 5 ? 100 : 200, championId, teamPosition: roles[i], puuid: `secret-${id}`, riotIdGameName: `Name ${id}`,
      summoner1Id: 4, summoner2Id: smite.includes(id) ? 11 : 14, summoner1Casts: 4, summoner2Casts: smite.includes(id) ? 12 : 5,
      perks: { styles: [{ style: 8000, selections: [{ perk: 8010 }] }, { style: 8400, selections: [{ perk: 8473 }] }] },
      item0: 3078, item1: 3047, item2: 0, item3: 0, item4: 0, item5: 0, item6: 3340,
      champLevel: 16, champExperience: 16000, goldEarned: gold(id, minutes), kills: k, deaths: count((x) => x[2] === id), assists: count((x) => (x[3] ?? []).includes(id)),
      totalMinionsKilled: Math.round(lane(id) * minutes), neutralMinionsKilled: Math.round(rate(id) * minutes), totalEnemyJungleMinionsKilled: id === 2 ? 8 : 4,
      totalDamageDealtToChampions: 15000 + 1000 * id, totalDamageTaken: 20000, damageDealtToObjectives: 9000, visionScore: 30, wardsPlaced: 10, wardsKilled: 4, visionWardsBoughtInGame: 3, objectivesStolen: 0, totalTimeSpentDead: 120,
      win: (id <= 5) === (s.blueWins ?? true), gameEndedInEarlySurrender: s.remake ?? false,
    };
  });
  const events: any[] = [
    ...kills.map(([sec, killerId, victimId, assists = [], [x, y] = MID]) => ({ type: 'CHAMPION_KILL', timestamp: sec * 1000, killerId, victimId, assistingParticipantIds: assists, position: { x, y } })),
    ...(s.monsters ?? []).map(([sec, monsterType, killerId, assists = []]) => ({ type: 'ELITE_MONSTER_KILL', timestamp: sec * 1000, killerId, killerTeamId: killerId <= 5 ? 100 : 200, monsterType, assistingParticipantIds: assists, position: { x: DRAGON_PIT[0], y: DRAGON_PIT[1] } })),
    ...(s.towers ?? []).map(([sec, teamId, killerId]) => ({ type: 'BUILDING_KILL', timestamp: sec * 1000, teamId, killerId, buildingType: 'TOWER_BUILDING', towerType: 'OUTER_TURRET', laneType: 'MID_LANE', position: { x: MID[0], y: MID[1] } })),
    ...(s.buys ?? []).map(([sec, participantId, itemId]) => ({ type: 'ITEM_PURCHASED', timestamp: sec * 1000, participantId, itemId })),
  ];
  const frames = Array.from({ length: minutes + 1 }, (_, m) => ({
    timestamp: m * 60_000 + (m ? 20 * m : 0),
    participantFrames: Object.fromEntries(CHAMPIONS.map((_, i) => {
      const id = i + 1;
      return [id, { participantId: id, totalGold: gold(id, m), currentGold: 300, xp: 500 * m, level: Math.min(18, 1 + Math.floor(m / 2)), minionsKilled: Math.round(lane(id) * m), jungleMinionsKilled: Math.round(rate(id) * Math.max(0, m - 1)), position: { x: 5000 + id * 100, y: 5000 } }];
    })),
    events: events.filter((e) => e.timestamp >= (m - 1) * 60_000 && e.timestamp < m * 60_000),
  }));
  const id = s.id ?? 1;
  const start = s.playedAt ?? T0 + id * 3_600_000;
  const team = (teamId: 100 | 200) => ({ teamId, win: (teamId === 100) === (s.blueWins ?? true), objectives: { dragon: { kills: (s.monsters ?? []).filter((x) => x[1] === 'DRAGON' && x[2] <= 5 === (teamId === 100)).length } } });
  return {
    match: { info: { gameId: id, platformId: 'EUW1', gameVersion: '16.24.735.1', queueId: s.queueId ?? 420, gameCreation: start, gameStartTimestamp: start, gameEndTimestamp: start + minutes * 60_000, gameDuration: minutes * 60, participants, teams: [team(100), team(200)] } },
    timeline: { frames },
  };
}

/** The same match as the League client gives it: numbers under `stats`, no `info`, seconds, no roles by name. */
export function clientMatch(s: Script = {}): { match: any; timeline: any } {
  const { match, timeline } = riotMatch(s);
  const { participants, gameStartTimestamp, gameEndTimestamp, ...info } = match.info;
  void gameEndTimestamp;
  const LANE: Record<string, object> = { TOP: { lane: 'TOP', role: 'SOLO' }, JUNGLE: { lane: 'JUNGLE', role: 'NONE' }, MIDDLE: { lane: 'MIDDLE', role: 'SOLO' }, BOTTOM: { lane: 'BOTTOM', role: 'DUO_CARRY' }, UTILITY: { lane: 'BOTTOM', role: 'DUO_SUPPORT' } };
  return {
    match: {
      ...info, gameCreation: gameStartTimestamp,
      participants: participants.map(({ participantId, teamId, championId, summoner1Id, summoner2Id, teamPosition, perks, totalEnemyJungleMinionsKilled, ...stats }: any) => (void perks, {
        participantId, teamId, championId, spell1Id: summoner1Id, spell2Id: summoner2Id, timeline: LANE[teamPosition] ?? {}, stats: { ...stats, neutralMinionsKilledEnemyJungle: totalEnemyJungleMinionsKilled },
      })),
      teams: info.teams.map((t: any) => ({ teamId: t.teamId, win: t.win ? 'Win' : 'Fail', dragonKills: t.objectives.dragon.kills })),
    },
    timeline,
  };
}
