import { emptyBoard, type Board, type SetRules } from '../../../intelligence/tft';

/** The two training boards of each set stay while the app is open. */
const boards = new Map<number, [Board, Board]>();
export const keptBoards = (rules: SetRules): [Board, Board] => boards.get(rules.set) ?? [emptyBoard(rules, 'A'), emptyBoard(rules, 'B')];
export const keepBoards = (set: number, b: [Board, Board]): void => void boards.set(set, b);
