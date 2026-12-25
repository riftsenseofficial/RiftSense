/**
 * node scripts/e2e/coach.ts <report.json>: the written answers of the coach with the real provider, on this PC.
 * The matches are made up. The key is given as E2E_GEMINI_KEY and is never printed. Every number of a written answer is looked up
 * again in the facts that were sent, apart from the server's own check. Without a key it shows what the player sees then.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { answerQuestion, lolFacts, packet, tftFacts, type Facts, type Reply } from '../../src/intelligence/coach/index.ts';
import type { MatchSummary } from '../../src/intelligence/core/index.ts';
import { normalizeMatch, type LolMatchValues } from '../../src/intelligence/lol/index.ts';
import { rulesOf } from '../../src/intelligence/tft/index.ts';
import { CHAMPIONS, MID, T0, riotMatch } from '../tests/lolFixture.ts';
import { RUN, setTier, startServer, stopTree } from './app.ts';
import { PORTS, account, token } from './world.ts';

const DAY = 86_400_000, NOW = T0 + 200 * DAY, names = { champion: (id: number) => `Champion ${id}`, item: (id: number) => `Item ${id}`, trait: (id: string) => id };
const raw = riotMatch({ id: 7, playedAt: NOW - DAY / 2, blueWins: false, kills: [[1000, 3, 8, [], MID], [1190, 7, 2, [8], [9000, 5500]], [1400, 9, 1, [], MID]], monsters: [[900, 'DRAGON', 2, [4]], [1220, 'DRAGON', 7, [9, 10]]], goldDiff: (m: number) => (m <= 15 ? 200 * m : 3000 - 700 * (m - 15)) });
const record = normalizeMatch(raw.match, raw.timeline, { participantId: 2, championId: CHAMPIONS[1]!, platform: 'EUW1' }, { kind: 'riot_api', adapter: 'test', fetchedAt: NOW });
const value = (i: number, values: Record<string, number>, o: Partial<LolMatchValues> = {}): LolMatchValues => ({ matchId: `lol:EUW1_${1000 + i}`, playerId: 'p', playedAt: NOW - (i + 1) * DAY, patch: '16.24', role: 'JUNGLE', championId: 56, win: i % 2 === 0, analysisVersion: 'lol-rules@1', hasTimeline: true, source: 'riot_api', values, ...o });
const values = [value(0, { deaths_before_objectives: 1, lead_conversion: -4000 }, { matchId: record.identity.matchId, win: false, playedAt: record.playedAt }), ...Array.from({ length: 24 }, (_, i) => value(i + 1, { deaths_before_objectives: i % 3 ? 1 : 0, deaths_per_10: 2, jungle_cs_per_min: 5 }))];
const place = (i: number): MatchSummary => ({
  schemaVersion: 1, identity: { matchId: `tft:EUW1_${i}`, game: 'tft', platform: 'EUW1', sourceId: String(i) }, game: { game: 'tft', queueId: 1100, mode: null }, playerId: 'p', patch: { patch: '16.24', raw: null, tftSet: 17 },
  playedAt: NOW - (i + 1) * DAY, durationSec: 2000, result: null, sources: [{ kind: 'riot_api', adapter: 'test', fetchedAt: NOW }], missing: [],
  stats: { game: 'tft', placement: 1 + (i % 8), level: 8, goldLeft: i % 2 ? 34 : 4, lastRound: 33, playersEliminated: 1, damageToPlayers: 50, augments: null, units: [{ unitId: 'A', stars: 2, items: ['TFT_Item_InfinityEdge'] }], traits: [{ traitId: 'TraitA', units: 6, tier: 2 }] } as MatchSummary['stats'],
});
const lol = lolFacts({ playerId: 'p', now: NOW, values, records: [record] }), empty = lolFacts({ playerId: 'p', now: NOW, values: [] });
const tft = tftFacts({ now: NOW, matches: Array.from({ length: 24 }, (_, i) => place(i)), rules: rulesOf(17) })!;

const SETS: [string, Facts, 'en' | 'sr', string[]][] = [
  ['lol', lol, 'en', ['Why did I lose my previous match?', 'Show me the relevant replay timestamp.', 'What are my three biggest recurring mistakes?', 'Which matches support that conclusion?', 'Am I improving over my last 20 matches?']],
  ['lol', lol, 'sr', ['Zašto sam izgubio prethodni meč?', 'Pokaži mi taj trenutak na snimku.', 'Koje su moje tri najveće greške koje se ponavljaju?', 'Koji mečevi potvrđuju taj zaključak?', 'Da li napredujem u posljednjih 20 mečeva?']],
  ['tft', tft, 'en', ['How can I improve my economy?', 'Why did I finish sixth in TFT?']],
  ['tft', tft, 'sr', ['Kako da popravim ekonomiju?']],
  ['no matches', empty, 'en', ['Why did I lose my previous match?']],
];
const numbers = (s: string) => (s.match(/\d+(?:[.,:]\d+)*/g) ?? []).map((n) => n.replace(/[.,](?=\d{3}\b)/g, '').replace(',', '.'));

mkdirSync(RUN, { recursive: true });
const key = process.env.E2E_GEMINI_KEY, server = await startServer(), rows: Record<string, unknown>[] = [];
try {
  const me = account('coach'), headers = { authorization: `Bearer ${token(me)}`, 'content-type': 'application/json' }, base = `http://127.0.0.1:${PORTS.api}/api/v1`;
  await fetch(`${base}/entitlements`, { headers });
  await setTier(me.id, 'premium');
  for (const [set, facts, lang, questions] of SETS) {
    let before: Reply | null = null;
    const turns: { by: 'player' | 'coach'; text: string }[] = [];
    for (const q of questions) {
      const reply = answerQuestion(q, facts, { names, earlier: before ? { topic: before.topic ?? before.intent, facts: before.facts } : null });
      const p = { ...packet(q, reply, facts, lang, null), turns: turns.slice(-4) }, from = performance.now();
      const res = await fetch(`${base}/coach/chat`, { method: 'POST', headers, body: JSON.stringify(p), signal: AbortSignal.timeout(40_000) }), ms = Math.round(performance.now() - from);
      const body = await res.json() as { source?: string; reason?: string | null; paragraphs?: { text: string; refs: string[] }[]; detail?: unknown }, said = (body.paragraphs ?? []).map((x) => x.text).join('\n');
      const known = new Set(numbers([q, ...p.facts.map((f) => f.text), ...p.draft, ...turns.map((t) => t.text)].join(' '))), ids = new Set(p.facts.map((f) => f.id));
      rows.push({ set, lang, question: q, rules: reply.status, http: res.status, ms, source: body.source ?? null, reason: body.reason ?? body.detail ?? null, said, sent: p.facts, draft: p.draft,
        unknown_numbers: numbers(said).filter((n) => !known.has(n)), unknown_refs: (body.paragraphs ?? []).flatMap((x) => x.refs).filter((r) => !ids.has(r)) });
      turns.push({ by: 'player', text: q }, { by: 'coach', text: (said || p.draft.join(' ')).slice(0, 400) });
      if (reply.intent !== 'evidence' && reply.intent !== 'moment') before = reply;
      await new Promise((r) => setTimeout(r, key ? 4500 : 0)); // the free tier counts calls per minute
    }
  }
} finally { stopTree(server); }
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify({ created: new Date().toISOString(), key: !!key, rows }, null, 2));
for (const r of rows) console.log(`${r.set}/${r.lang} | ${r.question} | ${r.http} ${r.source} ${r.reason ?? ''} | ${r.ms} ms | unknown numbers: ${(r.unknown_numbers as string[]).join(' ') || '-'} refs: ${(r.unknown_refs as string[]).join(' ') || '-'}\n    ${String(r.said).replace(/\n/g, '\n    ')}`);
