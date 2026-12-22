import { text, type Text } from './model.ts';

/**
 * Rough areas of Summoner's Rift (about 14 800 units wide, blue base bottom left). The borders are
 * drawn by us, so an area is an approximate label and is always reported as such.
 */
export type Area = 'top' | 'mid' | 'bot' | 'river' | 'blue_jungle' | 'red_jungle' | 'blue_base' | 'red_base';
const SIZE = 14_800;

export function areaOf([x, y]: [number, number]): Area {
  if (x < 3600 && y < 3600) return 'blue_base';
  if (x > SIZE - 3600 && y > SIZE - 3600) return 'red_base';
  if ((x < 2300 && y > 3600) || (y > SIZE - 2300 && x < SIZE - 3600) || (x < 3600 && y > SIZE - 3600)) return 'top';
  if ((y < 2300 && x > 3600) || (x > SIZE - 2300 && y < SIZE - 3600) || (y < 3600 && x > SIZE - 3600)) return 'bot';
  if (Math.abs(x - y) < 1300) return 'mid';
  if (Math.abs(x + y - SIZE) < 1900) return 'river';
  return x + y < SIZE ? 'blue_jungle' : 'red_jungle';
}

export const isLane = (a: Area): a is 'top' | 'mid' | 'bot' => a === 'top' || a === 'mid' || a === 'bot';
export const isEnemyJungle = (a: Area, team: number): boolean => a === (team === 100 ? 'red_jungle' : 'blue_jungle');
/** Past the middle of the map, seen from the player's own base. */
export const isEnemyHalf = ([x, y]: [number, number], team: number): boolean => (team === 100 ? x + y > SIZE : x + y < SIZE);
export const distance = (a: [number, number], b: [number, number]): number => Math.hypot(a[0] - b[0], a[1] - b[1]);

const NAMES: Record<Area, Text> = {
  top: text('top lane', 'top lajna'), mid: text('mid lane', 'mid lajna'), bot: text('bot lane', 'bot lajna'), river: text('the river', 'rijeka'),
  blue_jungle: text('blue side jungle', 'džungla plave strane'), red_jungle: text('red side jungle', 'džungla crvene strane'),
  blue_base: text('blue base', 'plava baza'), red_base: text('red base', 'crvena baza'),
};
export const areaName = (a: Area): Text => NAMES[a];
