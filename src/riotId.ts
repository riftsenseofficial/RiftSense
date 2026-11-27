import type { RiotId } from "./types";

export interface RiotIdErrors {
  gameName?: string;
  tagLine?: string;
}

/** Mirrors `RiotId::normalized` in src-tauri/src/db.rs so the form can explain errors before saving. */
export function normalizeRiotId({ gameName, tagLine }: RiotId): RiotId {
  return { gameName: gameName.trim().split(/\s+/).filter(Boolean).join(" "), tagLine: tagLine.trim().replace(/^#+/, "") };
}

export function validateRiotId(input: RiotId): RiotIdErrors {
  const { gameName, tagLine } = normalizeRiotId(input);
  const errors: RiotIdErrors = {};
  const nameLength = [...gameName].length;
  if (nameLength < 3 || nameLength > 16 || gameName.includes("#")) errors.gameName = "Use 3–16 characters without #.";
  if (!/^[\p{L}\p{N}]{3,5}$/u.test(tagLine)) errors.tagLine = "Use 3–5 letters or digits.";
  return errors;
}

/** Splits a pasted `GameName#TAG` so both fields fill at once. */
export function splitRiotId(value: string): RiotId | null {
  const index = value.lastIndexOf("#");
  if (index <= 0 || index === value.length - 1) return null;
  return { gameName: value.slice(0, index), tagLine: value.slice(index + 1) };
}

export const formatRiotId = ({ gameName, tagLine }: RiotId) => `${gameName}#${tagLine}`;
