import { confidenceFor, mean, type AnalysisConfidence } from '../core/index.ts';
import { formatValue, text, winRateInterval, type Text } from '../lol/index.ts';
import { wilson } from '../tft/index.ts';
import { builds, comps, playerDna, roleName } from './dna.ts';
import type { Facts, LolFacts, TftFacts } from './facts.ts';
import { points } from './measure.ts';
import type { Preference } from './store.ts';

/**
 * What the player says, next to what the matches show. The coach does not agree by default: a wish is
 * a wish, and only the matches say how it goes. It also does not disagree on a few matches.
 */
export interface PreferenceCheck {
  preference: Preference;
  /** supported / not_supported need a clear difference; "open" = the matches do not decide it. */
  verdict: 'supported' | 'not_supported' | 'open' | 'not_enough';
  observed: Text;
  advice: Text;
  sample: number;
  confidence: AnalysisConfidence;
}
const NEED = 5;
const more = (n: number, en: string, sr: string): Text => text(`Play ${en} in ${n} more matches and this can be compared.`, `Odigraj još ${n} mečeva ${sr}, pa se ovo može uporediti.`);

/** Two win counts, compared by whether their 95 % ranges stay apart. */
function compareWins(a: { wins: number; n: number }, b: { wins: number; n: number }): 'better' | 'worse' | 'open' {
  const [x, y] = [winRateInterval(a.wins, a.n), winRateInterval(b.wins, b.n)];
  return x[0] > y[1] ? 'better' : x[1] < y[0] ? 'worse' : 'open';
}
const wins = (l: { win: boolean }[]) => ({ wins: l.filter((x) => x.win).length, n: l.length });

function checkBuild(p: Preference, f: LolFacts): Omit<PreferenceCheck, 'preference'> {
  const ms = f.summaries.flatMap((m) => (m.stats.game === 'lol' && m.stats.championId === p.championId && m.stats.items && m.result ? [{ win: m.result === 'win', items: m.stats.items, done: f.completed?.(m.patch.patch) ?? null }] : [])).slice(0, 100);
  // The whole build is rarely reached, so "played it" means at least half of its items, two at the least.
  const need = p.items.length === 1 ? 1 : Math.max(2, Math.ceil(p.items.length / 2));
  const withIt = ms.filter((m) => p.items.filter((i) => m.items.includes(i)).length >= need), other = ms.filter((m) => !withIt.includes(m) && (!m.done || m.items.filter((i) => m.done!.has(i)).length >= need));
  const [a, b] = [wins(withIt), wins(other)], n = a.n;
  const seen = text(`You ended with at least ${need} of these items in ${a.n} of ${ms.length} matches on this champion and won ${a.wins}. With other items you won ${b.wins} of ${b.n}.`, `Sa najmanje ${need} od ovih itema završio si ${a.n} od ${ms.length} mečeva na ovom šampionu i dobio ${a.wins}. Sa drugim itemima dobio si ${b.wins} od ${b.n}.`);
  const warn = text('Finished items also come from longer or won games, so this compares results, not the strength of the items.', 'Gotovi itemi dolaze i iz dužih ili dobijenih mečeva, pa ovo poredi rezultate, a ne jačinu itema.');
  if (a.n < NEED || b.n < NEED) return { verdict: 'not_enough', observed: seen, advice: a.n < NEED ? more(NEED - a.n, 'this build', 'sa ovim buildom') : more(NEED - b.n, 'another build', 'sa drugim buildom'), sample: n, confidence: confidenceFor(n, { level: 'low', reason: 'few matches with this build' }) };
  const c = compareWins(a, b);
  const alt = builds(f, p.championId!).find((x) => !x.items.every((i) => p.items.includes(i)));
  return {
    observed: seen, sample: n, confidence: confidenceFor(Math.min(a.n, b.n), { level: 'medium', reason: 'items also depend on how the game went' }),
    verdict: c === 'better' ? 'supported' : c === 'worse' ? 'not_supported' : 'open',
    advice: c === 'better' ? text(`Your results support it. ${warn.en}`, `Tvoji rezultati to podržavaju. ${warn.sr}`)
      : c === 'worse' ? text(`You like it, but your results are clearly better with other items. Keep it for the games it was made for${alt ? ' and try your other common pair in the rest' : ''}. ${warn.en}`, `Voliš ga, ali su ti rezultati jasno bolji sa drugim itemima. Zadrži ga za mečeve za koje je pravljen${alt ? ', a u ostalima probaj svoj drugi čest par' : ''}. ${warn.sr}`)
        : text(`Your matches do not show that it is better or worse than what you build otherwise. Test both against one tank and one squishy target in the Build Lab before you make it a rule. ${warn.en}`, `Tvoji mečevi ne pokazuju da je bolji ili lošiji od onog što inače praviš. Prije nego što ti postane pravilo, probaj oba u Build Labu protiv jednog tenka i jedne mekane mete. ${warn.sr}`),
  };
}

function checkChampion(p: Preference, f: LolFacts): Omit<PreferenceCheck, 'preference'> {
  const known = f.all.filter((v) => v.win !== null), a = wins(known.filter((v) => v.championId === p.championId).map((v) => ({ win: v.win! }))), b = wins(known.filter((v) => v.championId !== p.championId).map((v) => ({ win: v.win! })));
  const observed = text(`You won ${a.wins} of ${a.n} analysed matches on it and ${b.wins} of ${b.n} on your other champions.`, `Na njemu si dobio ${a.wins} od ${a.n} analiziranih mečeva, a na ostalim šampionima ${b.wins} od ${b.n}.`);
  if (a.n < NEED || b.n < NEED) return { verdict: 'not_enough', observed, advice: a.n < NEED ? more(NEED - a.n, 'it', 'na njemu') : more(NEED - b.n, 'other champions', 'na drugim šampionima'), sample: a.n, confidence: confidenceFor(a.n) };
  const c = compareWins(a, b);
  return {
    observed, sample: a.n, confidence: confidenceFor(a.n), verdict: c === 'better' ? 'supported' : c === 'worse' ? 'not_supported' : 'open',
    advice: c === 'better' ? text('Your results support this pick.', 'Tvoji rezultati podržavaju ovaj izbor.') : c === 'worse' ? text('You enjoy it, but it costs you games at the moment. Practise it outside ranked until your numbers match your other champions.', 'Uživaš u njemu, ali te trenutno košta mečeva. Vježbaj ga van rankeda dok ti brojke ne stignu ostale šampione.') : text('No clear difference from your other champions. Playing what you enjoy is a fair reason, just not a proven advantage.', 'Nema jasne razlike u odnosu na ostale šampione. Igrati ono što voliš je dobar razlog, samo nije dokazana prednost.'),
  };
}

function checkRole(p: Preference, f: LolFacts): Omit<PreferenceCheck, 'preference'> {
  const r = f.all.slice(0, 50).filter((v) => v.role), here = r.filter((v) => v.role === p.role), n = roleName(p.role);
  const observed = text(`${here.length} of your last ${r.length} analysed matches were on ${n.en}.`, `${here.length} od tvojih posljednjih ${r.length} analiziranih mečeva bilo je na poziciji ${n.sr}.`);
  if (r.length < 10) return { verdict: 'not_enough', observed, advice: more(10 - r.length, 'your games', 'kao i do sada'), sample: r.length, confidence: confidenceFor(r.length) };
  const main = here.length / r.length >= 0.5;
  return { verdict: main ? 'supported' : 'open', observed, sample: r.length, confidence: confidenceFor(r.length), advice: main ? text('You also play it most, so the coaching is measured there.', 'Nju i najviše igraš, pa se trening mjeri na njoj.') : text('You play other roles more often. Progress on this one will show slowly until you queue for it more.', 'Druge pozicije igraš češće. Napredak na ovoj će se sporo vidjeti dok je ne budeš više birao.') };
}

type Style = NonNullable<Preference['style']>;
/** The row of the profile that says something about a style, and the side of zero that supports it. */
const STYLE_ROW: Record<Style, string | null> = { aggressive: 'aggression', safe: 'risk', farming: 'farming', teamfight: 'teamfights', reroll: 'reroll', fast_levels: 'leveling', economy: 'economy' };
export const STYLE_NAMES: Record<Style, Text> = {
  aggressive: text('Aggressive', 'Agresivno'), safe: text('Safe', 'Sigurno'), farming: text('Farm first', 'Prvo farma'), teamfight: text('Team fights', 'Teamfightovi'),
  reroll: text('Reroll', 'Reroll'), fast_levels: text('Fast levels', 'Brzi nivoi'), economy: text('Economy first', 'Prvo ekonomija'),
};
function checkStyle(p: Preference, f: Facts): Omit<PreferenceCheck, 'preference'> {
  const row = playerDna(f).find((r) => r.id === STYLE_ROW[p.style!]);
  if (!row || row.status !== 'ok') return { verdict: 'not_enough', observed: text('There are not enough matches to describe this side of your play.', 'Nema dovoljno mečeva da se opiše ova strana tvoje igre.'), advice: more(Math.max(1, (row?.needed ?? 10) - (row?.sample ?? 0)), 'normally', 'kao i inače'), sample: row?.sample ?? 0, confidence: confidenceFor(row?.sample ?? 0) };
  const observed = text(`${row.label.en}: ${row.value!.en}. ${row.formula.en}`, `${row.label.sr}: ${row.value!.sr}. ${row.formula.sr}`);
  if (p.style === 'aggressive' && f.game === 'lol') {
    // More early kills against fewer, inside the player's own matches.
    const v = f.values.filter((m) => m.values.early_takedowns !== undefined && m.win !== null).slice(0, 40), mid = [...v].map((m) => m.values.early_takedowns!).sort((a, b) => a - b)[Math.floor(v.length / 2)] ?? 0;
    const hot = wins(v.filter((m) => m.values.early_takedowns! > mid).map((m) => ({ win: m.win! }))), calm = wins(v.filter((m) => m.values.early_takedowns! <= mid).map((m) => ({ win: m.win! })));
    const risk = points(f, 'deaths_before_objectives').slice(0, 20).map((x) => x.value), cost = risk.length >= 10 ? text(` You also die before an objective ${mean(risk).toFixed(1)} times a match.`, ` Uz to prije objektiva umreš ${mean(risk).toFixed(1)} puta po meču.`) : text('', '');
    if (hot.n >= NEED && calm.n >= NEED) {
      const c = compareWins(hot, calm);
      return { observed: text(`${observed.en} In matches with more than ${formatValue('count', mid)} early kills and assists you won ${hot.wins} of ${hot.n}, in the others ${calm.wins} of ${calm.n}.${cost.en}`, `${observed.sr} U mečevima sa više od ${formatValue('count', mid)} ranih ubistava i asistencija dobio si ${hot.wins} od ${hot.n}, u ostalim ${calm.wins} od ${calm.n}.${cost.sr}`), verdict: c === 'better' ? 'supported' : c === 'worse' ? 'not_supported' : 'open', sample: v.length, confidence: confidenceFor(v.length, { level: 'medium', reason: 'early kills also follow from a good start' }), advice: c === 'better' ? text('The aggressive games go better for you. Early kills also come easier in games that already go well, so keep checking it.', 'Agresivni mečevi ti idu bolje. Rana ubistva lakše dolaze u mečevima koji već idu dobro, pa ovo i dalje provjeravaj.') : c === 'worse' ? text('You like to play aggressively, but those games go worse for you. Choose one early fight on purpose instead of three.', 'Voliš da igraš agresivno, ali ti ti mečevi idu lošije. Umjesto tri rane borbe izaberi jednu sa namjerom.') : text('Aggression does not decide your games so far. What you do after an early kill matters more than another one.', 'Agresivnost za sada ne odlučuje tvoje mečeve. Važnije je šta uradiš poslije ranog ubistva nego još jedno ubistvo.') };
    }
  }
  return { verdict: 'open', observed, advice: text('This describes how you play. Whether it wins more games cannot be read from these numbers alone.', 'Ovo opisuje kako igraš. Da li donosi više pobjeda ne može se pročitati samo iz ovih brojeva.'), sample: row.sample, confidence: row.confidence };
}

function checkComp(p: Preference, f: TftFacts): Omit<PreferenceCheck, 'preference'> {
  const all = comps(f), mine = all.find((c) => c.traitId === p.traitId), n = mine?.matches ?? 0, total = all.reduce((s, c) => s + c.matches, 0), rest = all.filter((c) => c !== mine);
  const others = rest.reduce((s, c) => s + c.matches, 0), top = Math.round((mine?.top4.value ?? 0) * n), topRest = rest.reduce((s, c) => s + Math.round(c.top4.value * c.matches), 0);
  const observed = text(`It was your main trait in ${n} of ${total} matches${mine ? `, average place ${mine.placement.toFixed(1)}, top 4 in ${top}` : ''}. With other comps you reached the top 4 in ${topRest} of ${others}.`, `Bio je tvoj glavni trait u ${n} od ${total} mečeva${mine ? `, prosječno mjesto ${mine.placement.toFixed(1)}, top 4 u ${top}` : ''}. Sa drugim kompozicijama top 4 si uzeo u ${topRest} od ${others}.`);
  if (n < NEED || others < NEED) return { verdict: 'not_enough', observed, advice: more(n < NEED ? NEED - n : NEED - others, n < NEED ? 'this comp' : 'another comp', n < NEED ? 'sa ovom kompozicijom' : 'sa drugom kompozicijom'), sample: n, confidence: confidenceFor(n) };
  const [a, b] = [wilson(top, n), wilson(topRest, others)], v = a.low > b.high ? 'supported' : a.high < b.low ? 'not_supported' : 'open';
  return { verdict: v, observed, sample: n, confidence: confidenceFor(n), advice: v === 'supported' ? text('Your results support it. Keep a second comp ready for lobbies where others play it too.', 'Tvoji rezultati je podržavaju. Drži spremnu i drugu kompoziciju za lobije gdje je i drugi igraju.') : v === 'not_supported' ? text('It is your favourite, but you place worse with it. Play it when the opening fits, not by default.', 'Omiljena ti je, ali sa njom završavaš lošije. Igraj je kad ti početak odgovara, a ne po navici.') : text('No clear difference from your other comps yet. Do not force it when the opening offers something else.', 'Još nema jasne razlike u odnosu na ostale kompozicije. Ne forsiraj je kad ti početak nudi nešto drugo.') };
}

export function checkPreference(p: Preference, f: Facts): PreferenceCheck | null {
  if (p.game !== f.game) return null;
  const r = f.game === 'lol'
    ? p.kind === 'build' ? checkBuild(p, f) : p.kind === 'champion' ? checkChampion(p, f) : p.kind === 'role' ? checkRole(p, f) : p.kind === 'style' ? checkStyle(p, f) : null
    : p.kind === 'composition' ? checkComp(p, f) : p.kind === 'style' ? checkStyle(p, f) : null;
  return r && { preference: p, ...r };
}
export const checkPreferences = (f: Facts): PreferenceCheck[] => f.record.preferences.flatMap((p) => checkPreference(p, f) ?? []);
