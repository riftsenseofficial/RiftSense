import type { MatchSummary, MatchTimeline, RosterEntry, TimelineEvent, TimelineFrame } from '../types/match';

/**
 * DEMO data for the browser / when the League client isn't running. Game 9000001 has a full roster and
 * a timeline (exercises the timeline model); the others only have summary data (exercise the estimate path).
 */

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 10, 26, 12, 0, 0);

const roster = (): RosterEntry[] => {
  const mk = (participantId: number, teamId: number, championId: number, kills: number, deaths: number, assists: number, gold: number, damage: number, cs: number, name: string, isMe = false): RosterEntry => ({
    participantId, teamId, championId, name, kills, deaths, assists, gold, damage, cs, isMe,
  });
  return [
    mk(1, 100, 86, 3, 4, 9, 11800, 17800, 201, 'TopAlly'),
    mk(2, 100, 64, 5, 5, 12, 12900, 15200, 168, 'JungleAlly'),
    mk(3, 100, 103, 11, 2, 9, 16400, 29800, 238, 'Dukz', true),
    mk(4, 100, 222, 7, 4, 7, 15100, 27900, 262, 'BotAlly'),
    mk(5, 100, 412, 1, 5, 18, 9400, 8100, 41, 'SuppAlly'),
    mk(6, 200, 266, 4, 6, 5, 11200, 18300, 190, 'EnemyTop'),
    mk(7, 200, 121, 6, 8, 6, 12100, 16900, 175, 'EnemyJg'),
    mk(8, 200, 238, 6, 9, 3, 13300, 21200, 221, 'EnemyMid'),
    mk(9, 200, 51, 4, 8, 4, 12800, 22400, 240, 'EnemyBot'),
    mk(10, 200, 89, 1, 7, 9, 8600, 7400, 38, 'EnemySupp'),
  ];
};

export function mockMatches(): MatchSummary[] {
  const base = (over: Partial<MatchSummary> & Pick<MatchSummary, 'gameId' | 'championId'>): MatchSummary => ({
    createdAt: NOW, durationSec: 1700, queueId: 420, gameMode: 'CLASSIC', win: true, participantId: 3, teamId: 100,
    spell1Id: 4, spell2Id: 14, lane: 'MIDDLE', level: 16, kills: 7, deaths: 4, assists: 8, cs: 210, gold: 13200, damage: 24000,
    visionScore: 22, items: [6655, 3020, 3157, 3135, 3089, 0, 3340], roster: [], teams: [], deltas: {
      goldPerMin: [380, 410, 395, 360], csPerMin: [7.2, 7.6, 6.9, 6.0], csDiffPerMin: [0.6, 0.2, -0.3, -0.5], xpDiffPerMin: [10, 6, -4, -8],
    }, ...over,
  });

  const mk = (ago: number, o: Parameters<typeof base>[0]) => base({ ...o, createdAt: NOW - ago * HOUR });
  const teams = (win: boolean, d: [number, number, number], e: [number, number, number]) => [
    { teamId: 100, win, towers: d[0], inhibitors: d[1] , barons: d[2], dragons: 3, heralds: 1 },
    { teamId: 200, win: !win, towers: e[0], inhibitors: e[1], barons: e[2], dragons: 1, heralds: 0 },
  ];

  return [
    mk(2, { gameId: 9000001, championId: 103, win: true, durationSec: 1862, kills: 11, deaths: 2, assists: 9, cs: 238, gold: 16400, damage: 29800, visionScore: 31, roster: roster(), teams: teams(true, [9, 2, 1], [3, 0, 0]) }),
    mk(5, { gameId: 9000002, championId: 238, win: true, durationSec: 1624, kills: 9, deaths: 3, assists: 6, cs: 201, gold: 13900, damage: 25100, teams: teams(true, [8, 1, 0], [4, 0, 0]) }),
    mk(26, { gameId: 9000003, championId: 64, win: false, lane: 'JUNGLE', durationSec: 1981, kills: 3, deaths: 7, assists: 6, cs: 164, gold: 10100, damage: 14300, visionScore: 18, items: [6692, 3047, 3071, 0, 0, 0, 3340], deltas: { goldPerMin: [330, 340, 310, 290], csPerMin: [5.0, 5.1, 4.8, 4.5], csDiffPerMin: [-0.4, -0.6, -0.8, -0.9], xpDiffPerMin: [-12, -20, -25, -30] }, teams: teams(false, [2, 0, 0], [9, 3, 2]) }),
    mk(29, { gameId: 9000004, championId: 103, win: true, durationSec: 1543, kills: 8, deaths: 1, assists: 12, cs: 224, gold: 14800, damage: 26200, teams: teams(true, [9, 2, 1], [2, 0, 0]) }),
    mk(31, { gameId: 9000005, championId: 222, win: false, lane: 'BOTTOM', durationSec: 2102, kills: 6, deaths: 8, assists: 5, cs: 262, gold: 12900, damage: 27400, teams: teams(false, [3, 0, 0], [8, 2, 1]) }),
    mk(50, { gameId: 9000006, championId: 103, win: false, durationSec: 1788, kills: 4, deaths: 6, assists: 7, cs: 190, gold: 11800, damage: 19900, teams: teams(false, [4, 0, 0], [7, 1, 1]) }),
    mk(53, { gameId: 9000007, championId: 412, win: true, lane: 'UTILITY', durationSec: 1655, kills: 1, deaths: 3, assists: 21, cs: 32, gold: 8700, damage: 7400, visionScore: 64, items: [3877, 3190, 3109, 0, 0, 0, 3364], teams: teams(true, [8, 1, 1], [3, 0, 0]) }),
    mk(74, { gameId: 9000008, championId: 238, win: true, durationSec: 1490, kills: 12, deaths: 4, assists: 3, cs: 196, gold: 14500, damage: 28100, teams: teams(true, [7, 1, 0], [2, 0, 0]) }),
  ];
}

/** Scripted game: early lead, lost skirmish, dragon, won fight, lost Baron, final won fight. */
export function mockTimeline(gameId: number): MatchTimeline | null {
  if (gameId !== 9000001) return null;
  const lead = [[0, 0], [10, 600], [14, 300], [15, 900], [19, 2400], [24, 2000], [26, -600], [29, 200], [31, 3200]];
  const leadAt = (m: number) => {
    for (let i = 1; i < lead.length; i++) {
      if (m <= lead[i][0]) {
        const [a, ga] = lead[i - 1];
        const [b, gb] = lead[i];
        return ga + ((gb - ga) * (m - a)) / (b - a);
      }
    }
    return lead[lead.length - 1][1];
  };
  const frames: TimelineFrame[] = [];
  for (let m = 0; m <= 31; m++) {
    const base = 2500 + 1650 * m;
    frames.push({ tMs: m * 60_000, goldBlue: Math.round(base + leadAt(m) / 2), goldRed: Math.round(base - leadAt(m) / 2), myGold: Math.round(500 + 500 * m), myCs: Math.round(7.7 * m) });
  }
  const t = (m: number, s = 0) => (m * 60 + s) * 1000;
  const kill = (at: number, actor: number, victim: number, assists: number[] = []): TimelineEvent => ({ tMs: at, kind: 'kill', actor, victim, assists, teamId: actor <= 5 ? 100 : 200, detail: '' });
  const events: TimelineEvent[] = [
    kill(t(4, 10), 3, 8, [2]),
    kill(t(9, 45), 6, 1),
    kill(t(10, 5), 7, 2),
    { tMs: t(14, 5), kind: 'ward', actor: 5, victim: 0, assists: [], teamId: 100, detail: '' },
    { tMs: t(14, 22), kind: 'monster', actor: 2, victim: 0, assists: [], teamId: 100, detail: 'DRAGON' },
    kill(t(18, 30), 3, 8, [4, 5]), kill(t(18, 36), 4, 9, [3]), kill(t(18, 41), 3, 7, [1]), kill(t(18, 47), 8, 5), kill(t(18, 55), 4, 6, [3]),
    { tMs: t(19, 10), kind: 'building', actor: 4, victim: 0, assists: [], teamId: 100, detail: 'TOWER_BUILDING' },
    kill(t(24, 28), 7, 3), kill(t(24, 35), 6, 1), kill(t(24, 41), 9, 4, [8]),
    { tMs: t(24, 52), kind: 'monster', actor: 7, victim: 0, assists: [], teamId: 200, detail: 'BARON_NASHOR' },
    kill(t(29, 6), 3, 9, [4, 2]), kill(t(29, 12), 4, 8, [3]), kill(t(29, 19), 2, 7, [3]), kill(t(29, 26), 3, 6, [5]), kill(t(29, 40), 8, 2),
    { tMs: t(30, 15), kind: 'building', actor: 3, victim: 0, assists: [], teamId: 100, detail: 'INHIBITOR_BUILDING' },
  ];
  return { frames, events };
}
