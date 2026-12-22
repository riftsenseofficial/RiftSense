import type { MatchSummary, PlayerIdentity } from '../core/index.ts';
import type { MemoryRecord } from '../memory/index.ts';
import { championResults, text, type LolMatchValues, type Text } from '../lol/index.ts';
import { scopes } from '../tft/index.ts';
import { comps, roleName } from './dna.ts';
import type { Facts } from './facts.ts';
import type { CoachRecord, Preference } from './store.ts';

/**
 * The eight layers of memory. `said` is what the player told the coach, `seen` is counted from matches.
 * They are two lists on purpose: nothing seen is ever written into what was said, or the other way round.
 */
export const LAYERS = ['account', 'game', 'role', 'champion', 'composition', 'match', 'training', 'conversation'] as const;
export type LayerId = (typeof LAYERS)[number];
export interface Entry { id: string; text: Text; championId?: number; traitId?: string }
export interface Layer { id: LayerId; title: Text; note: Text; said: (Entry & { preference: Preference | null })[]; seen: Entry[]; stored: number }

const count = <K,>(l: K[]): [K, number][] => [...l.reduce((m, k) => m.set(k, (m.get(k) ?? 0) + 1), new Map<K, number>())].sort((a, b) => b[1] - a[1]);

export function memoryLayers(i: { facts: Facts | null; record: CoachRecord; memory: MemoryRecord | null; players: PlayerIdentity[]; matches: MatchSummary[]; values: LolMatchValues[] }): Layer[] {
  const { facts: f, record: r, memory: m } = i, game = f?.game ?? 'lol', prefs = (k: Preference['kind'][]) => r.preferences.filter((p) => k.includes(p.kind) && p.game === game).map((p) => ({ id: p.id, text: text(p.note, p.note), preference: p }));
  const lol = i.matches.filter((x) => x.game.game === 'lol').length, tft = i.matches.length - lol;
  const own = <T extends { playerId: string }>(l: T[]) => l.filter((x) => !f || x.playerId === f.playerId);
  const roles = count(i.values.slice(0, 100).flatMap((v) => (v.role ? [v.role] : [])));
  return [
    { id: 'account', title: text('Account', 'Nalog'), note: text('Your linked accounts and how the coach talks to you.', 'Tvoji povezani nalozi i kako trener razgovara s tobom.'), said: [], stored: i.players.length, seen: i.players.map((p) => ({ id: p.playerId, text: p.riotId ? text(p.riotId, p.riotId) : text('TFT journal on this computer', 'TFT dnevnik na ovom računaru') })) },
    { id: 'game', title: text('Game', 'Igra'), note: text('What is known for each game on its own. League and TFT are never mixed.', 'Šta se zna za svaku igru posebno. League i TFT se nikad ne miješaju.'), said: prefs(['style']), stored: i.matches.length, seen: [{ id: 'lol', text: text(`League of Legends: ${lol} matches, ${i.values.length} analysed`, `League of Legends: ${lol} mečeva, ${i.values.length} analizirano`) }, { id: 'tft', text: text(`TFT: ${tft} matches (sets and queues: ${scopes(i.matches).length})`, `TFT: ${tft} mečeva (setova i queueova: ${scopes(i.matches).length})`) }] },
    { id: 'role', title: text('Role', 'Pozicija'), note: text('Each role is compared only with itself.', 'Svaka pozicija se poredi samo sama sa sobom.'), said: prefs(['role']), stored: roles.reduce((s, x) => s + x[1], 0), seen: roles.map(([k, n]) => ({ id: k, text: text(`${roleName(k).en}: ${n} analysed matches`, `${roleName(k).sr}: ${n} analiziranih mečeva`) })) },
    { id: 'champion', title: text('Champion', 'Šampion'), note: text('Your results and builds on one champion.', 'Tvoji rezultati i buildovi na jednom šampionu.'), said: prefs(['champion', 'build']), stored: new Set(i.values.map((v) => v.championId)).size, seen: championResults(i.values).slice(0, 8).map((c) => ({ id: String(c.id), championId: c.id, text: text(`${c.wins} wins in ${c.matches} matches`, `${c.wins} pobjeda u ${c.matches} mečeva`) })) },
    { id: 'composition', title: text('TFT composition', 'TFT kompozicija'), note: text('By the main trait of your final board, in one set and queue.', 'Po glavnom traitu završne table, u jednom setu i queueu.'), said: prefs(['composition']), stored: f?.game === 'tft' ? comps(f).length : 0, seen: f?.game === 'tft' ? comps(f).slice(0, 8).map((c) => ({ id: c.traitId, traitId: c.traitId, text: text(`${c.matches} matches, average place ${c.placement.toFixed(1)}`, `${c.matches} mečeva, prosječno mjesto ${c.placement.toFixed(1)}`) })) : [] },
    { id: 'match', title: text('Match', 'Meč'), note: text('Finished matches. A deleted match also leaves everything built on it.', 'Završeni mečevi. Obrisan meč nestaje i iz svega što je na njemu građeno.'), said: [], stored: i.matches.length, seen: i.matches.slice(0, 1).map((x) => ({ id: x.identity.matchId, text: x.playedAt ? text(`Newest: ${new Date(x.playedAt).toLocaleDateString('en-GB')}`, `Najnoviji: ${new Date(x.playedAt).toLocaleDateString('sr-Latn')}`) : text('Newest without a date', 'Najnoviji bez datuma') })) },
    { id: 'training', title: text('Training', 'Trening'), note: text('Goals, finished exercises and weekly averages.', 'Ciljevi, urađene vježbe i sedmični prosjeci.'), said: [], stored: own(r.objectives).length + own(r.drills).length + (m?.snapshots.length ?? 0), seen: [{ id: 'goals', text: text(`${own(r.objectives).filter((o) => o.status === 'active').length} goals running, ${own(r.objectives).filter((o) => o.status === 'achieved').length} reached`, `Aktivnih ciljeva: ${own(r.objectives).filter((o) => o.status === 'active').length}, dostignutih: ${own(r.objectives).filter((o) => o.status === 'achieved').length}`) }, { id: 'drills', text: text(`${own(r.drills).length} exercises answered`, `Urađenih vježbi: ${own(r.drills).length}`) }, { id: 'weeks', text: text(`${m?.snapshots.length ?? 0} weekly averages`, `Sedmičnih prosjeka: ${m?.snapshots.length ?? 0}`) }] },
    { id: 'conversation', title: text('Conversations', 'Razgovori'), note: text('Kept on this computer. The newest 40 stay.', 'Čuvaju se na ovom računaru. Ostaje najnovijih 40.'), said: [], stored: r.conversations.length, seen: [{ id: 'conv', text: text(`${r.conversations.length} conversations, ${r.conversations.flatMap((c) => c.messages).filter((x) => x.feedback).length} answers rated`, `Razgovora: ${r.conversations.length}, ocijenjenih odgovora: ${r.conversations.flatMap((c) => c.messages).filter((x) => x.feedback).length}`) }] },
  ];
}
