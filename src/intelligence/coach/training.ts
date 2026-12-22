import { compareMeans, confidenceFor, mean, type AnalysisConfidence } from '../core/index.ts';
import { text, type LolMatchValues, type Text } from '../lol/index.ts';
import { biggest, roleName } from './dna.ts';
import type { Facts, LolFacts } from './facts.ts';
import { ACTIONS, measureOf, points, type Point } from './measure.ts';
import { patterns, type Pattern } from './patterns.ts';
import type { Objective } from './store.ts';

/**
 * Training from the player's own numbers. A goal is only offered when it can be measured, starts at the
 * player's own average and asks for something they have already reached in part of their matches.
 */
export type Proposal = Omit<Objective, 'id' | 'status' | 'createdAt' | 'closedAt'>;
const DAY = 86_400_000;
const isAction = (metric: string) => ACTIONS.some((a) => a.id === metric);

function own(f: Facts, o: Pick<Objective, 'metric' | 'role' | 'championId'>): Point[] {
  return points(f, o.metric).filter((p) => (o.role === null || p.role === o.role) && (o.championId === null || p.championId === o.championId));
}

/**
 * What the player already reaches in one of four matches: hard, but theirs. Counts like "deaths before an
 * objective" often repeat the same value, so when the quarter is no better than the average the nearest
 * better value reached at least twice is used. Null when there is none.
 */
export function reachable(values: number[], better: 'higher' | 'lower'): number | null {
  const sign = better === 'higher' ? 1 : -1, now = mean(values), s = [...values].sort((a, b) => sign * (b - a));
  const good = (v: number) => sign * (v - now) > 1e-9;
  const quarter = s[Math.max(0, Math.ceil(s.length / 4) - 1)]!;
  if (good(quarter)) return quarter;
  const twice = s.filter((v, i) => good(v) && i >= 1);
  return twice[twice.length - 1] ?? null;
}

function make(f: Facts, o: { kind: Objective['kind']; metric: string; count: number; days: number | null; role?: LolMatchValues['role']; championId?: number | null; why: (base: string, goal: string, hit: number, n: number) => Text; exercise: Text; topic: string | null }): Proposal | null {
  const m = measureOf(o.metric);
  if (!m?.better) return null;
  const scope = { role: o.role ?? null, championId: o.championId ?? null, metric: o.metric };
  const base = { playerId: f.playerId, game: f.game, kind: o.kind, ...scope, set: f.game === 'tft' ? f.scope.set : null, queueId: f.game === 'tft' ? f.scope.queueId : null, exercise: o.exercise, topic: o.topic, window: { count: o.count, days: o.days } };
  const word = m.better === 'higher' ? text('at least', 'najmanje') : text('at most', 'najviše');
  if (isAction(o.metric)) {
    return { ...base, baseline: null, target: { comparison: 'at_least', value: o.count }, title: text(`${m.label.en}: ${o.count}`, `${m.label.sr}: ${o.count}`), why: o.why('', '', 0, 0), method: m.method };
  }
  const v = own(f, scope).slice(0, 20).map((p) => p.value);
  if (v.length < 5) return null;
  const now = mean(v), best = reachable(v, m.better);
  // Every match looks the same: there is no better own result to aim for.
  if (best === null) return null;
  // Rounded towards the easier side, so the player really did reach it.
  const goal = (m.better === 'higher' ? Math.floor(best * 100 + 1e-6) : Math.ceil(best * 100 - 1e-6)) / 100 || 0;
  const hit = v.filter((x) => (m.better === 'higher' ? x >= goal : x <= goal)).length;
  return {
    ...base, baseline: { value: now, matches: v.length }, target: { comparison: m.better === 'higher' ? 'at_least' : 'at_most', value: goal },
    title: text(`${m.label.en}: ${word.en} ${m.format(goal)}`, `${m.label.sr}: ${word.sr} ${m.format(goal)}`),
    why: o.why(m.format(now), m.format(goal), hit, v.length), method: m.method,
  };
}
const reached = (goal: string, hit: number, n: number): Text => text(`You already reach ${goal} in ${hit} of your last ${n} matches.`, `${goal} već dostižeš u ${hit} od posljednjih ${n} mečeva.`);
const because = (p: Pattern) => (base: string, goal: string, hit: number, n: number): Text => {
  const r = reached(goal, hit, n);
  return text(`${p.label.en}: in ${p.hits} of your last ${p.relevant} matches that can be checked. Your average is ${base}. ${r.en}`, `${p.label.sr}: u ${p.hits} od tvojih posljednjih ${p.relevant} mečeva koji se mogu provjeriti. Prosjek ti je ${base}. ${r.sr}`);
};

export interface Plan { daily: Proposal[]; fiveMatch: Proposal[]; weekly: Proposal[]; special: Proposal[]; missing: Text | null }

/** Goals for this player right now. Empty lists with a reason instead of generic advice. */
export function plan(f: Facts): Plan {
  const found = patterns(f).filter((p) => p.status === 'pattern'), first = biggest(f), role = f.game === 'lol' ? f.role : null;
  const keep = (l: (Proposal | null)[]): Proposal[] => l.filter((x): x is Proposal => x !== null);
  const exercises = (n: number, days: number, kind: 'daily' | 'weekly') => make(f, {
    kind, metric: 'exercises', count: n, days, topic: first?.id ?? null, exercise: text('Open Exercises and choose what you would do before you see what happened.', 'Otvori Vježbe i izaberi šta bi uradio prije nego što vidiš šta se desilo.'),
    why: () => (first ? text(`The exercises start with your most frequent pattern: ${first.label.en}.`, `Vježbe počinju od tvog najčešćeg obrasca: ${first.label.sr}.`) : text('They come from decisions in your own matches.', 'Prave se od odluka iz tvojih mečeva.')),
  });
  const available = f.game === 'lol' ? f.full.some((x) => x.report.decisions.length > 0) : f.logs.length > 0;
  const daily = keep([first && make(f, { kind: 'daily', metric: first.metric, count: 1, days: 1, role, topic: first.id, exercise: first.exercise, why: because(first) }), available ? exercises(3, 1, 'daily') : null]);
  const fiveMatch = keep(found.slice(0, 2).map((p) => make(f, { kind: 'five_match', metric: p.metric, count: 5, days: null, role, topic: p.id, exercise: p.exercise, why: because(p) })));
  const second = found.find((p) => p.id !== first?.id);
  const weekly = keep([
    first && make(f, { kind: 'weekly', metric: first.metric, count: 10, days: 7, role, topic: first.id, exercise: first.exercise, why: because(first) }),
    second ? make(f, { kind: 'weekly', metric: second.metric, count: 10, days: 7, role, topic: second.id, exercise: second.exercise, why: because(second) }) : null,
    available ? exercises(10, 7, 'weekly') : null,
  ]);
  const special = keep(f.game === 'lol' ? lolSpecial(f, found) : [
    make(f, { kind: 'tft_economy', metric: found.find((p) => ['tft_missed_interest', 'tft_idle_gold'].includes(p.id))?.metric ?? 'tft_gold_left', count: 5, days: null, topic: 'tft_unspent_gold', exercise: text('Before each fight of stage 4 and later, say out loud what your gold is for. If there is no answer, spend it.', 'Prije svake borbe od stagea 4 reci naglas za šta čuvaš zlato. Ako nemaš odgovor, potroši ga.'), why: (b, g, h, n) => text(`Your average is ${b}. ${reached(g, h, n).en} Gold you keep when you are eliminated was never used.`, `Prosjek ti je ${b}. ${reached(g, h, n).sr} Zlato koje ti ostane kad ispadneš nije ničemu služilo.`) }),
    f.recordings.some((r) => r.recording.game === 'tft') ? make(f, { kind: 'tft_positioning', metric: 'tft_board_reviews', count: 3, days: 7, topic: 'tft_positioning', exercise: text('Open a recording in Video review, stop before a lost fight and place your units again.', 'Otvori snimak u Pregledu snimka, stani prije izgubljene borbe i ponovo postavi jedinice.'), why: () => text('Match data has no positions, so your own recordings are the only way to train this. You have one.', 'Podaci o meču nemaju pozicije, pa se ovo može vježbati samo na tvojim snimcima. Jedan već imaš.') }) : null,
  ]);
  const n = f.game === 'lol' ? f.values.length : f.matches.length;
  return {
    daily, fiveMatch, weekly, special,
    missing: daily.length + fiveMatch.length + weekly.length + special.length ? null
      : n < 10 ? text(`Goals come from your own patterns, and those need 10 matches. You have ${n}.`, `Ciljevi nastaju iz tvojih obrazaca, a za njih treba 10 mečeva. Imaš ${n}.`) : text('No mistake repeats often enough to train it on purpose. Keep playing and look again after five matches.', 'Nijedna greška se ne ponavlja dovoljno da bi se posebno vježbala. Nastavi da igraš i pogledaj ponovo poslije pet mečeva.'),
  };
}

/** One goal for the most played champion and one for the role, each against the player's own numbers. */
function lolSpecial(f: LolFacts, found: Pattern[]): (Proposal | null)[] {
  const n = new Map<number, number>();
  for (const v of f.values.slice(0, 50)) if (v.championId) n.set(v.championId, (n.get(v.championId) ?? 0) + 1);
  const champ = [...n].sort((a, b) => b[1] - a[1])[0];
  const keys = f.role === 'JUNGLE' ? ['first_clear_cs', 'objective_participation', 'jungle_cs_per_min'] : f.role === 'UTILITY' ? ['wards_before_objectives', 'vision_per_min'] : ['cs_per_min', 'gold_diff_10', 'cs_diff_10'];
  const used = new Set(found.map((p) => p.metric)), r = roleName(f.role);
  // The champion's weakest number compared with the player's other champions in the role.
  const gap = champ && champ[1] >= 5 ? keys.concat('deaths_per_10').flatMap((k) => {
    const m = measureOf(k), v = own(f, { metric: k, role: f.role, championId: null });
    const [a, b] = [v.filter((p) => p.championId === champ[0]).map((p) => p.value), v.filter((p) => p.championId !== champ[0]).map((p) => p.value)];
    if (!m?.better || a.length < 5 || b.length < 5) return [];
    const d = compareMeans(b, a);
    return d.clear && d.diff > 0 !== (m.better === 'higher') ? [{ k, other: m.format(mean(b)) }] : [];
  })[0] : undefined;
  const drill: Record<string, Text> = {
    first_clear_cs: text('Play three first clears in the practice tool with the same route and write down your CS at 4:00.', 'Odradi tri prva cleara u practice toolu istom rutom i zapiši CS u 4:00.'),
    objective_participation: text('One minute before each dragon, Herald or Baron finish what you do and walk there.', 'Minut prije svakog zmaja, Heralda ili Barona završi to što radiš i kreni tamo.'),
    jungle_cs_per_min: text('After each gank go to the nearest camp that is up, before you look for the next gank.', 'Poslije svakog ganka idi na najbliži kamp koji je tu, pa tek onda traži sljedeći gank.'),
    wards_before_objectives: text('Buy a control ward on every recall after 10:00 and place it 60 to 90 seconds before the objective.', 'Poslije 10:00 na svakom recallu kupi control ward i postavi ga 60 do 90 sekundi prije objektiva.'),
    vision_per_min: text('Use both trinket charges before each recall.', 'Potroši oba punjenja trinketa prije svakog recalla.'),
    cs_per_min: text('Ten minutes of last hitting in the practice tool before the first match of the day.', 'Deset minuta last hita u practice toolu prije prvog meča u danu.'),
    gold_diff_10: text('Until 10:00 trade only when the wave does not cost you CS for it.', 'Do 10:00 ulazi u razmjenu samo kad te ona ne košta CS-a sa wavea.'),
    cs_diff_10: text('Until 10:00 name before each wave which minions you will get for certain.', 'Do 10:00 prije svakog wavea odredi koje minione sigurno uzimaš.'),
    deaths_per_10: text('After each death write one line: what did you know before it that could have kept you away?', 'Poslije svake smrti zapiši jednu rečenicu: šta si prije nje znao, a moglo te je zadržati?'),
  };
  // The first number of the role that has data and room to improve.
  const own1 = keys.filter((k) => !used.has(k) && k !== gap?.k).reduce<Proposal | null>((r0, k) => r0 ?? make(f, { kind: 'role', metric: k, count: 5, days: null, role: f.role, topic: null, exercise: drill[k]!, why: (b, g, h, n1) => text(`${r.en}: your average is ${b}. ${reached(g, h, n1).en}`, `${r.sr}: prosjek ti je ${b}. ${reached(g, h, n1).sr}`) }), null);
  return [
    gap && champ ? make(f, { kind: 'champion', metric: gap.k, count: 5, days: null, role: f.role, championId: champ[0], topic: null, exercise: drill[gap.k]!, why: (b, g, h, k) => text(`On this champion your average is ${b}, on your others in the role ${gap.other}. ${reached(g, h, k).en}`, `Na ovom šampionu prosjek ti je ${b}, a na ostalima na ovoj poziciji ${gap.other}. ${reached(g, h, k).sr}`) }) : null,
    own1,
  ];
}

// ------------------------------------------------------------------ progress

export interface Progress { value: number | null; done: number; needed: number; state: 'running' | 'met' | 'not_met' | 'expired'; endsAt: number | null; criteria: Text }
export function progressOf(o: Objective, f: Facts): Progress {
  const m = measureOf(o.metric)!, endsAt = o.window.days === null ? null : o.createdAt + o.window.days * DAY, over = endsAt !== null && f.now > endsAt;
  const inTime = (at: number) => at > o.createdAt && (endsAt === null || at <= endsAt);
  const word = o.target.comparison === 'at_least' ? text('at least', 'najmanje') : text('at most', 'najviše');
  const when = o.window.days === null ? text('', '') : text(o.window.days === 1 ? ' within one day' : ` within ${o.window.days} days`, o.window.days === 1 ? ' u roku od jednog dana' : ` u roku od ${o.window.days} dana`);
  if (isAction(o.metric)) {
    const n = o.metric === 'exercises' ? f.record.drills.filter((d) => d.playerId === o.playerId && inTime(d.at)).length : f.recordings.filter((r) => r.recording.game === 'tft').flatMap((r) => r.notes).filter((x) => x.board !== null && inTime(x.createdAt)).length;
    return { value: n, done: Math.min(n, o.target.value), needed: o.target.value, endsAt, state: n >= o.target.value ? 'met' : over ? 'expired' : 'running', criteria: text(`${o.target.value} done${when.en}.`, `Urađeno ${o.target.value}${when.sr}.`) };
  }
  // The first matches after the start count, so a goal cannot be "waited out" by playing more.
  const v = own(f, o).filter((p) => p.playedAt !== null && inTime(p.playedAt)).sort((a, b) => a.playedAt! - b.playedAt!).slice(0, o.window.count);
  const value = v.length ? mean(v.map((p) => p.value)) : null, full = v.length >= o.window.count;
  // A week can end with fewer matches than planned: three are the least that count.
  const judge = full || (over && v.length >= Math.min(3, o.window.count));
  const ok = value !== null && (o.target.comparison === 'at_least' ? value >= o.target.value : value <= o.target.value);
  const one = o.window.count === 1;
  return {
    value, done: v.length, needed: o.window.count, endsAt, state: judge ? (ok ? 'met' : 'not_met') : over ? 'expired' : 'running',
    criteria: one ? text(`${word.en} ${m.format(o.target.value)} in your next match${when.en}.`, `${word.sr} ${m.format(o.target.value)} u narednom meču${when.sr}.`) : text(`An average of ${word.en} ${m.format(o.target.value)} over your next ${o.window.count} matches${when.en}.`, `Prosjek ${word.sr} ${m.format(o.target.value)} kroz narednih ${o.window.count} mečeva${when.sr}.`),
  };
}

export interface ReviewRow { metric: string; label: Text; now: string; before: string; direction: 'better' | 'worse' | 'no_clear_change'; confidence: AnalysisConfidence }
export interface MonthlyReview { matches: number; before: number; rows: ReviewRow[]; goals: { met: number; closed: number }; exercises: number; note: Text | null }
const REVIEW = { lol: ['deaths_per_10', 'deaths_before_objectives', 'cs_per_min', 'jungle_cs_per_min', 'gold_diff_15', 'objective_participation', 'teamfight_survival', 'vision_per_min'], tft: ['tft_placement', 'tft_top4', 'tft_gold_left', 'tft_loose_components', 'tft_health_stage4'] };
/** The last `days` days against the same number of days before them. */
export function review(f: Facts, days: number): MonthlyReview {
  const inside = (at: number | null, from: number, to: number) => at !== null && at > f.now - from * DAY && at <= f.now - to * DAY, role = f.game === 'lol' ? f.role : null;
  const ms = f.game === 'lol' ? f.values : f.matches, n = (a: number, b: number) => ms.filter((m) => inside(m.playedAt, a, b)).length;
  const rows = REVIEW[f.game].flatMap((id): ReviewRow[] => {
    const m = measureOf(id)!, p = own(f, { metric: id, role, championId: null }), a = p.filter((x) => inside(x.playedAt, 2 * days, days)).map((x) => x.value), b = p.filter((x) => inside(x.playedAt, days, 0)).map((x) => x.value);
    if (a.length < 5 || b.length < 5) return [];
    const d = compareMeans(a, b);
    return [{ metric: id, label: m.label, now: m.format(mean(b)), before: m.format(mean(a)), direction: !d.clear ? 'no_clear_change' : d.diff > 0 === (m.better === 'higher') ? 'better' : 'worse', confidence: confidenceFor(Math.min(a.length, b.length)) }];
  });
  const closed = f.record.objectives.filter((o) => o.playerId === f.playerId && o.closedAt !== null && inside(o.closedAt, days, 0));
  return {
    matches: n(days, 0), before: n(2 * days, days), rows, goals: { met: closed.filter((o) => o.status === 'achieved').length, closed: closed.length }, exercises: f.record.drills.filter((d) => d.playerId === f.playerId && inside(d.at, days, 0)).length,
    note: rows.length ? null : text(`A comparison needs at least 5 matches in the last ${days} days and 5 in the ${days} days before.`, `Za poređenje treba najmanje 5 mečeva u posljednjih ${days} dana i 5 u ${days} dana prije toga.`),
  };
}
export const monthlyReview = (f: Facts): MonthlyReview => review(f, 30);
