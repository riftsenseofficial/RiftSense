import type { LiveGame, LiveItem, LivePlayer } from '../types/live';

const item = (id: number, slot = 0, count = 1): LiveItem => ({ id, name: '', count, price: 0, slot, canUse: true });
const base: Omit<LivePlayer, 'championName' | 'team'> = {
  summonerName: '', riotId: '', position: 'MIDDLE', level: 11, isDead: false, respawnTimer: 0, isBot: false,
  isActive: false, kills: 0, deaths: 0, assists: 0, cs: 0, wardScore: 0, items: [], spells: [],
};
const P = (championName: string, team: 'ORDER' | 'CHAOS', o: Partial<LivePlayer> = {}): LivePlayer => ({
  ...base, championName, team, summonerName: championName, riotId: championName, ...o,
});

/**
 * A fake mid-game used by "Preview Overlay HUD". Clock starts at 13:30 and runs in real time,
 * so Herald (14:00), Dragon and the gold-spike banner all show up within seconds.
 */
export function mockGame(elapsedSec: number): LiveGame {
  const t = 810 + elapsedSec;
  return {
    gameTime: t,
    gameMode: 'CLASSIC',
    mapNumber: 11,
    active: {
      riotId: 'Galio', summonerName: 'Galio', championName: "Galio", team: 'ORDER', level: 11,
      currentGold: Math.min(1700, 1250 + elapsedSec * 12),
      // 10 of 11 points spent: the Skill Order preview shows a pending level-up.
      abilities: [
        { key: 'Q', name: '', level: 5 }, { key: 'W', name: '', level: 1 }, { key: 'E', name: '', level: 3 }, { key: 'R', name: '', level: 1 },
      ],
      kills: 2, deaths: 1, assists: 4, cs: 98,
      runes: { keystoneId: 8112, keystone: 'Electrocute', primaryTreeId: 8100, secondaryTreeId: 8400, runeIds: [8112, 8139, 8138, 8106, 8444, 8451] },
    },
    players: [
      P('Galio', 'ORDER', { isActive: true, kills: 2, deaths: 1, assists: 4, spells: ['Flash', 'Teleport'], items: [item(1026), item(3340, 6), item(6653)] }),
      P('Ashe', 'ORDER', { position: 'BOTTOM', spells: ['Flash', 'Heal'], items: [item(3033), item(3006)] }),
      P('Zed', 'CHAOS', { level: 12, kills: 6, assists: 1, spells: ['Flash', 'Ignite'], items: [item(3142), item(6692)] }),
      P('Rengar', 'CHAOS', { position: 'JUNGLE', level: 11, kills: 4, assists: 2, spells: ['Flash', 'Smite'], items: [item(6692), item(2055, 5)] }),
      P('Soraka', 'CHAOS', { position: 'UTILITY', level: 9, assists: 7, spells: ['Flash', 'Exhaust'], items: [item(3916), item(3107), item(2055, 4, 2)] }),
      P('Lux', 'CHAOS', { position: 'BOTTOM', level: 10, kills: 1, spells: ['Flash', 'Barrier'], items: [item(3072), item(2055, 3)] }),
    ],
    kills: [],
    events: [{ name: 'InhibKilled', time: t - 120, target: 'Barracks_T2_C1' }],
    objectives: [
      { kind: 'Voidgrubs', status: 'taken', spawnAt: null, detail: '3/3 taken' },
      { kind: 'Herald', status: 'pending', spawnAt: 840, detail: null },
      { kind: 'Dragon', status: 'pending', spawnAt: 870, detail: 'Blue 1 · Red 0' },
      { kind: 'Baron', status: 'pending', spawnAt: 1200, detail: null },
    ],
  };
}
