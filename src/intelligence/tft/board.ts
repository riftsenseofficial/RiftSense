import { z } from 'zod';
import type { SetRules } from './types.ts';

/**
 * A hex board of any size. Row 0 is the front line and odd rows are shifted half a hex to the right, as in
 * the game. All functions return a new board.
 */
export const PlacedUnit = z.strictObject({
  key: z.string().min(1).max(40), unitId: z.string().min(1).max(80), stars: z.number().int().min(1).max(4),
  items: z.array(z.string().min(1).max(80)).max(3), row: z.number().int().min(0).max(11), col: z.number().int().min(0).max(13),
});
export type PlacedUnit = z.infer<typeof PlacedUnit>;
export const Board = z.strictObject({
  id: z.string().min(1).max(60), name: z.string().max(60), set: z.number().int().min(1).max(99),
  rows: z.number().int().min(1).max(12), cols: z.number().int().min(1).max(14),
  /** 'recording' = the user copied it from their own finished match. */
  source: z.enum(['training', 'recording']), matchId: z.string().max(120).nullable(), round: z.string().regex(/^[1-9]-[1-7]$/).nullable(),
  savedAt: z.string().max(40), units: z.array(PlacedUnit).max(40),
}).refine((b) => b.units.every((u) => u.row < b.rows && u.col < b.cols) && new Set(b.units.map((u) => `${u.row}:${u.col}`)).size === b.units.length && new Set(b.units.map((u) => u.key)).size === b.units.length, 'two units share a hex or stand outside the board');
export type Board = z.infer<typeof Board>;
export interface Hex { row: number; col: number }

export const newId = (prefix: string): string => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
export const emptyBoard = (rules: Pick<SetRules, 'set' | 'board'>, name = ''): Board =>
  ({ id: newId('board'), name, set: rules.set, ...rules.board, source: 'training', matchId: null, round: null, savedAt: new Date().toISOString(), units: [] });

export const unitAt = (b: Board, h: Hex): PlacedUnit | null => b.units.find((u) => u.row === h.row && u.col === h.col) ?? null;
const inside = (b: Board, h: Hex): boolean => h.row >= 0 && h.col >= 0 && h.row < b.rows && h.col < b.cols;

/** Puts a unit on a hex; whoever stands there is replaced. */
export function place(b: Board, unitId: string, h: Hex, stars = 1, items: string[] = []): Board {
  if (!inside(b, h)) return b;
  return { ...b, units: [...b.units.filter((u) => u.row !== h.row || u.col !== h.col), { key: newId('u'), unitId, stars, items, ...h }] };
}
/** Moves a unit; on an occupied hex the two change places. */
export function move(b: Board, key: string, h: Hex): Board {
  const from = b.units.find((u) => u.key === key);
  if (!from || !inside(b, h)) return b;
  const other = unitAt(b, h);
  return { ...b, units: b.units.map((u) => (u.key === key ? { ...u, row: h.row, col: h.col } : other && u.key === other.key ? { ...u, row: from.row, col: from.col } : u)) };
}
export const remove = (b: Board, key: string): Board => ({ ...b, units: b.units.filter((u) => u.key !== key) });
export const patchUnit = (b: Board, key: string, p: Partial<Pick<PlacedUnit, 'stars' | 'items'>>): Board => ({ ...b, units: b.units.map((u) => (u.key === key ? { ...u, ...p } : u)) });
/** Left and right change places. */
export const mirror = (b: Board): Board => ({ ...b, units: b.units.map((u) => ({ ...u, col: b.cols - 1 - u.col })) });
export const copyOf = (b: Board, name = b.name): Board => ({ ...structuredClone(b), id: newId('board'), name, savedAt: new Date().toISOString() });

export interface BoardDiff { onlyA: PlacedUnit[]; onlyB: PlacedUnit[]; moved: { a: PlacedUnit; b: PlacedUnit }[]; changed: { a: PlacedUnit; b: PlacedUnit }[]; same: number }
/** Units are matched by champion, and by place first when there are two of the same. */
export function compareBoards(a: Board, b: Board): BoardDiff {
  const rest = [...b.units], out: BoardDiff = { onlyA: [], onlyB: [], moved: [], changed: [], same: 0 };
  const samePlace = (x: PlacedUnit, y: PlacedUnit) => x.row === y.row && x.col === y.col;
  const pairs: [PlacedUnit, PlacedUnit | null][] = a.units.map((x) => { const n = rest.findIndex((y) => y.unitId === x.unitId && samePlace(x, y)); return [x, n >= 0 ? rest.splice(n, 1)[0]! : null]; });
  for (const [x, exact] of pairs) {
    const n = exact ? -1 : rest.findIndex((y) => y.unitId === x.unitId);
    const y = exact ?? (n >= 0 ? rest.splice(n, 1)[0]! : null);
    if (!y) { out.onlyA.push(x); continue; }
    const kit = x.stars === y.stars && [...x.items].sort().join() === [...y.items].sort().join();
    if (!samePlace(x, y)) out.moved.push({ a: x, b: y });
    if (!kit) out.changed.push({ a: x, b: y });
    if (kit && samePlace(x, y)) out.same++;
  }
  out.onlyB = rest;
  return out;
}

// ------------------------------------------------------------------ geometry

const cube = (h: Hex): [number, number] => [h.col - (h.row - (h.row & 1)) / 2, h.row];
export function hexDistance(a: Hex, b: Hex): number {
  const [aq, ar] = cube(a), [bq, br] = cube(b), dq = aq - bq, dr = ar - br;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}
export function neighbors(h: Hex, rows: number, cols: number): Hex[] {
  const s = h.row & 1 ? 1 : -1;
  return [{ row: h.row, col: h.col - 1 }, { row: h.row, col: h.col + 1 }, { row: h.row - 1, col: h.col }, { row: h.row - 1, col: h.col + s }, { row: h.row + 1, col: h.col }, { row: h.row + 1, col: h.col + s }]
    .filter((n) => n.row >= 0 && n.col >= 0 && n.row < rows && n.col < cols);
}
/** Straight-line distance in hexes. */
export function realDistance(a: Hex, b: Hex): number {
  const x = (h: Hex) => h.col + (h.row & 1) / 2;
  return Math.hypot(x(a) - x(b), (a.row - b.row) * (Math.sqrt(3) / 2));
}
/** Places of both boards on one field: mine below, the other turned around above it. */
export const fieldHex = (b: Pick<Board, 'rows' | 'cols'>, h: Hex, side: 0 | 1): Hex => (side === 0 ? { row: b.rows + h.row, col: h.col } : { row: b.rows - 1 - h.row, col: b.cols - 1 - h.col });
