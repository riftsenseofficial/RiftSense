import { compareMeans, confidenceFor, mean, type AnalysisConfidence } from '../core/index.ts';
import { ANALYZERS, text, type LolMatchValues, type Text } from '../lol/index.ts';
import { reviewEconomy, roundLabel, type AnalyzerId, type TftMatch } from '../tft/index.ts';
import { clipOf, type ClipRef, type Facts, type LolFacts, type TftFacts } from './facts.ts';

/**
 * Mistakes that come back. A pattern is counted, never guessed: every rule says when a match can be
 * checked at all, and a match without that data is left out instead of counting as "fine".
 * What happened together is reported as exactly that. Nothing here proves a cause.
 */
export const PATTERN_RULES = {
  /** Newest checkable matches that are looked at. */
  window: 20,
  /** Checkable matches needed before anything is called a pattern. */
  minMatches: 10,
  minHits: 3,
  minShare: 0.3,
  /** Matches on each side of a comparison of results. */
  minCompare: 5,
};

export interface PatternMoment { matchId: string; playedAt: number | null; tMs: number | null; round: string | null; text: Text; clip: ClipRef | null }
export interface Association {
  /** Wins (LoL) or average place (TFT) with and without it. */
  with: { value: number; matches: number }; without: { value: number; matches: number };
  unit: 'win_rate' | 'placement';
  /** Larger than normal differences between matches. Still not a cause. */
  clear: boolean;
  text: Text;
}
export interface Pattern {
  id: string; game: 'lol' | 'tft'; label: Text;
  /** Exactly what is counted. */
  rule: Text;
  /** "pattern" = often enough; "seen" = it happened, but not often enough or in too few matches. */
  status: 'pattern' | 'seen' | 'not_seen' | 'not_enough';
  /** Single times it happened in the matches counted. */
  occurrences: number;
  /** Matches it happened in, of the matches that could be checked. */
  hits: number; relevant: number;
  matchIds: string[];
  moments: PatternMoment[];
  confidence: AnalysisConfidence;
  /** Newest 10 checkable matches against the 10 before; null when there are not 20. */
  trend: { recent: number; before: number; direction: 'less' | 'more' | 'no_clear_change' } | null;
  association: Association | null;
  /** Other explanations the data cannot rule out. */
  caution: Text;
  exercise: Text;
  /** Values the training plan can measure it with. */
  metric: string;
  target: { comparison: 'at_least' | 'at_most'; value: number };
}

interface Seen { hit: boolean; count: number }
interface Def<M, F> {
  id: string; label: Text; rule: Text; estimated: boolean; caution: Text; exercise: Text; metric: string; target: Pattern['target'];
  only?: (f: F) => boolean;
  /** null = this match cannot be checked. */
  check: (m: M, f: F) => Seen | null;
  moments: (m: M, f: F) => { tMs: number | null; round: string | null; text: Text }[];
}

// ------------------------------------------------------------------ League of Legends

const value = (id: string, hit: (v: number) => boolean, count: (v: number) => number = () => 1) => (m: LolMatchValues): Seen | null => {
  const v = m.values[id];
  return v === undefined ? null : { hit: hit(v), count: hit(v) ? count(v) : 0 };
};
/** The moments a full match shows for a metric. Older matches keep only their numbers. */
const fromReport = (metric: string, keep: (en: string) => boolean = () => true) => (m: LolMatchValues, f: LolFacts) =>
  (f.full.find((x) => x.report.matchId === m.matchId)?.report.metrics.find((x) => x.id === metric)?.evidence ?? []).filter((e) => keep(e.text.en)).map((e) => ({ tMs: e.tMs, round: null, text: e.text }));
const improvement = (id: string): Text => ANALYZERS.get(id)!.improvement!;
const BEHIND = text('A losing game brings more of it by itself, so it can be a result of being behind as well as a reason for it.', 'Meč koji gubiš sam donosi više ovoga, pa može biti posljedica zaostatka isto koliko i razlog.');

const LOL: Def<LolMatchValues, LolFacts>[] = [
  {
    id: 'deaths_before_objectives', label: text('Deaths before objectives', 'Smrti prije objektiva'), estimated: false, metric: 'deaths_before_objectives', target: { comparison: 'at_most', value: 0 },
    rule: text('You die and the enemy takes a dragon, Herald, Baron or other epic monster within 60 seconds.', 'Umreš, a protivnik u roku od 60 sekundi uzme zmaja, Heralda, Barona ili drugi objektiv.'),
    caution: text('The order is recorded, not whether the enemy would have taken it anyway.', 'Zabilježen je redoslijed, a ne da li bi ga protivnik svejedno uzeo.'),
    exercise: improvement('deaths_before_objectives'), check: value('deaths_before_objectives', (v) => v >= 1, (v) => v), moments: fromReport('deaths_before_objectives'),
  },
  {
    id: 'lost_leads', label: text('Leads that turn around', 'Prednosti koje se okrenu'), estimated: false, metric: 'lead_conversion', target: { comparison: 'at_least', value: 0 },
    rule: text('Your team leads by 1500 gold or more at 15:00 and that lead shrinks by 1500 or more until 25:00. Only matches with such a lead count.', 'Tvoj tim u 15:00 vodi 1500 zlata ili više, a ta prednost se do 25:00 smanji za 1500 ili više. Računaju se samo mečevi sa takvom prednošću.'),
    caution: text('This is team gold. It can turn around without a mistake of yours.', 'Ovo je zlato tima. Može se okrenuti i bez tvoje greške.'),
    exercise: improvement('lead_conversion'), check: value('lead_conversion', (v) => v <= -1500), moments: fromReport('lead_conversion'),
  },
  {
    id: 'failed_invasions', label: text('Invasions that cost more than they bring', 'Invazije koje koštaju više nego što donesu'), estimated: true, metric: 'invasion_outcome', target: { comparison: 'at_least', value: 0 }, only: (f) => f.role === 'JUNGLE',
    rule: text('Before 20:00 you have more deaths than kills and assists in the enemy jungle. Only matches with a kill or death of yours there count.', 'Prije 20:00 u protivničkoj džungli imaš više smrti nego ubistava i asistencija. Računaju se samo mečevi u kojima tamo imaš ubistvo ili smrt.'),
    caution: text('Invasions without a fight are not visible, so the good quiet ones are missing here.', 'Invazije bez borbe se ne vide, pa ovdje fale one dobre i tihe.'),
    exercise: improvement('invasion_outcome'), check: value('invasion_outcome', (v) => v < 0, (v) => -v), moments: fromReport('invasion_outcome', (en) => en.includes('died')),
  },
  {
    id: 'small_recalls', label: text('Recalls with little gold', 'Recall sa malo zlata'), estimated: true, metric: 'small_recalls', target: { comparison: 'at_most', value: 0 },
    rule: text('Two or more shop visits before 20:00 with under 500 gold at the last sample and no death just before. Only matches analysed since this was added count.', 'Dvije ili više kupovina prije 20:00 sa manje od 500 zlata na zadnjem uzorku i bez smrti neposredno prije. Računaju se samo mečevi analizirani otkad ovo postoji.'),
    caution: text('Low health, a cheap key item or an objective can make such a recall right. The reason is not recorded.', 'Malo healtha, jeftin važan item ili objektiv mogu opravdati takav recall. Razlog se ne bilježi.'),
    exercise: text('Before you press recall, say what you will buy. If you cannot name an item, take one more wave or camp when it is safe.', 'Prije nego što pritisneš recall reci šta kupuješ. Ako ne možeš da imenuješ item, uzmi još jedan wave ili kamp kad je bezbjedno.'),
    check: value('small_recalls', (v) => v >= 2, (v) => v),
    moments: (m, f) => {
      const r = f.full.find((x) => x.record.identity.matchId === m.matchId)?.record;
      if (!r?.timeline) return [];
      const t = r.timeline;
      return t.events.filter((e) => e.kind === 'buy' && e.actor === r.me && e.tMs > 90_000 && e.tMs < 1_200_000)
        .filter((e, i, l) => i === 0 || e.tMs - l[i - 1]!.tMs >= 45_000)
        .filter((e) => !t.events.some((d) => d.kind === 'kill' && d.victim === r.me && e.tMs >= d.tMs && e.tMs - d.tMs <= 70_000))
        .flatMap((e) => { const g = t.frames.filter((x) => x.tMs <= e.tMs).pop()?.players.find((p) => p.id === r.me)?.currentGold ?? null; return g !== null && g < 500 ? [{ tMs: e.tMs, round: null, text: text(`Shop visit with about ${g} gold`, `Kupovina sa oko ${g} zlata`) }] : []; });
    },
  },
  {
    id: 'quiet_farming', label: text('Long stretches without farm', 'Dugi periodi bez farme'), estimated: true, metric: 'quiet_minutes', target: { comparison: 'at_most', value: 2 }, only: (f) => f.role === 'JUNGLE',
    rule: text('Four or more minutes before 20:00 without CS, a kill, an assist or an objective while you were alive.', 'Četiri ili više minuta prije 20:00 bez CS-a, ubistva, asistencije i objektiva dok si živ.'),
    caution: text('Warding, waiting for a gank and pressure look the same in this data.', 'Vardovanje, čekanje ganka i pritisak u ovim podacima izgledaju isto.'),
    exercise: improvement('quiet_minutes'), check: value('quiet_minutes', (v) => v >= 4, (v) => v), moments: fromReport('quiet_minutes'),
  },
  {
    id: 'cs_behind', label: text('Behind in farm at 15:00', 'Zaostatak u farmi u 15:00'), estimated: false, metric: 'cs_diff_15', target: { comparison: 'at_least', value: 0 }, only: (f) => f.role !== 'JUNGLE' && f.role !== 'UTILITY',
    rule: text('You are 15 CS or more behind your direct opponent at 15:00.', 'U 15:00 imaš 15 ili više CS-a manje od direktnog protivnika.'),
    caution: text('Matchup, roams and being behind all lower CS.', 'Matchup, roamovi i zaostatak svi smanjuju CS.'),
    exercise: text('In your next matches write down the wave you missed most before 15:00 and what you did instead.', 'U narednim mečevima zapiši koji wave si najviše propustio prije 15:00 i šta si radio umjesto toga.'),
    check: value('cs_diff_15', (v) => v <= -15), moments: fromReport('cs_diff_15'),
  },
  {
    id: 'many_deaths', label: text('Many deaths', 'Mnogo smrti'), estimated: false, metric: 'deaths_per_10', target: { comparison: 'at_most', value: 2 },
    rule: text('Three or more deaths per 10 minutes.', 'Tri ili više smrti na 10 minuta.'), caution: BEHIND,
    exercise: improvement('deaths_per_10'), check: value('deaths_per_10', (v) => v >= 3), moments: fromReport('deaths_per_10'),
  },
  {
    id: 'fight_deaths', label: text('Dying in most team fights', 'Umiranje u većini teamfightova'), estimated: false, metric: 'teamfight_survival', target: { comparison: 'at_least', value: 50 },
    rule: text('You die in more than half of the major fights you are named in. Fights with at least 3 kills and 6 named players count.', 'Umreš u više od pola većih borbi u kojima si imenovan. Računaju se borbe sa najmanje 3 ubistva i 6 imenovanih igrača.'),
    caution: text('A front line champion dies more often on purpose, and positions in the fight are not recorded.', 'Šampion prve linije češće umire namjerno, a pozicije u borbi se ne bilježe.'),
    exercise: improvement('teamfight_survival'), check: value('teamfight_survival', (v) => v < 50), moments: fromReport('teamfight_survival'),
  },
];

// ------------------------------------------------------------------ Teamfight Tactics

/** The nine basic components have had the same names in Riot's data in every set. */
const COMPONENT = /_Item_(BFSword|RecurveBow|NeedlesslyLargeRod|TearOfTheGoddess|ChainVest|NegatronCloak|GiantsBelt|SparringGloves|Spatula|FryingPan)$/i;
export const isComponent = (itemId: string): boolean => COMPONENT.test(itemId);
export const looseComponents = (m: TftMatch): number | null => (m.stats.units === null ? null : m.stats.units.flatMap((u) => u.items).filter(isComponent).length);
export const EXCESS_GOLD = 20;

const byLog = (id: AnalyzerId) => (m: TftMatch, f: TftFacts) => {
  const log = f.logs.find((l) => l.matchId === m.identity.matchId);
  if (!log || (f.rules && m.patch.tftSet !== f.rules.set)) return null;
  const r = reviewEconomy(m, log, f.rules).find((x) => x.id === id)!;
  return r.status === 'unavailable' ? null : r;
};
const logCheck = (id: AnalyzerId) => (m: TftMatch, f: TftFacts): Seen | null => { const r = byLog(id)(m, f); return r && { hit: r.status === 'look', count: r.status === 'look' ? Math.max(1, r.rounds.length) : 0 }; };
const logMoments = (id: AnalyzerId, t: Text) => (m: TftMatch, f: TftFacts) => (byLog(id)(m, f)?.rounds ?? []).map((round) => ({ tMs: null, round, text: t }));
const end = (m: TftMatch, t: Text) => [{ tMs: null, round: roundLabel(m.stats.lastRound), text: t }];
const NEEDS_LOG = text('Only matches with a round log or a read recording count, so this is a part of your matches.', 'Računaju se samo mečevi sa zapisom rundi ili pročitanim snimkom, pa je ovo dio tvojih mečeva.');

const TFT: Def<TftMatch, TftFacts>[] = [
  {
    id: 'tft_unspent_gold', label: text('Eliminated with unspent gold', 'Ispadanje sa nepotrošenim zlatom'), estimated: false, metric: 'tft_gold_left', target: { comparison: 'at_most', value: 10 },
    rule: text(`You are eliminated with ${EXCESS_GOLD} gold or more. Won lobbies do not count.`, `Ispadneš sa ${EXCESS_GOLD} ili više zlata. Osvojeni mečevi se ne računaju.`),
    caution: text('The last fight can take more health than anyone expects, so there was not always a round left to spend it.', 'Zadnja borba može uzeti više healtha nego što iko očekuje, pa nije uvijek bilo runde da se potroši.'),
    exercise: text('From stage 4 on, ask before each fight whether a loss could end your game. If yes, spend down to 0 on that round.', 'Od stagea 4 prije svake borbe pitaj da li te poraz može izbaciti. Ako može, u toj rundi potroši sve do 0.'),
    check: (m) => (m.stats.goldLeft === null || m.stats.placement === null || m.stats.placement === 1 ? null : { hit: m.stats.goldLeft >= EXCESS_GOLD, count: m.stats.goldLeft >= EXCESS_GOLD ? 1 : 0 }),
    moments: (m) => end(m, text(`Place ${m.stats.placement}, ${m.stats.goldLeft} gold left`, `${m.stats.placement}. mjesto, ostalo ${m.stats.goldLeft} zlata`)),
  },
  {
    id: 'tft_loose_components', label: text('Components left on the final board', 'Komponente ostale na završnoj tabli'), estimated: false, metric: 'tft_loose_components', target: { comparison: 'at_most', value: 0 },
    rule: text('Two or more single components are still on your units at the end. Whether two finished items fit together is not judged here.', 'Dvije ili više pojedinačnih komponenti su na kraju još na jedinicama. Ovdje se ne ocjenjuje da li se dva gotova itema slažu.'),
    caution: text('Components on the item bench are not in the data, and a late carousel leaves one over by itself.', 'Komponente na klupi za iteme nisu u podacima, a kasni carousel sam ostavi jednu.'),
    exercise: text('At 3-2 and 4-2 stop for five seconds: which two components on your side make an item somebody on your board uses now?', 'U 3-2 i 4-2 stani pet sekundi: koje dvije komponente prave item koji neko na tvojoj tabli koristi odmah?'),
    check: (m) => { const n = looseComponents(m); return n === null ? null : { hit: n >= 2, count: n >= 2 ? n : 0 }; },
    moments: (m) => end(m, text(`${looseComponents(m)} components not combined`, `Nespojenih komponenti: ${looseComponents(m)}`)),
  },
  {
    id: 'tft_late_stabilization', label: text('Long losing stretches', 'Dugi nizovi poraza'), estimated: true, metric: 'tft_health_lost', target: { comparison: 'at_most', value: 30 },
    rule: text('One stretch without a win costs 40 health or more.', 'Jedan niz bez pobjede košta 40 ili više healtha.'), caution: NEEDS_LOG,
    exercise: text('When two losses in a row cost more than 15 health together, spend enough that round to add one real upgrade.', 'Kad dva poraza zaredom zajedno koštaju više od 15 healtha, u toj rundi potroši dovoljno za jedno stvarno pojačanje.'),
    check: logCheck('late_stabilization'), moments: logMoments('late_stabilization', text('Round of the losing stretch', 'Runda iz niza poraza')),
  },
  {
    id: 'tft_missed_interest', label: text('Just under an interest step', 'Tik ispod praga kamate'), estimated: true, metric: 'tft_missed_interest', target: { comparison: 'at_most', value: 1 },
    rule: text('Two or more logged rounds start with one or two gold less than the next interest step.', 'Dvije ili više zapisanih rundi počinju sa jednim ili dva zlata manje od sljedećeg praga kamate.'), caution: NEEDS_LOG,
    exercise: text('Before you buy, look at the last digit of your gold. At 8 or 9 ask whether the buy is worth one gold of interest.', 'Prije kupovine pogledaj zadnju cifru zlata. Na 8 ili 9 pitaj da li kupovina vrijedi jedno zlato kamate.'),
    check: logCheck('missed_interest'), moments: logMoments('missed_interest', text('One or two gold short', 'Falilo je jedno ili dva zlata')),
  },
  {
    id: 'tft_idle_gold', label: text('Saving while losing', 'Štednja dok gubiš'), estimated: true, metric: 'tft_idle_gold', target: { comparison: 'at_most', value: 0 },
    rule: text('Two or more lost rounds with 10 gold or more above full interest.', 'Dvije ili više izgubljenih rundi sa 10 ili više zlata preko pune kamate.'), caution: NEEDS_LOG,
    exercise: text('Gold above the last interest step earns nothing. Decide before the round starts what it buys: level, roll or a unit.', 'Zlato preko zadnjeg praga kamate ne donosi ništa. Prije runde odluči šta kupuje: nivo, roll ili jedinicu.'),
    check: logCheck('spending'), moments: logMoments('spending', text('Lost with gold above full interest', 'Poraz sa zlatom preko pune kamate')),
  },
  {
    id: 'tft_positioning', label: text('Boards you would place differently', 'Table koje bi drugačije postavio'), estimated: true, metric: 'tft_board_reviews', target: { comparison: 'at_least', value: 3 },
    rule: text('Counted from your own video reviews: you moved units on the board of a recorded match.', 'Broji se iz tvojih pregleda snimka: pomjerio si jedinice na tabli snimljenog meča.'),
    caution: text('This is your own judgement after the match, not a measurement. Match data has no positions.', 'Ovo je tvoja procjena poslije meča, a ne mjerenje. Podaci o meču nemaju pozicije.'),
    exercise: text('Take one lost fight from a recording and place your board again. Write down which enemy unit made you move each piece.', 'Uzmi jednu izgubljenu borbu sa snimka i ponovo postavi tablu. Zapiši zbog koje protivničke jedinice pomjeraš svaku figuru.'),
    check: (m, f) => { const n = boardNotes(m, f); return n === null ? null : { hit: n.length > 0, count: n.length }; },
    moments: (m, f) => (boardNotes(m, f) ?? []).map((n) => ({ tMs: Math.round(n.t * 1000), round: null, text: n.text ? text(n.text, n.text) : text('Board you changed in the review', 'Tabla koju si promijenio u pregledu') })),
  },
];

/** Boards the player rebuilt in the video review of this match; null when the match has no recording with notes. */
function boardNotes(m: TftMatch, f: TftFacts) {
  const r = f.recordings.flatMap((x) => x.games.filter((g) => g.link?.matchId === m.identity.matchId && g.link.playerId === f.playerId).map((g) => x.notes.filter((n) => n.gameIndex === g.index)));
  return r.length && r.some((n) => n.length) ? r.flat().filter((n) => n.board !== null) : null;
}

// ------------------------------------------------------------------ counting

const pct = (x: number) => `${Math.round(x * 100)}%`;

function build<M, F extends Facts>(d: Def<M, F>, f: F, matches: M[], o: { id: (m: M) => string; at: (m: M) => number | null; score: (m: M) => number | null; unit: Association['unit'] }): Pattern {
  const known = matches.flatMap((m) => { const s = d.check(m, f); return s ? [{ m, ...s }] : []; }).slice(0, PATTERN_RULES.window);
  const hit = known.filter((k) => k.hit), n = known.length;
  const often = hit.length >= PATTERN_RULES.minHits && hit.length / n >= PATTERN_RULES.minShare;
  const rate = (l: typeof known) => l.map((k) => Number(k.hit));
  const c = n >= 20 ? compareMeans(rate(known.slice(10, 20)), rate(known.slice(0, 10))) : null;
  const score = (l: typeof known) => l.map((k) => o.score(k.m)).filter((x): x is number => x !== null);
  const [a, b] = [score(hit), score(known.filter((k) => !k.hit))];
  let association: Association | null = null;
  if (a.length >= PATTERN_RULES.minCompare && b.length >= PATTERN_RULES.minCompare) {
    const clear = compareMeans(b, a).clear, [x, y] = [mean(a), mean(b)];
    const how = clear ? text('The difference is larger than chance usually gives, but it does not show which one leads to the other.', 'Razlika je veća nego što slučaj obično daje, ali ne pokazuje šta od čega dolazi.') : text('That difference can easily be chance.', 'Ta razlika lako može biti slučajna.');
    association = {
      with: { value: x, matches: a.length }, without: { value: y, matches: b.length }, unit: o.unit, clear,
      text: o.unit === 'win_rate'
        ? text(`With it you won ${pct(x)} of ${a.length} matches, without it ${pct(y)} of ${b.length}. ${how.en}`, `Kad se desi pobijediš ${pct(x)} od ${a.length} mečeva, bez toga ${pct(y)} od ${b.length}. ${how.sr}`)
        : text(`With it your average place is ${x.toFixed(1)} in ${a.length} matches, without it ${y.toFixed(1)} in ${b.length}. ${how.en}`, `Kad se desi prosječno mjesto ti je ${x.toFixed(1)} u ${a.length} mečeva, bez toga ${y.toFixed(1)} u ${b.length}. ${how.sr}`),
    };
  }
  return {
    id: d.id, game: f.game, label: d.label, rule: d.rule, metric: d.metric, target: d.target, caution: d.caution, exercise: d.exercise,
    status: n < PATTERN_RULES.minMatches ? (hit.length ? 'seen' : 'not_enough') : often ? 'pattern' : hit.length ? 'seen' : 'not_seen',
    occurrences: hit.reduce((s, k) => s + k.count, 0), hits: hit.length, relevant: n, matchIds: hit.map((k) => o.id(k.m)),
    moments: hit.flatMap((k) => d.moments(k.m, f).map((x): PatternMoment => ({ ...x, matchId: o.id(k.m), playedAt: o.at(k.m), clip: clipOf(f, o.id(k.m)) }))).slice(0, 40),
    confidence: confidenceFor(n, d.estimated ? { level: 'low', reason: 'depends on a RiftSense rule' } : undefined),
    trend: c && { recent: mean(rate(known.slice(0, 10))), before: mean(rate(known.slice(10, 20))), direction: !c.clear ? 'no_clear_change' : c.diff < 0 ? 'less' : 'more' },
    association,
  };
}

const ORDER = { pattern: 0, seen: 1, not_seen: 2, not_enough: 3 };
/** Real patterns first, the most frequent on top. */
export function patterns(f: Facts): Pattern[] {
  const list = f.game === 'lol'
    ? LOL.filter((d) => d.only?.(f) ?? true).map((d) => build(d, f, f.values, { id: (m) => m.matchId, at: (m) => m.playedAt, score: (m) => (m.win === null ? null : Number(m.win)), unit: 'win_rate' }))
    : TFT.map((d) => build(d, f, f.matches, { id: (m) => m.identity.matchId, at: (m) => m.playedAt, score: (m) => m.stats.placement, unit: 'placement' }));
  return list.sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.hits / (b.relevant || 1) - a.hits / (a.relevant || 1));
}
export const patternIds = (game: 'lol' | 'tft'): string[] => (game === 'lol' ? LOL : TFT).map((d) => d.id);
