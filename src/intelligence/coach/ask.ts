import { compareMeans, confidenceFor, mean, type AnalysisConfidence } from '../core/index.ts';
import { ANALYZERS, championResults, clock, formatValue, labelOf, signed, text, type LolMatchValues, type Text } from '../lol/index.ts';
import { reviewEconomy, roundLabel, type TftMatch } from '../tft/index.ts';
import { comps, playerDna, roleName } from './dna.ts';
import type { Facts, LolFacts, TftFacts } from './facts.ts';
import { measureOf, points } from './measure.ts';
import { looseComponents, patterns, type Pattern } from './patterns.ts';
import { checkPreferences } from './preferences.ts';
import { plan } from './training.ts';
import { voiced, type Mood } from './voice.ts';
import { MAX_LINES, type Conversation, type FactRef } from './store.ts';

/**
 * Answers from rules. The question only decides WHICH facts are looked up; every fact carries the match
 * and moment it comes from, and a question the data cannot answer gets told so.
 */
export const INTENTS = {
  last_losses: text('Why did I lose my last three matches?', 'Zašto sam izgubio posljednja tri meča?'),
  weakness: text('What is my biggest weakness?', 'Koja mi je najveća slabost?'),
  repeating: text('Which mistakes am I repeating?', 'Koje greške ponavljam?'),
  improving: text('Am I improving?', 'Da li napredujem?'),
  playstyle_pick: text('Which champion suits my playstyle?', 'Koji šampion odgovara mom stilu igre?'),
  lost_lead: text('Show me the moment I lost my advantage.', 'Pokaži mi trenutak kad sam izgubio prednost.'),
  place: text('Why did I finish sixth in TFT?', 'Zašto sam završio šesti u TFT-u?'),
  economy: text('How can I improve my economy?', 'Kako da popravim ekonomiju?'),
  practice: text('What should I practise next?', 'Šta da vježbam sljedeće?'),
  preferences: text('Do my preferences match my results?', 'Da li se ono što volim slaže sa rezultatima?'),
  this_match: text('What decided this match?', 'Šta je odlučilo ovaj meč?'),
  evidence: text('Which matches support that conclusion?', 'Koji mečevi to potvrđuju?'),
  moment: text('Show me the moment in the match.', 'Pokaži mi trenutak u meču.'),
} satisfies Record<string, Text>;
export type Intent = keyof typeof INTENTS;
export const suggested = (game: 'lol' | 'tft', match: boolean): Intent[] => match
  ? (game === 'lol' ? ['this_match', 'lost_lead', 'repeating', 'practice'] : ['this_match', 'economy', 'repeating', 'practice'])
  : game === 'lol' ? ['last_losses', 'weakness', 'repeating', 'improving', 'playstyle_pick', 'lost_lead', 'preferences', 'practice'] : ['place', 'economy', 'last_losses', 'weakness', 'repeating', 'improving', 'playstyle_pick', 'preferences', 'practice'];

export const plainWords = (s: string): string => s.toLowerCase().replace(/đ/g, 'dj').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const LOSS = /\b(los[et]|losing|losses|lost|izgubi\w*|gubim|poraz\w*)\b/;
const RULES: [Intent, RegExp][] = [
  // A question about the answer before it. "Why" asks for reasons, not for the list.
  ['evidence', /^(?!.*\b(why|zasto)\b).*\b(support\w*|evidence|proof|prove[sn]?|based on|dokaz\w*|potvrdju\w*|podrzava\w*|potkreplj\w*|na osnovu)\b/],
  ['moment', /\b(timestamp\w*|time stamp\w*|replay|recording|snimak|snimku|snimka)\b/],
  ['lost_lead', /\b(advantage|my lead|the lead|lost (a|the|my) lead|threw|throw|prednost\w*|vodstv\w*|vodio|bacil[aio]?)\b/],
  ['economy', /\b(economy|econ|interest|gold management|ekonomij\w*|kamat\w*)\b/],
  ['place', /\b(finish\w*|place[d]?|placement|zavrsi\w*|mjest\w*|mest\w*)\b.*\b(first|second|third|fourth|fifth|sixth|seventh|eighth|last|[1-8](st|nd|rd|th)?|prv\w*|drug\w*|trec\w*|cetvrt\w*|pet[iao]\w*|sest\w*|sedm\w*|osm\w*|posljednj\w*)\b|\b(sest|sedm|osm|pet|cetvrt)[iao] u tft/],
  ['last_losses', LOSS],
  ['repeating', /\b(repeat\w*|same mistake|keep (making|doing)|recurring|ponavlja\w*|iste greske|opet)\b/],
  ['weakness', /\b(weak\w*|worst|slabost\w*|najslabij\w*|najgor\w*)\b/],
  ['improving', /\b(improving|getting better|progress|better than|napredujem|napredak|napredov\w*|bolji nego)\b/],
  ['playstyle_pick', /\b(which|what|who|koji|koja|kojeg|koju|sta)\b.*\b(champ\w*|comp\w*|sampion\w*|kompozicij\w*)\b/],
  ['preferences', /\b(prefer\w*|favou?rite|is my build|my build|volim|omiljen\w*|moj build|zelje)\b/],
  ['practice', /\b(practi[cs]e|train\w*|work on|vjezba\w*|vezba\w*|trenira\w*|trening\w*|radim na|poprav\w*)\b/],
  ['this_match', /\b(this (match|game)|what decided|ovaj mec|ovom mecu|odlucilo)\b/],
  ['evidence', /\b(which|what|koji|koje|kojim|kojima)( \w+)? (match(es)?|games?|mec\w*|partij\w*)\b/],
  ['moment', /\b(show|pokazi|where|gdje|gde|when|kada?)\b.*\b(moments?|minute|trenut\w*|minut\w*)\b/],
];
/** Which question it is; null when none fits. No guess is made then. */
export function intentOf(question: string, match: boolean): Intent | null {
  const q = plainWords(question);
  const hit = RULES.find(([, r]) => r.test(q))?.[0] ?? null;
  return match && (hit === 'last_losses' || hit === 'place') ? 'this_match' : hit;
}
const NUMBER: [RegExp, number][] = [[/\b(two|dva|dvije)\b/, 2], [/\b(three|tri)\b/, 3], [/\b(four|cetiri)\b/, 4], [/\b(five|pet)\b/, 5]];
const LAST_ONE = /\b(last|previous|latest|most recent) (match|game|loss)\b|\b(prethodn\w*|prosl\w*|zadnj\w*|posljednj\w*|poslednj\w*) (mec|meca|mecu|partij[ui]|igr[ui]|poraz)\b/;
const howMany = (q: string): number => { const p = plainWords(q), d = /\b([1-5])\b/.exec(p); return d ? Number(d[1]) : NUMBER.find(([r]) => r.test(p))?.[1] ?? (LAST_ONE.test(p) ? 1 : 3); };
const PLACES = [/\b(first|1st|prv\w*)\b/, /\b(second|2nd|drug\w*)\b/, /\b(third|3rd|trec\w*)\b/, /\b(fourth|4th|cetvrt\w*)\b/, /\b(fifth|5th|pet[iao]\w*)\b/, /\b(sixth|6th|sest\w*)\b/, /\b(seventh|7th|sedm\w*)\b/, /\b(eighth|8th|last|osm\w*|posljednj\w*)\b/];
export function placeIn(q: string): number | null {
  const p = plainWords(q), d = /\b([1-8])\b/.exec(p), i = PLACES.findIndex((r) => r.test(p));
  return i >= 0 ? i + 1 : d ? Number(d[1]) : null;
}

export interface Names { champion: (id: number) => string; item: (id: number) => string; trait: (id: string) => string }
export interface Reply { intent: Intent | null; status: 'ok' | 'not_enough_data'; lines: Text[]; facts: FactRef[]; confidence: AnalysisConfidence['level']; next: Intent[];
  /** Set instead of `intent` when the answer is not from matches (voice/knowledge.ts). */
  topic?: string }

class Draft {
  facts: FactRef[] = [];
  /** A line that is a fact: shown to the player and allowed as evidence. */
  fact(t: Text, o: { matchId?: string; tMs?: number | null; round?: string | null } = {}): Text {
    this.facts.push({ id: `f${this.facts.length + 1}`, text: t, matchId: o.matchId ?? null, tMs: o.tMs ?? null, round: o.round ?? null });
    return t;
  }
}
const ORDER_ONLY = text('This is the order of events. A loss usually has more reasons than the data shows.', 'Ovo je redoslijed događaja. Poraz obično ima više razloga nego što podaci pokazuju.');
const day = (at: number | null, lang: 'en' | 'sr') => (at === null ? '' : ` (${new Date(at).toLocaleDateString(lang === 'sr' ? 'sr-Latn' : 'en-GB', { day: 'numeric', month: 'numeric' })})`);

const SERBIAN = /\b(zasto|sta|sto|koj[aieu]\w*|kako|kad[a]?|gdje|gde|sam|mi|moj\w*|moje|mec\w*|izgubi\w*|gubim|pokazi|napredujem|najvec\w*|gresk\w*|da li|je li|u|na)\b/g;
const ENGLISH = /\b(why|what|which|how|when|where|who|did|do|does|am|is|are|my|me|i|the|match(es)?|games?|lose|lost|show|improving|mistakes?)\b/g;
/** The language a question was typed in; null when its words do not tell. */
export function askedIn(question: string): 'en' | 'sr' | null {
  if (/[čćžšđ]/i.test(question)) return 'sr';
  const p = plainWords(question), sr = p.match(SERBIAN)?.length ?? 0, en = p.match(ENGLISH)?.length ?? 0;
  return sr === en ? null : sr > en ? 'sr' : 'en';
}

/** The answer a follow-up question is about: the newest one in the conversation that rests on facts. */
export interface Earlier { topic: string | null; facts: FactRef[] }
export const earlier = (c: Pick<Conversation, 'messages'> | null | undefined): Earlier | null => c?.messages.filter((m) => m.by === 'coach' && m.facts.length > 0 && m.topic !== 'evidence' && m.topic !== 'moment').slice(-1)[0] ?? null;

export function answerQuestion(question: string, f: Facts, o: { names: Names; matchId?: string | null; intent?: Intent; earlier?: Earlier | null }): Reply {
  const intent = o.intent ?? intentOf(question, !!o.matchId), d = new Draft(), p = f.record.settings.personality;
  const done = (mood: Mood, lines: Text[], level: AnalysisConfidence['level']): Reply => ({ intent, status: mood === 'no_data' ? 'not_enough_data' : 'ok', lines: voiced(p, mood, lines), facts: d.facts, confidence: level, next: suggested(f.game, !!o.matchId).filter((x) => x !== intent).slice(0, 3) });
  if (intent === null) return done('no_data', [text('This question cannot be read from your matches. These can:', 'Na ovo pitanje tvoji mečevi nemaju odgovor. Na ova imaju:'), ...suggested(f.game, !!o.matchId).slice(0, 4).map((x) => INTENTS[x])], 'insufficient');
  const n = f.game === 'lol' ? f.values.length : f.matches.length;
  const few = (need: number): Reply => done('no_data', [text(`This needs ${need} finished matches here. Found: ${n}.`, `Za ovo treba završenih mečeva: ${need}. Nađeno: ${n}.`)], 'insufficient');

  switch (intent) {
    case 'evidence': return evidence(f, o, d, done);
    case 'moment': return moment(f, o, d, done);
    case 'last_losses': return f.game === 'lol' ? lolLosses(howMany(question), f, o.names, d, done) : tftLosses(howMany(question), f, d, done);
    case 'this_match': {
      if (f.game === 'lol') { const m = f.all.find((v) => v.matchId === o.matchId) ?? f.values[0]; return m ? done(m.win ? 'neutral' : 'work', [...oneLol(m, f, o.names, d), ORDER_ONLY], 'low') : few(1); }
      const m = f.matches.find((x) => x.identity.matchId === o.matchId) ?? f.matches[0];
      return m ? done('work', [...oneTft(m, f, d), ORDER_ONLY], 'low') : few(1);
    }
    case 'place': {
      if (f.game !== 'tft') return done('no_data', [text('Open the TFT coach for this question.', 'Za ovo pitanje otvori TFT trenera.')], 'insufficient');
      const place = placeIn(question), m = f.matches.find((x) => x.stats.placement !== null && (place === null || x.stats.placement === place));
      return m ? done('work', [...oneTft(m, f, d), ORDER_ONLY], 'low') : done('no_data', [text(`There is no saved match in place ${place ?? '?'} for this set and queue.`, `Za ovaj set i queue nema sačuvanog meča sa mjestom ${place ?? '?'}.`)], 'insufficient');
    }
    case 'weakness': {
      if (n < 10) return few(10);
      const w = patterns(f).find((x) => x.status === 'pattern');
      if (w) return done('work', patternLines(w, d), w.confidence.level);
      const down = playerDna(f).filter((r) => r.change === 'worse');
      return down.length ? done('work', [...down.slice(0, 2).map((r) => d.fact(text(`${r.label.en} got worse in your last 10 matches. Average: ${r.value!.en}.`, `${r.label.sr}: lošije u posljednjih 10 mečeva. Prosjek: ${r.value!.sr}.`)))], 'low')
        : done('neutral', [text('No single weakness stands out: nothing repeats in 30% or more of your last 20 matches.', 'Nijedna slabost se ne ističe: ništa se ne ponavlja u 30% ili više tvojih posljednjih 20 mečeva.')], confidenceFor(n).level);
    }
    case 'repeating': {
      if (n < 10) return few(10);
      const l = patterns(f).filter((x) => x.status === 'pattern').slice(0, 3);
      return l.length ? done('work', l.flatMap((x) => patternLines(x, d, 2)), l[0]!.confidence.level) : done('good', [text('No mistake repeats in 30% or more of your last 20 matches.', 'Nijedna greška se ne ponavlja u 30% ili više tvojih posljednjih 20 mečeva.')], confidenceFor(n).level);
    }
    case 'improving': return improving(f, d, done, few);
    case 'playstyle_pick': return f.game === 'lol' ? pick(f, o.names, d, done) : pickComp(f, o.names, d, done);
    case 'lost_lead': return f.game === 'lol' ? lostLead(f, o, d, done) : done('no_data', [text('TFT data has no lead over time. A round log or a recording shows where your health dropped.', 'TFT podaci nemaju prednost kroz vrijeme. Zapis rundi ili snimak pokazuje gdje ti je pao health.')], 'insufficient');
    case 'economy': return f.game === 'tft' ? economy(f, d, done, few) : lolEconomy(f, d, done, few);
    case 'practice': {
      const pl = plan(f), goal = pl.fiveMatch[0] ?? pl.special[0];
      return goal ? done('work', [d.fact(goal.title), d.fact(goal.why), goal.exercise], 'medium') : done('no_data', [pl.missing ?? text('Nothing stands out right now.', 'Trenutno se ništa ne ističe.')], 'insufficient');
    }
    case 'preferences': {
      const l = checkPreferences(f);
      if (!l.length) return done('no_data', [text('You have not told me yet what you like to play. Add it under Memory, and I will compare it with your matches.', 'Još mi nisi rekao šta voliš da igraš. Dodaj to u Pamćenju, pa ću uporediti sa tvojim mečevima.')], 'insufficient');
      return done('neutral', l.slice(0, 4).flatMap((x) => [d.fact(x.observed), x.advice]), l[0]!.confidence.level);
    }
  }
}
type Done = (mood: Mood, lines: Text[], level: AnalysisConfidence['level']) => Reply;

function patternLines(p: Pattern, d: Draft, max = 3): Text[] {
  const out = [d.fact(text(`${p.label.en}: ${p.occurrences} times, in ${p.hits} of ${p.relevant} matches. ${p.rule.en}`, `${p.label.sr}: ${p.occurrences} puta, u ${p.hits} od ${p.relevant} mečeva. ${p.rule.sr}`))];
  for (const m of p.moments.slice(0, max)) d.fact(m.text, { matchId: m.matchId, tMs: m.tMs, round: m.round });
  if (p.trend && p.trend.direction !== 'no_clear_change') out.push(d.fact(p.trend.direction === 'less' ? text('It happens less often in your last 10 matches than before.', 'U posljednjih 10 mečeva dešava se rjeđe nego prije.') : text('It happens more often in your last 10 matches than before.', 'U posljednjih 10 mečeva dešava se češće nego prije.')));
  if (p.association) out.push(d.fact(p.association.text));
  out.push(p.caution, text(`Try this: ${p.exercise.en}`, `Probaj ovo: ${p.exercise.sr}`));
  return out;
}

/** What one match shows, worst first. */
function flags(m: LolMatchValues): { id: string; value: number }[] {
  return Object.entries(m.values).filter(([id, v]) => ANALYZERS.get(id)?.flag?.(v)).map(([id, value]) => ({ id, value }));
}
function oneLol(m: LolMatchValues, f: LolFacts, names: Names, d: Draft, most = 2): Text[] {
  const full = f.full.find((x) => x.report.matchId === m.matchId), out: Text[] = [], champ = m.championId === null ? '' : names.champion(m.championId), res = m.win === null ? text('result not known', 'rezultat nije poznat') : m.win ? text('won', 'pobjeda') : text('lost', 'poraz');
  out.push(d.fact(text(`${champ || 'Match'}${day(m.playedAt, 'en')}, ${roleName(m.role).en}: ${res.en}.`, `${champ || 'Meč'}${day(m.playedAt, 'sr')}, ${roleName(m.role).sr}: ${res.sr}.`), { matchId: m.matchId }));
  const swing = full?.report.story.filter((s) => s.kind === 'swing' && s.good === false).sort((a, b) => Number(b.title.en.replace(/\D/g, '')) - Number(a.title.en.replace(/\D/g, '')))[0];
  if (swing) out.push(d.fact(text(`The biggest turn against you ended at ${clock(swing.tMs)}. ${swing.evidence[0]!.en}`, `Najveći preokret protiv tebe završio se u ${clock(swing.tMs)}. ${swing.evidence[0]!.sr}`), { matchId: m.matchId, tMs: swing.tMs }));
  const gold = full?.report.teamGold.slice(-1)[0];
  if (most > 2 && gold) out.push(d.fact(text(`Team gold difference at the last sample: ${signed(gold.diff)}.`, `Razlika u zlatu timova na posljednjem uzorku: ${signed(gold.diff)}.`), { matchId: m.matchId, tMs: gold.tMs }));
  if (most > 2) for (const s of full?.report.story.filter((x) => x.good === false && x.kind === 'objective').slice(0, 4) ?? []) out.push(d.fact(text(`${clock(s.tMs)}: ${s.title.en}.`, `${clock(s.tMs)}: ${s.title.sr}.`), { matchId: m.matchId, tMs: s.tMs }));
  for (const x of flags(m).slice(0, most)) {
    const a = ANALYZERS.get(x.id)!, ev = full?.report.metrics.find((y) => y.id === x.id)?.evidence[0];
    out.push(d.fact(text(`${a.label.en}: ${formatValue(a.unit, x.value)}.`, `${a.label.sr}: ${formatValue(a.unit, x.value)}.`), { matchId: m.matchId, tMs: ev?.tMs ?? null }));
  }
  if (!full) out.push(text('Only the numbers of this match are still stored, so there are no moments to open.', 'Od ovog meča su ostali samo brojevi, pa nema trenutaka za otvaranje.'));
  return out;
}
const NOT_LOST = text('You did not lose your previous match. This is your last loss.', 'Prethodni meč nisi izgubio. Ovo je tvoj posljednji poraz.');
function lolLosses(want: number, f: LolFacts, names: Names, d: Draft, done: Done): Reply {
  const lost = f.all.filter((v) => v.win === false).slice(0, want);
  if (!lost.length) return done('no_data', [text('There is no analysed loss stored.', 'Nema sačuvanog analiziranog poraza.')], 'insufficient');
  const lines = lost.flatMap((m) => oneLol(m, f, names, d, want === 1 ? 4 : 2));
  if (want === 1 && f.all[0]!.win === true) lines.unshift(NOT_LOST);
  const n = new Map<string, number>();
  for (const m of lost) for (const x of flags(m)) n.set(x.id, (n.get(x.id) ?? 0) + 1);
  const both = [...n].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1])[0];
  if (lost.length > 1) lines.push(both ? d.fact(text(`What they share: ${labelOf(both[0]).en} is marked in ${both[1]} of ${lost.length}.`, `Zajedničko: ${labelOf(both[0]).sr}, označeno u ${both[1]} od ${lost.length}.`)) : text('They do not share one marked mistake.', 'Nemaju jednu zajedničku označenu grešku.'));
  if (lost.length < want) lines.push(text(`Only ${lost.length} losses are stored.`, `Sačuvanih poraza: ${lost.length}.`));
  return done('work', [...lines, ORDER_ONLY], 'low');
}

function oneTft(m: TftMatch, f: TftFacts, d: Draft, max = MAX_LINES - 4): Text[] {
  const id = m.identity.matchId, s = m.stats, out = [d.fact(text(`Place ${s.placement ?? '?'}${day(m.playedAt, 'en')}, level ${s.level ?? '?'}, out in round ${roundLabel(s.lastRound) ?? '?'}.`, `Mjesto ${s.placement ?? '?'}${day(m.playedAt, 'sr')}, nivo ${s.level ?? '?'}, kraj u rundi ${roundLabel(s.lastRound) ?? '?'}.`), { matchId: id, round: roundLabel(s.lastRound) })];
  const log = f.logs.find((l) => l.matchId === id) ?? null, rules = f.rules && f.rules.set === m.patch.tftSet ? f.rules : null;
  // Three lines below are not from the economy review.
  for (const r of reviewEconomy(m, log, rules)) if (r.status === 'look' && out.length < max - 3) out.push(d.fact(text(`${r.title.en}: ${r.detail.en}`, `${r.title.sr}: ${r.detail.sr}`), { matchId: id, round: r.rounds[0] ?? null }));
  const loose = looseComponents(m);
  if (loose !== null && loose >= 2) out.push(d.fact(text(`${loose} components were never combined on your final board.`, `Na završnoj tabli je ostalo nespojenih komponenti: ${loose}.`), { matchId: id }));
  const weak = s.units?.filter((u) => u.stars === 1).length ?? null;
  if (weak !== null && s.units!.length) out.push(d.fact(text(`${weak} of ${s.units!.length} units on the final board had one star.`, `Na završnoj tabli jednu zvjezdicu je imalo ${weak} od ${s.units!.length} jedinica.`), { matchId: id }));
  if (!log) out.push(text('Riot only sends the end of a TFT match. A round log or a recording is needed to see when it turned.', 'Riot šalje samo kraj TFT meča. Da se vidi kad se okrenulo, treba zapis rundi ili snimak.'));
  return out;
}
function tftLosses(want: number, f: TftFacts, d: Draft, done: Done): Reply {
  const lost = f.matches.filter((m) => m.stats.placement !== null && m.stats.placement > 4).slice(0, want);
  if (!lost.length) return done('no_data', [text('There is no saved match below the top four in this set and queue.', 'U ovom setu i queueu nema sačuvanog meča ispod top 4.')], 'insufficient');
  const top = want === 1 ? f.matches[0]!.stats.placement : null;
  return done('work', [...(top !== null && top <= 4 ? [text('Your previous match was a top four. This is the last one below it.', 'Prethodni meč ti je bio top 4. Ovo je posljednji ispod toga.')] : []), ...lost.flatMap((m) => oneTft(m, f, d, Math.floor((MAX_LINES - 5) / lost.length))), ORDER_ONLY], 'low');
}

/** "Lee Sin (24/12)" or "Place 6 (24/12)". */
function named(matchId: string, f: Facts, names: Names): Text | null {
  if (f.game === 'lol') {
    const m = f.all.find((v) => v.matchId === matchId), c = m?.championId ? names.champion(m.championId) : null;
    return m ? text(`${c ?? 'Match'}${day(m.playedAt, 'en')}`, `${c ?? 'Meč'}${day(m.playedAt, 'sr')}`) : null;
  }
  const m = f.matches.find((x) => x.identity.matchId === matchId);
  return m ? text(`Place ${m.stats.placement ?? '?'}${day(m.playedAt, 'en')}`, `Mjesto ${m.stats.placement ?? '?'}${day(m.playedAt, 'sr')}`) : null;
}
const ASK_FIRST = text('Ask a question about your matches first. Then I can show the matches and moments behind the answer.', 'Prvo postavi pitanje o svojim mečevima. Onda mogu da pokažem mečeve i trenutke iza odgovora.');

/** The matches the answer before was counted from. Counted again, so nothing is listed that is not in the data. */
function evidence(f: Facts, o: { names: Names; earlier?: Earlier | null }, d: Draft, done: Done): Reply {
  const e = o.earlier;
  if (!e) return done('no_data', [ASK_FIRST], 'insufficient');
  if (e.topic === 'improving') {
    const t = trends(f);
    // One value is listed: the clearest change, or the first when nothing changed.
    const x = t.find((y) => y.clear) ?? t[0];
    if (x) return done('neutral', [
      text(`${x.label.en} in the 20 matches that were compared, newest first. The first 10 are "your last 10 matches".`, `${x.label.sr} u 20 upoređenih mečeva, od najnovijeg. Prvih 10 su „posljednjih 10 mečeva“.`),
      ...x.points.map((p) => { const n = named(p.matchId, f, o.names) ?? text('Match', 'Meč'); return d.fact(text(`${n.en}: ${x.format(p.value)}.`, `${n.sr}: ${x.format(p.value)}.`), { matchId: p.matchId }); }),
    ], 'medium');
  }
  const pattern = e.topic === 'repeating' || e.topic === 'weakness' ? patterns(f).filter((p) => p.status === 'pattern').slice(0, e.topic === 'weakness' ? 1 : 3) : [];
  const lines: Text[] = [];
  if (pattern.length) {
    const each = Math.floor((MAX_LINES - 6) / pattern.length);
    for (const p of pattern) {
      lines.push(text(`${p.label.en}, in ${p.hits} of ${p.relevant} matches:`, `${p.label.sr}, u ${p.hits} od ${p.relevant} mečeva:`));
      for (const id of p.matchIds.slice(0, each - 2)) {
        const n = named(id, f, o.names), at = p.moments.find((m) => m.matchId === id);
        if (n) lines.push(d.fact(text(`${n.en}.`, `${n.sr}.`), { matchId: id, tMs: at?.tMs ?? null, round: at?.round ?? null }));
      }
      if (p.matchIds.length > each - 2) lines.push(text(`And ${p.matchIds.length - each + 2} more.`, `I još ${p.matchIds.length - each + 2}.`));
    }
  } else for (const id of [...new Set(e.facts.flatMap((x) => x.matchId ?? []))].slice(0, 20)) {
    const n = named(id, f, o.names), about = e.facts.find((x) => x.matchId === id)!;
    if (n) lines.push(d.fact(text(`${n.en}.`, `${n.sr}.`), { matchId: id, tMs: about.tMs, round: about.round }));
  }
  return d.facts.length ? done('neutral', lines, 'medium') : done('no_data', [text('That answer is an average of all your matches here, not of single ones.', 'Taj odgovor je prosjek svih tvojih mečeva ovdje, a ne pojedinačnih.')], 'insufficient');
}

/** Moments with a time, from the answer before; otherwise from its matches; otherwise from the newest match. */
function moment(f: Facts, o: { names: Names; matchId?: string | null; earlier?: Earlier | null }, d: Draft, done: Done): Reply {
  const at = (id: string, t: Text, tMs: number | null, round: string | null): Text => {
    const n = named(id, f, o.names) ?? text('Match', 'Meč'), w = tMs !== null ? clock(tMs) : round;
    // The sentence of an answer can already start with its time.
    const bare = (s: string) => (s.startsWith(`${w}: `) ? s.slice(`${w}: `.length) : s);
    return d.fact(text(`${n.en}, ${w}: ${bare(t.en)}`, `${n.sr}, ${w}: ${bare(t.sr)}`), { matchId: id, tMs, round });
  };
  const e = o.earlier, lines = (e?.facts ?? []).filter((x) => x.matchId !== null && (x.tMs !== null || x.round !== null)).slice(0, 6).map((x) => at(x.matchId!, x.text, x.tMs, x.round));
  if (!lines.length && f.game === 'lol') {
    const from = new Set((e?.facts ?? []).flatMap((x) => x.matchId ?? [])), list = o.matchId ? f.full.filter((x) => x.report.matchId === o.matchId) : from.size ? f.full.filter((x) => from.has(x.report.matchId)) : f.full.slice(0, 1);
    for (const { report: r } of list) for (const s of r.story.filter((x) => x.good === false && x.kind !== 'swing')) if (lines.length < 6) lines.push(at(r.matchId, text(`${s.title.en}.`, `${s.title.sr}.`), s.tMs, null));
  }
  if (!lines.length) return done('no_data', [f.game === 'tft' ? text('Riot sends no moments of a TFT match. Add a round log, or a recording in Video review, to have something to open.', 'Riot ne šalje trenutke TFT meča. Dodaj zapis rundi ili snimak u Pregledu snimka da bi bilo šta da se otvori.') : text('No stored moment belongs to this. It needs a match with a timeline.', 'Uz ovo nema sačuvanog trenutka. Potreban je meč sa timeline-om.')], 'insufficient');
  const film = d.facts.some((x) => f.recordings.some((r) => r.games.some((g) => g.link?.matchId === x.matchId)));
  return done('neutral', [...lines, film ? text('Open a moment to see it in your recording.', 'Otvori trenutak da ga vidiš na svom snimku.') : text('Open a moment to see it on the timeline of the match. With a linked recording it opens there too.', 'Otvori trenutak da ga vidiš na timeline-u meča. Uz povezan snimak otvara se i na njemu.')], 'medium');
}

const TREND = { JUNGLE: ['jungle_cs_per_min', 'deaths_before_objectives', 'objective_participation', 'deaths_per_10'], UTILITY: ['vision_per_min', 'wards_before_objectives', 'deaths_per_10'], OTHER: ['cs_per_min', 'gold_diff_15', 'deaths_per_10', 'deaths_before_objectives'], TFT: ['tft_placement', 'tft_top4', 'tft_gold_left'] };
/** Last 10 matches against the 10 before, for each value of the role that has 20. */
function trends(f: Facts) {
  const keys = f.game === 'tft' ? TREND.TFT : f.role === 'JUNGLE' ? TREND.JUNGLE : f.role === 'UTILITY' ? TREND.UTILITY : TREND.OTHER;
  return keys.flatMap((k) => {
    const m = measureOf(k)!, all = points(f, k).filter((p) => f.game === 'tft' || p.role === f.role).slice(0, 20), v = all.map((p) => p.value);
    if (v.length < 20) return [];
    const [a, b] = [v.slice(10, 20), v.slice(0, 10)], c = compareMeans(a, b);
    return [{ label: m.label, format: m.format, before: mean(a), now: mean(b), clear: c.clear, good: c.diff > 0 === (m.better === 'higher'), points: all }];
  });
}
function improving(f: Facts, d: Draft, done: Done, few: (n: number) => Reply): Reply {
  let up = 0, down = 0;
  const lines = trends(f).map((m) => {
    const good = m.good;
    if (m.clear) { if (good) up++; else down++; }
    const w = !m.clear ? text('no clear change', 'nema jasne promjene') : good ? text('better', 'bolje') : text('worse', 'lošije');
    return d.fact(text(`${m.label.en}: ${m.format(m.before)} before, ${m.format(m.now)} in your last 10 matches: ${w.en}.`, `${m.label.sr}: ${m.format(m.before)} ranije, ${m.format(m.now)} u posljednjih 10 mečeva: ${w.sr}.`));
  });
  if (!lines.length) return few(20);
  const head = up && !down ? text('Yes, in part of what is measured.', 'Da, u dijelu onoga što se mjeri.') : down && !up ? text('Not right now.', 'Trenutno ne.') : up && down ? text('In some things yes, in others no.', 'U nekim stvarima da, u drugim ne.') : text('No clear change yet. Ten matches move slowly, so this is normal.', 'Još nema jasne promjene. Deset mečeva se sporo pomjera, pa je to normalno.');
  return done(up > down ? 'good' : down ? 'work' : 'neutral', [head, ...lines], 'medium');
}

function pick(f: LolFacts, names: Names, d: Draft, done: Done): Reply {
  const mine = championResults(f.values);
  if (!mine.length) return done('no_data', [text('This needs at least 5 analysed matches on one champion.', 'Za ovo treba najmanje 5 analiziranih mečeva na jednom šampionu.')], 'insufficient');
  const style = playerDna(f).filter((r) => r.status === 'ok' && ['aggression', 'farming', 'teamfights', 'objectives'].includes(r.id));
  const sorted = [...mine].sort((a, b) => b.interval[0] - a.interval[0]);
  return done('neutral', [
    ...sorted.slice(0, 3).map((m) => d.fact(text(`${names.champion(m.id)}: ${m.wins} wins in ${m.matches} matches. The true rate is probably between ${Math.round(m.interval[0])}% and ${Math.round(m.interval[1])}%.`, `${names.champion(m.id)}: ${m.wins} pobjeda u ${m.matches} mečeva. Stvarni procenat je vjerovatno između ${Math.round(m.interval[0])}% i ${Math.round(m.interval[1])}%.`))),
    ...style.slice(0, 3).map((r) => d.fact(text(`${r.label.en}: ${r.value!.en}.`, `${r.label.sr}: ${r.value!.sr}.`))),
    text('This ranks the champions you already play. There is no tested way yet to match a new champion to a playstyle, so I will not name one.', 'Ovo poredi šampione koje već igraš. Još nema provjerenog načina da se novi šampion spoji sa stilom igre, pa ga neću ni navesti.'),
  ], confidenceFor(sorted[0]!.matches).level);
}
function pickComp(f: TftFacts, names: Names, d: Draft, done: Done): Reply {
  const c = comps(f).filter((x) => x.matches >= 5).sort((a, b) => b.top4.low - a.top4.low);
  if (!c.length) return done('no_data', [text('This needs at least 5 matches with the same main trait.', 'Za ovo treba najmanje 5 mečeva sa istim glavnim traitom.')], 'insufficient');
  return done('neutral', [...c.slice(0, 3).map((x) => d.fact(text(`${names.trait(x.traitId)}: average place ${x.placement.toFixed(1)} in ${x.matches} matches, top 4 in ${Math.round(x.top4.value * 100)}%.`, `${names.trait(x.traitId)}: prosječno mjesto ${x.placement.toFixed(1)} u ${x.matches} mečeva, top 4 u ${Math.round(x.top4.value * 100)}%.`))), text('These are your own results, not a ranking of the comps.', 'Ovo su tvoji rezultati, a ne rang kompozicija.')], confidenceFor(c[0]!.matches).level);
}

function lostLead(f: LolFacts, o: { names: Names; matchId?: string | null }, d: Draft, done: Done): Reply {
  const list = o.matchId ? f.full.filter((x) => x.report.matchId === o.matchId) : f.full;
  for (const { report: r, record } of list) {
    const g = r.teamGold, top = g.reduce((a, b) => (b.diff > a.diff ? b : a), g[0] ?? { tMs: 0, diff: 0 });
    if (top.diff < 1000) continue;
    const gone = g.find((x) => x.tMs > top.tMs && x.diff <= 0);
    if (!gone) continue;
    // The steepest stretch of three minutes between the peak and the moment it was gone.
    const span = g.filter((x) => x.tMs >= top.tMs && x.tMs <= gone.tMs);
    let worst = { from: span[0]!, to: span[span.length - 1]!, drop: 0 };
    for (const a of span) for (const b of span) if (b.tMs > a.tMs && b.tMs - a.tMs <= 190_000 && a.diff - b.diff > worst.drop) worst = { from: a, to: b, drop: a.diff - b.diff };
    const champ = record.participants.find((p) => p.id === record.me)!.championId, id = r.matchId;
    const inside = r.story.filter((s) => s.good === false && s.kind !== 'swing' && s.tMs >= worst.from.tMs && s.tMs <= worst.to.tMs).slice(0, 4);
    return done('work', [
      d.fact(text(`${champ ? o.names.champion(champ) : 'Match'}${day(record.playedAt, 'en')}: your team's biggest lead was ${signed(top.diff)} gold at ${clock(top.tMs)}, and it was gone at ${clock(gone.tMs)}.`, `${champ ? o.names.champion(champ) : 'Meč'}${day(record.playedAt, 'sr')}: najveća prednost tvog tima bila je ${signed(top.diff)} zlata u ${clock(top.tMs)}, a nestala je do ${clock(gone.tMs)}.`), { matchId: id, tMs: top.tMs }),
      d.fact(text(`Most of it went between ${clock(worst.from.tMs)} and ${clock(worst.to.tMs)}: ${signed(-worst.drop)}.`, `Najviše je otišlo između ${clock(worst.from.tMs)} i ${clock(worst.to.tMs)}: ${signed(-worst.drop)}.`), { matchId: id, tMs: worst.from.tMs }),
      ...inside.map((s) => d.fact(text(`${clock(s.tMs)}: ${s.title.en}.`, `${clock(s.tMs)}: ${s.title.sr}.`), { matchId: id, tMs: s.tMs })),
      text('This is the lead of the whole team. What happened in that stretch is listed, not blamed on one moment.', 'Ovo je prednost cijelog tima. Navedeno je šta se u tom periodu desilo, a ne da je jedan trenutak kriv.'),
    ], 'medium');
  }
  return done('no_data', [f.full.length ? text(`In ${o.matchId ? 'this match' : `your ${list.length} newest full matches`} no team lead of 1000 gold or more disappeared.`, o.matchId ? 'U ovom meču nije nestala prednost od 1000 ili više zlata.' : `U tvojih ${list.length} najnovijih kompletnih mečeva nije nestala prednost od 1000 ili više zlata.`) : text('This needs a match with a timeline.', 'Za ovo treba meč sa timeline-om.')], 'insufficient');
}

function economy(f: TftFacts, d: Draft, done: Done, few: (n: number) => Reply): Reply {
  if (f.matches.length < 5) return few(5);
  const ids = ['tft_unspent_gold', 'tft_missed_interest', 'tft_idle_gold', 'tft_late_stabilization'], l = patterns(f).filter((p) => ids.includes(p.id)), hit = l.filter((p) => p.hits > 0).sort((a, b) => b.hits / b.relevant - a.hits / a.relevant);
  const gold = points(f, 'tft_gold_left').slice(0, 20).map((p) => p.value), logs = f.logs.filter((x) => f.matches.some((m) => m.identity.matchId === x.matchId)).length;
  const lines: Text[] = [];
  if (gold.length) lines.push(d.fact(text(`When you are eliminated you have ${mean(gold).toFixed(0)} gold left on average, over ${gold.length} matches.`, `Kad ispadneš ostane ti u prosjeku ${mean(gold).toFixed(0)} zlata, kroz ${gold.length} mečeva.`)));
  for (const p of hit.slice(0, 2)) lines.push(...patternLines(p, d, 2));
  if (!hit.length) lines.push(text('Nothing in the available numbers is marked.', 'U dostupnim brojevima ništa nije označeno.'));
  if (logs < 3) lines.push(text(`Interest, rolls and level timing need round logs. You have ${logs}. Add one in Match history, or read a recording.`, `Kamata, rollovi i tajming nivoa traže zapise rundi. Imaš ih ${logs}. Dodaj jedan u istoriji mečeva ili pročitaj snimak.`));
  return done(hit.length ? 'work' : 'neutral', lines, hit[0]?.confidence.level ?? 'low');
}
function lolEconomy(f: LolFacts, d: Draft, done: Done, few: (n: number) => Reply): Reply {
  if (f.values.length < 5) return few(5);
  const keys = f.role === 'JUNGLE' ? ['jungle_cs_per_min', 'first_clear_cs', 'quiet_minutes', 'gold_diff_15'] : ['cs_per_min', 'gold_diff_10', 'gold_diff_15'];
  const lines = keys.flatMap((k) => { const m = measureOf(k)!, v = points(f, k).filter((p) => p.role === f.role).slice(0, 20).map((p) => p.value); return v.length >= 5 ? [d.fact(text(`${m.label.en}: ${m.format(mean(v))} on average in ${v.length} matches.`, `${m.label.sr}: u prosjeku ${m.format(mean(v))} u ${v.length} mečeva.`))] : []; });
  const p = patterns(f).find((x) => ['quiet_farming', 'cs_behind', 'small_recalls'].includes(x.id) && x.hits > 0);
  return lines.length ? done('work', [...lines, ...(p ? patternLines(p, d, 2) : [])], confidenceFor(f.values.length).level) : few(5);
}
