import { areaName, areaOf } from '../lol/map.ts';
import { clock, isEpic, isKill, knowledgeOf, monsterName, teamOf, text, type LolEvent, type LolRecord, type Text } from '../lol/index.ts';
import { interest, parseRound, type RoundEntry } from '../tft/index.ts';
import { clipOf, type ClipRef, type Facts, type LolFacts, type TftFacts } from './facts.ts';
import { patterns } from './patterns.ts';

/**
 * Decision exercises from the player's own finished matches. The match stops before a real decision and
 * shows only what the player could know then. There is no answer key: every option gets its benefits and
 * risks, and the facts on the table may lean one way. What really happened comes after the choice.
 */
export interface Option { id: string; label: Text; benefits: Text; risks: Text; for: Text[]; against: Text[] }
export interface Drill {
  id: string; game: 'lol' | 'tft'; kind: 'before_objective' | 'enemy_half' | 'after_kill' | 'gold_plan';
  /** Pattern this trains. */
  topic: string | null;
  matchId: string; playedAt: number | null; championId: number | null;
  stopMs: number | null; round: string | null; clip: ClipRef | null;
  question: Text; known: Text[]; missing: Text[]; options: Option[];
  /** Options the known facts speak for most. Empty when they do not lean anywhere. */
  lean: string[];
  happened: Text[];
  /** Why this one comes up now. */
  reason: Text;
}
export const NOT_ONE_ANSWER = text('More than one of these can be right. The facts here only lean, they do not decide.', 'Više od jednog ovdje može biti dobro. Ove činjenice samo naginju na jednu stranu, ne odlučuju.');

const STOP_BEFORE = 20_000;
interface State { gold: number | null; level: number | null; down: number; enemyDown: number }

/** Only events that were announced or that the player took part in, and only up to `at`. */
export function visibleUntil(r: LolRecord, at: number): LolEvent[] {
  return (r.timeline?.events ?? []).filter((e) => e.tMs <= at && knowledgeOf(e, r.me, teamOf(r.me)) !== 'not_known');
}

function situation(r: LolRecord, at: number): { known: Text[]; state: State } {
  const mine = teamOf(r.me), seen = visibleUntil(r, at), kills = seen.filter(isKill), last = r.timeline!.frames.filter((f) => f.tMs <= at).pop(), me = last?.players.find((p) => p.id === r.me);
  const own = kills.filter((k) => teamOf(k.victim!) !== mine).length, enemy = kills.length - own;
  const lately = kills.filter((k) => at - k.tMs <= 30_000), down = lately.filter((k) => teamOf(k.victim!) === mine && k.victim !== r.me).length, enemyDown = lately.filter((k) => teamOf(k.victim!) !== mine).length;
  const epic = (own: boolean) => seen.filter((e) => isEpic(e) && (e.team === mine) === own && e.team !== null);
  const known: Text[] = [text(`The clock shows ${clock(at)}. Kills are ${own} : ${enemy}.`, `Na satu je ${clock(at)}. Ubistva su ${own} : ${enemy}.`)];
  if (me && me.level !== null && me.currentGold !== null) known.push(text(`You are level ${me.level} with about ${me.currentGold} gold to spend (sample at ${clock(last!.tMs)}).`, `Nivo ti je ${me.level}, a za trošenje imaš oko ${me.currentGold} zlata (uzorak u ${clock(last!.tMs)}).`));
  if (me?.pos) { const a = areaName(areaOf(me.pos)); known.push(text(`At that sample you were around ${a.en}.`, `Na tom uzorku si bio ovdje, otprilike: ${a.sr}.`)); }
  if (down || enemyDown) known.push(text(`In the last 30 seconds ${down} allies and ${enemyDown} enemies died.`, `U posljednjih 30 sekundi umrlo je saigrača: ${down}, protivnika: ${enemyDown}.`));
  const [a, b] = [epic(true), epic(false)];
  if (a.length + b.length) { const l = [...a, ...b].sort((x, y) => y.tMs - x.tMs)[0]!, n = monsterName(l); known.push(text(`Epic monsters are ${a.length} : ${b.length}. The last one was ${n.en} at ${clock(l.tMs)}.`, `Objektivi su ${a.length} : ${b.length}. Zadnji je bio ${n.sr} u ${clock(l.tMs)}.`)); }
  return { known, state: { gold: me?.currentGold ?? null, level: me?.level ?? null, down, enemyDown } };
}
const MISSING = [
  text('Where the enemies out of vision were.', 'Gdje su bili protivnici van vizije.'),
  text('Cooldowns, health and wards at that moment.', 'Cooldowni, health i wardovi u tom trenutku.'),
  text('What your team said or planned.', 'Šta je tvoj tim rekao ili planirao.'),
];

type Side = 'fight' | 'wait' | 'trade' | 'reset';
/** Arguments that follow from the facts shown, never from what happened later. */
function argue(s: State): Record<Side, { for: Text[]; against: Text[] }> {
  const out: Record<Side, { for: Text[]; against: Text[] }> = { fight: { for: [], against: [] }, wait: { for: [], against: [] }, trade: { for: [], against: [] }, reset: { for: [], against: [] } };
  if (s.enemyDown > s.down) { const t = text('More enemies than allies just died, so you have the numbers for a moment.', 'Upravo je umrlo više protivnika nego saigrača, pa ste nakratko brojniji.'); out.fight.for.push(t); out.reset.against.push(t); }
  if (s.down > s.enemyDown) { const t = text('Your team is short of players right now.', 'Tvom timu trenutno fale igrači.'); out.fight.against.push(t); out.trade.for.push(t); out.wait.for.push(t); }
  if (s.gold !== null && s.gold >= 1300) { const t = text(`About ${s.gold} gold is not spent yet: you would fight without items you can afford.`, `Oko ${s.gold} zlata još nije potrošeno: borio bi se bez itema koje možeš kupiti.`); out.reset.for.push(t); out.fight.against.push(t); }
  if (s.gold !== null && s.gold < 500) out.reset.against.push(text(`With about ${s.gold} gold a recall buys little.`, `Sa oko ${s.gold} zlata recall ne donosi mnogo.`));
  return out;
}
const lean = (o: Option[]): string[] => {
  const score = o.map((x) => x.for.length - x.against.length), top = Math.max(...score);
  return top <= 0 || score.every((s) => s === top) ? [] : o.filter((_, i) => score[i] === top).map((x) => x.id);
};

function lolDrills(f: LolFacts): Drill[] {
  const out: Drill[] = [];
  for (const { record: r, report } of f.full) {
    if (!r.timeline) continue;
    const champ = r.participants.find((p) => p.id === r.me)!.championId;
    for (const d of report.decisions) {
      const kind: Drill['kind'] = d.verdict === 'good' ? 'after_kill' : /^Death before/.test(d.title.en) ? 'before_objective' : 'enemy_half';
      // After a kill the question comes right after it; otherwise before the moment.
      const stop = kind === 'after_kill' ? d.tMs + 1000 : Math.max(0, d.tMs - STOP_BEFORE);
      if (stop < 90_000) continue;
      const { known, state } = situation(r, stop), a = argue(state);
      const opt = (id: string, side: Side, label: Text, benefits: Text, risks: Text): Option => ({ id, label, benefits, risks, ...a[side] });
      const options = kind === 'before_objective' ? [
        opt('contest', 'fight', text('Go in with your team and contest it', 'Uđi sa timom i osporavaj objektiv'), text('You can win the objective and the fight in one go.', 'Jednim potezom možeš dobiti i objektiv i borbu.'), text('If you die first, the objective is usually gone too.', 'Ako prvi umreš, objektiv je obično takođe izgubljen.')),
        opt('prepare', 'wait', text('Ward the entrance and wait at a distance', 'Vardaj prilaz i sačekaj na distanci'), text('You stay alive, see who comes and can still react.', 'Ostaješ živ, vidiš ko dolazi i još možeš reagovati.'), text('The enemy may start it for free while you wait.', 'Protivnik ga može početi besplatno dok čekaš.')),
        opt('trade', 'trade', text('Give it up and take something on the other side', 'Prepusti ga i uzmi nešto na drugoj strani'), text('You get a tower, camps or a wave without a fight.', 'Dobijaš kulu, kampove ili wave bez borbe.'), text('Some objectives are worth more than what is free elsewhere.', 'Neki objektivi vrijede više od onoga što je drugdje slobodno.')),
        opt('reset', 'reset', text('Recall, buy and come back', 'Recall, kupi i vrati se'), text('You fight the next one with full health and items.', 'U sljedeću borbu ulaziš sa punim healthom i itemima.'), text('You may be too late for this one.', 'Za ovaj možeš zakasniti.')),
      ] : kind === 'enemy_half' ? [
        opt('stay', 'fight', text('Keep going and look for the play', 'Nastavi i traži akciju'), text('Pressure on their side can open the map.', 'Pritisak na njihovoj strani može otvoriti mapu.'), text('Several enemies can reach you before your team does.', 'Više protivnika može stići do tebe prije tvog tima.')),
        opt('ward', 'wait', text('Place a ward, step back and wait for an ally', 'Postavi ward, povuci se i sačekaj saigrača'), text('You keep the information without the risk.', 'Zadržavaš informaciju bez rizika.'), text('You lose the tempo if nobody comes.', 'Gubiš tempo ako niko ne dođe.')),
        opt('leave', 'reset', text('Leave now and spend your gold', 'Izađi odmah i potroši zlato'), text('Nothing is lost and your items are ready.', 'Ništa nije izgubljeno, a itemi su spremni.'), text('You give up the pressure you had there.', 'Odričeš se pritiska koji si tamo imao.')),
      ] : [
        opt('objective', 'fight', text('Take the nearest objective or tower', 'Uzmi najbliži objektiv ili kulu'), text('A kill is worth most when it becomes something permanent.', 'Ubistvo najviše vrijedi kad postane nešto trajno.'), text('The others can collapse on you while you are low.', 'Ostali mogu doći na tebe dok imaš malo healtha.')),
        opt('farm', 'trade', text('Take the free waves or camps', 'Uzmi slobodne wavee ili kampove'), text('Safe gold and experience while an enemy is dead.', 'Sigurno zlato i iskustvo dok je protivnik mrtav.'), text('The window for an objective closes.', 'Prilika za objektiv se zatvara.')),
        opt('reset', 'reset', text('Recall and spend the gold', 'Recall i potroši zlato'), text('You are stronger for the next fight.', 'Jači si za sljedeću borbu.'), text('The enemy gets back on the map at the same time as you.', 'Protivnik se vraća na mapu kad i ti.')),
      ];
      out.push({
        id: `${r.identity.matchId}|${d.tMs}`, game: 'lol', kind, topic: kind === 'before_objective' ? 'deaths_before_objectives' : kind === 'enemy_half' ? (f.role === 'JUNGLE' ? 'failed_invasions' : 'many_deaths') : 'lost_leads', matchId: r.identity.matchId, playedAt: r.playedAt, championId: champ, stopMs: stop, round: null, clip: clipOf(f, r.identity.matchId),
        question: kind === 'after_kill' ? text('You just got a kill with your team. What do you do now?', 'Upravo ste došli do ubistva. Šta radiš sada?') : kind === 'before_objective' ? text('A neutral objective may be next. What do you do?', 'Sljedeći bi mogao biti objektiv. Šta radiš?') : text('You are moving on the enemy half. What do you do?', 'Krećeš se protivničkom polovinom. Šta radiš?'),
        known, missing: MISSING, options, lean: lean(options),
        happened: [text(`${clock(d.tMs)}: ${d.title.en}. ${d.reason.en}`, `${clock(d.tMs)}: ${d.title.sr}. ${d.reason.sr}`), ...d.evidence.map((e) => text(`${clock(e.tMs!)}: ${e.text.en}`, `${clock(e.tMs!)}: ${e.text.sr}`))], reason: text('', ''),
      });
    }
  }
  return out;
}

function tftDrills(f: TftFacts): Drill[] {
  const rules = f.rules;
  if (!rules) return [];
  const cap = rules.interestStep * rules.maxInterest;
  return f.logs.flatMap((log) => {
    const m = f.matches.find((x) => x.identity.matchId === log.matchId);
    if (!m || m.patch.tftSet !== rules.set) return [];
    const rows = log.rounds.filter((e): e is RoundEntry & { goldAtFight: number; level: number; health: number } => e.goldAtFight !== null && e.level !== null && e.health !== null);
    return rows.flatMap((e, i): Drill[] => {
      const next = rows[i + 1], stage = parseRound(e.round)!.stage, tense = e.goldAtFight >= cap + 10 || (e.goldAtFight >= 20 && e.health <= 35) || (e.result === 'loss' && e.goldAtFight >= cap);
      if (stage < 3 || !tense || !next) return [];
      const rich = text(`${e.goldAtFight} gold: everything above ${cap} earns no interest.`, `${e.goldAtFight} zlata: sve preko ${cap} ne donosi kamatu.`), low = text(`With ${e.health} health a few losses can end the game.`, `Sa ${e.health} healtha nekoliko poraza može završiti meč.`), high = text(`${e.health} health leaves room for a loss.`, `${e.health} healtha ostavlja prostora za poraz.`);
      const over = e.goldAtFight >= cap + 10, danger = e.health <= 35, safe = e.health >= 60;
      const options: Option[] = [
        { id: 'hold', label: text('Keep the gold', 'Sačuvaj zlato'), benefits: text(`You get ${interest(rules, e.goldAtFight)} interest and stay flexible.`, `Dobijaš ${interest(rules, e.goldAtFight)} kamate i ostaješ fleksibilan.`), risks: text('Your board stays as it is for this fight.', 'Tabla za ovu borbu ostaje ista.'), for: safe ? [high] : [], against: [...(danger ? [low] : []), ...(over ? [rich] : [])] },
        { id: 'roll', label: text('Roll for upgrades', 'Rolluj za pojačanja'), benefits: text('The board can get stronger at once.', 'Tabla može odmah biti jača.'), risks: text('You can spend everything and hit nothing.', 'Možeš potrošiti sve i ne pogoditi ništa.'), for: danger ? [low] : [], against: safe ? [high] : [] },
        { id: 'level', label: text('Buy experience', 'Kupi iskustvo'), benefits: text('One more unit now or soon, and better odds for expensive ones.', 'Još jedna jedinica sada ili uskoro i bolje šanse za skupe.'), risks: text('Gold for experience does not upgrade what is on the board.', 'Zlato za iskustvo ne pojačava ono što je na tabli.'), for: over ? [rich] : [], against: danger ? [text('An extra slot helps less than upgrades when every fight counts.', 'Dodatno mjesto pomaže manje od pojačanja kad je svaka borba važna.')] : [] },
      ];
      return [{
        id: `${log.matchId}|${e.round}`, game: 'tft', kind: 'gold_plan', topic: danger ? 'tft_unspent_gold' : 'tft_idle_gold', matchId: log.matchId, playedAt: m.playedAt, championId: null, stopMs: null, round: e.round, clip: clipOf(f, log.matchId),
        question: text(`Round ${e.round}. What do you do with your gold?`, `Runda ${e.round}. Šta radiš sa zlatom?`),
        known: [text(`${e.goldAtFight} gold, level ${e.level}, ${e.health} health.`, `${e.goldAtFight} zlata, nivo ${e.level}, ${e.health} healtha.`), ...(rows[i - 1]?.result ? [rows[i - 1]!.result === 'win' ? text('You won the round before.', 'Prethodnu rundu si dobio.') : rows[i - 1]!.result === 'loss' ? text('You lost the round before.', 'Prethodnu rundu si izgubio.') : text('The round before had no fight.', 'Prethodna runda nije imala borbu.')] : [])],
        missing: [text('Your shop, bench and the units you were looking for.', 'Shop, klupa i jedinice koje si tražio.'), text('Who you were about to fight.', 'Protiv koga je slijedila borba.')],
        options, lean: lean(options),
        happened: [text(`By ${next.round} you had ${next.goldAtFight} gold, level ${next.level} and ${next.health} health.`, `Do ${next.round} imao si ${next.goldAtFight} zlata, nivo ${next.level} i ${next.health} healtha.`), ...(m.stats.placement ? [text(`The match ended in place ${m.stats.placement}.`, `Meč se završio na ${m.stats.placement}. mjestu.`)] : [])], reason: text('', ''),
      }];
    });
  });
}

/** Exercises are not repeated for this long. */
const REST = 14 * 86_400_000;
/**
 * The player's own mistakes first: a pattern that repeats and a kind of decision where the choices went
 * against the facts both move their exercises up.
 */
export function drills(f: Facts): Drill[] {
  const found = new Map(patterns(f).map((p) => [p.id, p])), past = f.record.drills.filter((d) => d.playerId === f.playerId), all = f.game === 'lol' ? lolDrills(f) : tftDrills(f);
  const missed = (kind: string) => past.filter((d) => d.kind === kind).slice(0, 10).filter((d) => !d.leaned).length;
  const weight = (d: Drill) => (d.topic && found.get(d.topic)?.status === 'pattern' ? 3 : 0) + missed(d.kind);
  return all.filter((d) => !past.some((p) => p.drillId === d.id && f.now - p.at < REST)).map((d): Drill => {
    const p = d.topic ? found.get(d.topic) : undefined, n = missed(d.kind);
    return { ...d, reason: p?.status === 'pattern' ? text(`This trains a pattern of yours: ${p.label.en} (${p.hits} of ${p.relevant} matches).`, `Ovo vježba tvoj obrazac: ${p.label.sr} (${p.hits} od ${p.relevant} mečeva).`) : n ? text('In earlier exercises like this your choice went against the facts.', 'U ranijim ovakvim vježbama izbor ti je išao protiv činjenica.') : text('A decision from one of your last matches.', 'Odluka iz jednog od tvojih posljednjih mečeva.') };
  }).sort((a, b) => weight(b) - weight(a) || (b.playedAt ?? 0) - (a.playedAt ?? 0) || (a.stopMs ?? 0) - (b.stopMs ?? 0));
}

/** What is said after the choice. It never calls a choice wrong. */
export function feedback(d: Drill, optionId: string): { leaned: boolean; lines: Text[] } {
  const o = d.options.find((x) => x.id === optionId);
  if (!o) throw new Error('unknown option');
  const best = d.options.filter((x) => d.lean.includes(x.id)), leaned = !best.length || d.lean.includes(optionId);
  const join = (l: Option[], k: 'en' | 'sr') => l.map((x) => `"${x.label[k]}"`).join(', ');
  const lines = [
    !best.length ? text('The known facts do not lean towards any of these. Your reason is what counts: say it in one sentence.', 'Poznate činjenice ne naginju ni na jednu stranu. Važan je tvoj razlog: reci ga jednom rečenicom.')
      : leaned ? text('The facts on the table lean the same way as you.', 'Činjenice na stolu naginju na istu stranu kao i ti.')
        : text(`The facts on the table lean more towards ${join(best, 'en')}. Your choice can still be right if you knew something the data does not have.`, `Činjenice na stolu više naginju na ${join(best, 'sr')}. Tvoj izbor i dalje može biti dobar ako si znao nešto što podaci nemaju.`),
    ...(leaned ? o.for : best.flatMap((x) => x.for)), ...o.against, NOT_ONE_ANSWER,
  ];
  return { leaned, lines };
}
