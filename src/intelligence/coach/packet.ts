import type { Text } from '../lol/model.ts';
import type { Facts } from './facts.ts';
import type { Reply } from './ask.ts';
import type { Conversation, Personality } from './store.ts';

/**
 * What leaves the computer when the player allows written answers: the question, the few facts the rules
 * found for it, and the last turns. Never the match list, never a name, an id or an address.
 */
export const PACKET_LIMITS = { question: 600, facts: 24, fact: 400, turns: 4, turn: 400 };
export interface Packet {
  question: string; lang: 'en' | 'sr'; personality: Personality; game: 'lol' | 'tft'; role: string | null; topic: string | null;
  facts: { id: string; text: string }[];
  /** The rules' own answer: used when the written one fails a check. */
  draft: string[];
  turns: { by: 'player' | 'coach'; text: string }[];
}

const REPLACE: [RegExp, string][] = [
  [/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]'],
  [/\bhttps?:\/\/\S+|\bwww\.\S+/gi, '[link]'],
  // Riot ID: up to 16 characters, "#", 3 to 5 characters.
  [/[\p{L}\p{N}_.]{2,16}(?: [\p{L}\p{N}_.]{1,12})?\s?#[\p{L}\p{N}]{3,5}\b/gu, '[player]'],
  [/\b(?:[A-Z]{2,4}\d?_)\d{6,}\b/g, '[match]'],
  [/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{20,}\b/gi, '[id]'],
  [/\b[\w-]{40,}\b/g, '[id]'],
  [/(?:\+|\b00)\d[\d ()/-]{7,}\d\b/g, '[phone]'],
];
/** Removes what could name somebody, and control characters that could hide text. */
export function scrub(s: string, max: number): string {
  let out = s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ' ');
  for (const [r, to] of REPLACE) out = out.replace(r, to);
  return out.replace(/\s+/g, ' ').trim().slice(0, max);
}

export function packet(question: string, r: Reply, f: Facts, lang: 'en' | 'sr', conversation: Conversation | null): Packet {
  const t = (x: Text) => scrub(x[lang], PACKET_LIMITS.fact);
  return {
    question: scrub(question, PACKET_LIMITS.question), lang, personality: f.record.settings.personality, game: f.game, role: f.game === 'lol' ? f.role : null, topic: r.topic ?? r.intent,
    facts: r.facts.slice(0, PACKET_LIMITS.facts).map((x) => ({ id: x.id, text: t(x.text) })), draft: r.lines.map(t),
    turns: (conversation?.messages ?? []).slice(-PACKET_LIMITS.turns).map((m) => ({ by: m.by, text: scrub(m.text || m.lines.map((l) => l[lang]).join(' '), PACKET_LIMITS.turn) })).filter((x) => x.text),
  };
}
