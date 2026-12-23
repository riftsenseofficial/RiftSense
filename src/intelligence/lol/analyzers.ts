import { mean, type Lane as LaneSchema } from '../core/index.ts';
import type * as z from 'zod';
import { areaName, areaOf, isEnemyHalf, isEnemyJungle, isLane } from './map.ts';
import {
  NO_OPPONENT, NO_STATS, NO_TIMELINE, at, diffAt, hasSmite, missing, share, videoOnly,
  type Analyzer, type Context, type Evidence, type Finding,
} from './metric.ts';
import { clock, teamOf, text, type LolEvent, type LolTimeline } from './model.ts';
import { PHASES, frameAt, goldDiff, isEpic, isKill, monsterName, shopVisits, signed, tookPart } from './timeline.ts';

type Role = z.infer<typeof LaneSchema>;

const LANING_END = PHASES.earlyEndMs;
const withTimeline = (f: (c: Context, t: LolTimeline) => Finding) => (c: Context): Finding => (c.t ? f(c, c.t) : NO_TIMELINE);
const epics = (t: LolTimeline): LolEvent[] => t.events.filter(isEpic);
const deathsOf = (c: Context, t: LolTimeline): LolEvent[] => t.events.filter((e) => isKill(e) && e.victim === c.me.id);
const takedownsOf = (c: Context, t: LolTimeline): LolEvent[] => t.events.filter((e) => isKill(e) && teamOf(e.victim!) !== c.team && tookPart(e, c.me.id));
const spellCasts = (c: Context, id: number): number | null => c.me.spells?.find((s) => s.id === id)?.casts ?? null;

// ------------------------------------------------------------------ every role

const killParticipation: Analyzer = {
  id: 'kill_participation', label: text('Kill participation', 'Učešće u ubistvima'), unit: 'percent', better: 'higher', quality: 'measured',
  improvement: text('Look at the kills of your team that you are not part of, and check on the timeline what you got elsewhere at that moment.', 'Pogledaj ubistva svog tima u kojima nisi učestvovao i provjeri na timeline-u šta si tada dobio na drugom mjestu.'),
  run: (c) => {
    const team = c.r.participants.filter((p) => p.teamId === c.team);
    if (c.me.kills === null || c.me.assists === null || team.some((p) => p.kills === null)) return NO_STATS;
    const all = team.reduce((s, p) => s + p.kills!, 0);
    if (!all) return missing('Your team had no kills.', 'Tvoj tim nije imao ubistava.');
    const mine = c.me.kills + c.me.assists;
    return { value: share(mine, all), explanation: text(`You took part in ${mine} of your team's ${all} kills.`, `Učestvovao si u ${mine} od ${all} ubistava svog tima.`) };
  },
};

const deaths: Analyzer = {
  id: 'deaths_per_10', label: text('Deaths per 10 minutes', 'Smrti na 10 minuta'), unit: 'per_min', better: 'lower', quality: 'measured',
  flag: (v) => v >= 3,
  improvement: text('Open each death on the timeline and write down one thing you knew that could have kept you away.', 'Otvori svaku smrt na timeline-u i zapiši jednu stvar koju si znao, a koja te je mogla zadržati podalje.'),
  run: (c) => {
    if (c.me.deaths === null || !c.minutes) return NO_STATS;
    return {
      value: (c.me.deaths / c.minutes) * 10, explanation: text(`Deaths: ${c.me.deaths} in ${Math.round(c.minutes)} minutes.`, `Smrti: ${c.me.deaths} u ${Math.round(c.minutes)} minuta.`),
      evidence: c.t ? deathsOf(c, c.t).map((e) => at(e.tMs, 'You died', 'Tvoja smrt')) : [],
    };
  },
};

const BEFORE_MS = 60_000;
/** Deaths followed within a minute by an epic monster for the enemy. */
export function deathsBeforeObjectives(c: Context, t: LolTimeline): { death: LolEvent; objective: LolEvent }[] {
  return deathsOf(c, t).flatMap((d) => {
    const o = epics(t).find((e) => e.team !== null && e.team !== c.team && e.tMs >= d.tMs && e.tMs - d.tMs <= BEFORE_MS);
    return o ? [{ death: d, objective: o }] : [];
  });
}
const deathsBefore: Analyzer = {
  id: 'deaths_before_objectives', label: text('Deaths before enemy objectives', 'Smrti prije protivničkih objektiva'), unit: 'count', better: 'lower', quality: 'measured',
  improvement: text('In the minute before a dragon, Herald or Baron, take only fights you do not need to win: staying alive keeps the objective contestable.', 'U minuti prije zmaja, Heralda ili Barona izbjegavaj borbe koje ne moraš dobiti: dok si živ, objektiv se može osporiti.'),
  flag: (v) => v >= 1,
  run: withTimeline((c, t) => {
    const found = deathsBeforeObjectives(c, t);
    return {
      value: found.length, ...(found[0] ? { tMs: found[0].death.tMs } : {}),
      explanation: found.length
        ? text(`After ${found.length} of your deaths the enemy took an epic monster within 60 seconds. The data shows the order, not that one caused the other.`, `Poslije ${found.length} tvojih smrti protivnik je u roku od 60 sekundi uzeo objektiv. Podaci pokazuju redoslijed, a ne da je jedno uzrok drugog.`)
        : text('No death of yours was followed by an enemy epic monster within 60 seconds.', 'Nijednu tvoju smrt nije u roku od 60 sekundi pratio protivnički objektiv.'),
      evidence: found.map(({ death, objective }) => at(death.tMs, `Death, then ${monsterName(objective).en} for the enemy at ${clock(objective.tMs)}`, `Smrt, zatim ${monsterName(objective).sr} za protivnika u ${clock(objective.tMs)}`)),
    };
  }),
};

function participation(id: string, en: string, sr: string, types: string[] | null): Analyzer {
  return {
    id, label: text(en, sr), unit: 'percent', better: 'higher', quality: 'measured',
    improvement: text('Before the next one, finish your farm or your wave early enough to be there when it starts.', 'Prije sljedećeg završi farmu ili wave dovoljno rano da budeš tu kad počne.'),
    run: withTimeline((c, t) => {
      const own = epics(t).filter((e) => e.team === c.team && (!types || types.includes(e.type ?? '')));
      if (!own.length) return missing('Your team took none in this match.', 'Tvoj tim nije uzeo nijedan u ovom meču.');
      const mine = own.filter((e) => tookPart(e, c.me.id));
      return {
        value: share(mine.length, own.length),
        explanation: text(`You are named in ${mine.length} of ${own.length}. Guarding the area without hitting the monster is not recorded.`, `Imenovan si u ${mine.length} od ${own.length}. Čuvanje prostora bez udaranja čudovišta se ne bilježi.`),
        evidence: own.map((e) => (tookPart(e, c.me.id) ? at(e.tMs, `${monsterName(e).en}: you took part`, `${monsterName(e).sr}: učestvovao si`) : at(e.tMs, `${monsterName(e).en}: without you`, `${monsterName(e).sr}: bez tebe`))),
      };
    }),
  };
}
const objectiveParticipation = participation('objective_participation', 'Objective participation', 'Učešće u objektivima', null);

const fightParticipation: Analyzer = {
  id: 'teamfight_participation', label: text('Team fight participation', 'Učešće u teamfightovima'), unit: 'percent', better: 'higher', quality: 'measured',
  improvement: text('Look at the fights that started without you: were you on your way, or busy on the other side of the map?', 'Pogledaj borbe koje su počele bez tebe: da li si bio na putu ili zauzet na drugoj strani mape?'),
  run: withTimeline((c) => {
    if (!c.fights.length) return missing('No fight with at least 3 kills and 6 named players.', 'Nema borbe sa najmanje 3 ubistva i 6 imenovanih igrača.');
    const mine = c.fights.filter((f) => f.involved.includes(c.me.id));
    return {
      value: share(mine.length, c.fights.length),
      explanation: text(`You have a kill, assist or death in ${mine.length} of ${c.fights.length} major fights.`, `Imaš ubistvo, asistenciju ili smrt u ${mine.length} od ${c.fights.length} većih borbi.`),
      evidence: c.fights.map((f) => at(f.startMs, `${f.score.own} : ${f.score.enemy}, ${f.involved.includes(c.me.id) ? 'with you' : 'without you'}`, `${f.score.own} : ${f.score.enemy}, ${f.involved.includes(c.me.id) ? 'sa tobom' : 'bez tebe'}`)),
    };
  }),
};

const fightSurvival: Analyzer = {
  id: 'teamfight_survival', label: text('Team fights survived', 'Preživljeni teamfightovi'), unit: 'percent', better: 'higher', quality: 'measured',
  improvement: text('Pick the last fight you died in and find the first enemy who reached you. Plan your next position around that champion.', 'Izaberi posljednju borbu u kojoj si umro i nađi prvog protivnika koji je stigao do tebe. Sljedeću poziciju planiraj prema tom šampionu.'),
  run: withTimeline((c) => {
    const mine = c.fights.filter((f) => f.involved.includes(c.me.id));
    if (!mine.length) return missing('You are not named in any major fight.', 'Nisi imenovan ni u jednoj većoj borbi.');
    const died = mine.filter((f) => f.kills.some((k) => k.victim === c.me.id));
    return {
      value: share(mine.length - died.length, mine.length), explanation: text(`You died in ${died.length} of the ${mine.length} major fights you were part of.`, `Umro si u ${died.length} od ${mine.length} većih borbi u kojima si učestvovao.`),
      evidence: died.map((f) => at(f.kills.find((k) => k.victim === c.me.id)!.tMs, 'Death in a team fight', 'Smrt u teamfightu')),
    };
  }),
};

const conversion: Analyzer = {
  id: 'kill_conversion', label: text('Kills turned into objectives', 'Ubistva pretvorena u objektive'), unit: 'percent', better: 'higher', quality: 'estimated',
  improvement: text('After a kill, ask right away: which turret, dragon or enemy camp is free for the next 30 seconds?', 'Poslije ubistva se odmah pitaj: koja kula, zmaj ili protivnički kamp je slobodan narednih 30 sekundi?'),
  run: withTimeline((c, t) => {
    const mine = takedownsOf(c, t);
    if (mine.length < 3) return missing('Fewer than 3 kills with you: too few for a share.', 'Manje od 3 ubistva sa tobom: premalo za procenat.');
    const gain = (k: LolEvent) => t.events.find((e) => (isEpic(e) || e.kind === 'building' || e.kind === 'plate') && e.team === c.team && e.tMs >= k.tMs && e.tMs - k.tMs <= BEFORE_MS);
    const hit = mine.filter(gain);
    return {
      value: share(hit.length, mine.length),
      explanation: text(`After ${hit.length} of ${mine.length} kills with you, your team took an epic monster, plate or building within 60 seconds. They need not be connected.`, `Poslije ${hit.length} od ${mine.length} ubistava sa tobom, tvoj tim je u roku od 60 sekundi uzeo objektiv, ploču ili kulu. Ne moraju biti povezani.`),
      evidence: hit.map((k) => { const g = gain(k)!; const w = isEpic(g) ? monsterName(g) : g.kind === 'plate' ? text('turret plate', 'ploča kule') : text('building', 'kula ili inhibitor'); return at(k.tMs, `Kill, then ${w.en} at ${clock(g.tMs)}`, `Ubistvo, zatim ${w.sr} u ${clock(g.tMs)}`); }),
    };
  }),
};

const LEAD = 1500;
const leadConversion: Analyzer = {
  id: 'lead_conversion', label: text('What became of the lead at 15:00', 'Šta je bilo s prednošću iz 15:00'), unit: 'signed_gold', better: 'higher', quality: 'sampled',
  improvement: text('With a team lead, choose the next objective before the next fight, so that a win of the fight has a target.', 'Kad vodite, izaberi sljedeći objektiv prije sljedeće borbe, da dobijena borba ima cilj.'),
  flag: (v) => v <= -LEAD,
  run: withTimeline((c, t) => {
    const d = goldDiff(t, c.team);
    const start = d.find((x) => Math.abs(x.tMs - 15 * 60_000) <= 30_000);
    if (!start) return missing('There is no sample at 15:00.', 'Nema uzorka u 15:00.');
    if (start.diff < LEAD) return missing(`Your team was not ahead by ${LEAD} gold at 15:00.`, `Tvoj tim u 15:00 nije vodio za ${LEAD} zlata.`);
    const end = d.filter((x) => x.tMs <= 25 * 60_000 + 30_000).pop()!;
    if (end.tMs <= start.tMs) return missing('The match ended too early.', 'Meč se završio prerano.');
    return {
      value: end.diff - start.diff, tMs: end.tMs, versus: { value: 0, origin: text('keeping the lead', 'zadržana prednost') },
      explanation: text(`Your team led by ${signed(start.diff)} at ${clock(start.tMs)} and stood at ${signed(end.diff)} at ${clock(end.tMs)}.`, `Tvoj tim je vodio za ${signed(start.diff)} u ${clock(start.tMs)}, a u ${clock(end.tMs)} razlika je bila ${signed(end.diff)}.`),
      evidence: [at(start.tMs, `Team gold ${signed(start.diff)}`, `Zlato tima ${signed(start.diff)}`), at(end.tMs, `Team gold ${signed(end.diff)}`, `Zlato tima ${signed(end.diff)}`)],
    };
  }),
};

const recall: Analyzer = {
  id: 'first_recall', label: text('First shop visit without dying', 'Prva kupovina bez smrti'), unit: 'time', better: null, quality: 'estimated', improvement: null,
  run: withTimeline((c, t) => {
    const visits = shopVisits(t, c.me.id);
    if (!visits) return missing('This timeline has no purchases.', 'Ovaj timeline nema kupovine.');
    const back = visits.filter((v) => !v.afterDeath);
    if (!back.length) return missing('No shop visit apart from those after a death.', 'Nema kupovine osim onih poslije smrti.');
    const f = back.map((v) => ({ v, gold: t.frames.filter((x) => x.tMs <= v.tMs).pop()?.players.find((p) => p.id === c.me.id)?.currentGold ?? null }));
    return {
      value: back[0]!.tMs / 1000, tMs: back[0]!.tMs,
      explanation: text(`You shopped ${back.length} times without a death just before it, first at ${clock(back[0]!.tMs)}. Recalls themselves are not recorded, and neither is the reason.`, `Kupovao si ${back.length} puta bez smrti neposredno prije, prvi put u ${clock(back[0]!.tMs)}. Sam recall se ne bilježi, a ni razlog.`),
      evidence: f.map(({ v, gold }) => (gold === null ? at(v.tMs, 'Shop visit', 'Kupovina') : at(v.tMs, `Shop visit, about ${gold} unspent gold at the sample before`, `Kupovina, oko ${gold} nepotrošenog zlata na uzorku prije`))),
    };
  }),
};

/** Our own limits for "clearly behind"; shown as a reason to look, not as a rating. */
const BEHIND = { gold: 800, xp: 700, cs: 15 };
const diffs = (['gold', 'xp', 'cs'] as const).flatMap((key) => [10, 15].map((m): Analyzer => {
  const name = { gold: text('Gold', 'Zlato'), xp: text('XP', 'XP'), cs: text('CS', 'CS') }[key];
  return {
    id: `${key}_diff_${m}`, label: text(`${name.en} difference at ${m}:00`, `${name.sr}: razlika u ${m}:00`), unit: `signed_${key}`, better: 'higher', quality: 'sampled', flag: (v) => v <= -BEHIND[key],
    improvement: text('Find the first minute on the Economy chart where the gap opens and see what happened there.', 'Nađi na grafikonu Ekonomija prvi minut u kojem se razlika otvara i pogledaj šta se tada desilo.'),
    run: (c) => diffAt(c, m, key, key === 'gold' ? 'gold' : key === 'xp' ? 'XP' : 'CS', key === 'gold' ? 'zlata' : key === 'xp' ? 'XP' : 'CS'),
  };
}));

const GENERAL: Analyzer[] = [...diffs, killParticipation, deaths, deathsBefore, objectiveParticipation, fightParticipation, fightSurvival, conversion, leadConversion, recall];

// ------------------------------------------------------------------ jungle

const firstClear: Analyzer = {
  id: 'first_clear_cs', label: text('First clear: jungle CS at 4:00', 'Prvi clear: CS iz džungle u 4:00'), unit: 'cs', better: 'higher', quality: 'sampled',
  improvement: text('Practise your first clear in the practice tool until the last camp is done before the scuttle crab appears.', 'Vježbaj prvi clear u practice modu dok posljednji kamp ne završiš prije pojave scuttle kraba.'),
  run: withTimeline((c, t) => {
    const f = frameAt(t, 4 * 60_000);
    const mine = f?.players.find((p) => p.id === c.me.id)?.jungleCs;
    if (!f || mine == null) return missing('There is no sample at 4:00.', 'Nema uzorka u 4:00.');
    const theirs = c.opponent ? (f.players.find((p) => p.id === c.opponent!.id)?.jungleCs ?? null) : null;
    return {
      value: mine, tMs: f.tMs, ...(theirs === null ? {} : { versus: { value: theirs, origin: text('enemy jungler', 'protivnički džungler') } }),
      explanation: text(`Jungle CS ${mine} at ${clock(f.tMs)}${theirs === null ? '' : `, the enemy jungler had ${theirs}`}. Which camps and in which order is not recorded.`, `CS iz džungle ${mine} u ${clock(f.tMs)}${theirs === null ? '' : `, protivnički džungler je imao ${theirs}`}. Koji kampovi i kojim redom, to se ne bilježi.`),
      evidence: [at(f.tMs, `Jungle CS ${mine}`, `CS iz džungle ${mine}`)],
    };
  }),
};

/** Minutes between samples from 2:00 to 20:00 with what the player did in them. */
function minutesPlayed(c: Context, t: LolTimeline): { from: number; to: number; cs: number; xp: number; active: boolean; dead: boolean }[] {
  const out = [];
  for (let i = 1; i < t.frames.length; i++) {
    const [a, b] = [t.frames[i - 1]!, t.frames[i]!];
    if (a.tMs < 110_000 || a.tMs >= 20 * 60_000 || b.tMs - a.tMs > 70_000) continue;
    const p = a.players.find((x) => x.id === c.me.id)!;
    const q = b.players.find((x) => x.id === c.me.id)!;
    if (p.cs === null || q.cs === null || p.xp === null || q.xp === null) continue;
    const inside = t.events.filter((e) => e.tMs >= a.tMs && e.tMs < b.tMs);
    out.push({
      from: a.tMs, to: b.tMs, cs: q.cs - p.cs, xp: q.xp - p.xp,
      dead: t.events.some((e) => e.kind === 'kill' && e.victim === c.me.id && e.tMs < b.tMs && e.tMs > a.tMs - 30_000),
      active: inside.some((e) => (e.kind === 'kill' || e.kind === 'monster' || e.kind === 'building' || e.kind === 'plate') && tookPart(e, c.me.id)),
    });
  }
  return out;
}
const TOO_FEW_MINUTES = missing('Too few complete one-minute samples.', 'Premalo potpunih uzoraka na minut.');

const farmingTime: Analyzer = {
  id: 'farming_minutes', label: text('Minutes with farm', 'Minute sa farmom'), unit: 'percent', better: null, quality: 'sampled', improvement: null,
  run: withTimeline((c, t) => {
    const m = minutesPlayed(c, t);
    if (m.length < 8) return TOO_FEW_MINUTES;
    const farm = m.filter((x) => x.cs >= 4);
    return {
      value: share(farm.length, m.length), explanation: text(`In ${farm.length} of ${m.length} minutes between 2:00 and 20:00 you gained at least 4 CS. Seconds spent farming are not recorded.`, `U ${farm.length} od ${m.length} minuta između 2:00 i 20:00 dobio si najmanje 4 CS. Sekunde provedene u farmi se ne bilježe.`),
    };
  }),
};
const downtime: Analyzer = {
  id: 'quiet_minutes', label: text('Quiet minutes (estimated downtime)', 'Tihe minute (procjena praznog hoda)'), unit: 'count', better: 'lower', quality: 'estimated',
  improvement: text('Plan the next two camps while you do the current one, so that a walk always ends at something.', 'Dok radiš jedan kamp, planiraj sljedeća dva, da svaki hod završi nečim korisnim.'),
  run: withTimeline((c, t) => {
    const m = minutesPlayed(c, t);
    if (m.length < 8) return TOO_FEW_MINUTES;
    const quiet = m.filter((x) => x.cs === 0 && !x.active && !x.dead);
    return {
      value: quiet.length, ...(quiet[0] ? { tMs: quiet[0].from } : {}),
      explanation: text(`${quiet.length} of ${m.length} minutes until 20:00 brought no CS, kill, assist or objective and no death. Recalls, warding and pressure look the same in this data.`, `${quiet.length} od ${m.length} minuta do 20:00 nije donijelo CS, ubistvo, asistenciju ni objektiv, a nisi ni umro. Recall, vardovanje i pritisak u ovim podacima izgledaju isto.`),
      evidence: quiet.map((x) => at(x.from, `Nothing recorded until ${clock(x.to)}`, `Ništa zabilježeno do ${clock(x.to)}`)),
    };
  }),
};

interface LaneFight { tMs: number; area: 'top' | 'mid' | 'bot'; own: number; enemy: number; bothJunglers: boolean }
/** Fights with you in a lane before 14:00, read from kills. Needs event positions. */
export function laneFights(c: Context, t: LolTimeline): LaneFight[] | null {
  const kills = t.events.filter((e) => isKill(e) && e.tMs < LANING_END);
  if (kills.length && kills.every((e) => !e.pos)) return null;
  const groups: LolEvent[][] = [];
  for (const k of kills) {
    if (!k.pos || !isLane(areaOf(k.pos))) continue;
    const g = groups[groups.length - 1];
    const last = g?.[g.length - 1];
    if (last && k.tMs - last.tMs <= 20_000 && areaOf(last.pos!) === areaOf(k.pos)) g!.push(k);
    else groups.push([k]);
  }
  const named = (g: LolEvent[]) => new Set(g.flatMap((k) => [k.actor, k.victim, ...k.assists]));
  return groups.filter((g) => named(g).has(c.me.id)).map((g) => ({
    tMs: g[0]!.tMs, area: areaOf(g[0]!.pos!) as LaneFight['area'],
    own: g.filter((k) => teamOf(k.victim!) !== c.team).length, enemy: g.filter((k) => teamOf(k.victim!) === c.team).length,
    bothJunglers: c.opponent !== null && named(g).has(c.opponent.id),
  }));
}
const NO_POSITIONS = missing('The events of this match have no positions.', 'Događaji ovog meča nemaju pozicije.');
const laneEvidence = (g: LaneFight): Evidence => { const a = areaName(g.area); return at(g.tMs, `Around ${a.en}: ${g.own} : ${g.enemy}`, `${a.sr}, otprilike: ${g.own} : ${g.enemy}`); };
const gank = (id: string, en: string, sr: string, better: Analyzer['better'], pick: (g: LaneFight) => boolean, what: (n: number) => ReturnType<typeof text>, improvement: Analyzer['improvement']): Analyzer => ({
  id, label: text(en, sr), unit: 'count', better, quality: 'estimated', improvement,
  run: withTimeline((c, t) => {
    const all = laneFights(c, t);
    if (!all) return NO_POSITIONS;
    const g = all.filter(pick);
    return { value: g.length, ...(g[0] ? { tMs: g[0].tMs } : {}), explanation: what(g.length), evidence: g.map(laneEvidence) };
  }),
});
const ganksAll = gank('gank_attempts', 'Lane fights before 14:00 (gank attempts with evidence)', 'Borbe na lajnama prije 14:00 (gankovi s dokazom)', null, () => true,
  (n) => text(`At least ${n}: only ganks that ended with a kill or death are visible. Ganks without a kill are not recorded.`, `Najmanje ${n}: vide se samo gankovi sa ubistvom ili smrću. Gankovi bez ubistva se ne bilježe.`), null);
const ganksWon = gank('ganks_won', 'Successful ganks', 'Uspješni gankovi', 'higher', (g) => g.own > g.enemy,
  (n) => text(`${n} lane fights with you ended with more kills for your team.`, `${n} borbi na lajni sa tobom završilo se s više ubistava za tvoj tim.`),
  text('Before the next gank check two things: does the enemy still have an escape, and can your laner follow?', 'Prije sljedećeg ganka provjeri dvije stvari: ima li protivnik bijeg i može li tvoj lajner da prati?'));
const ganksLost = gank('ganks_failed', 'Failed ganks with evidence', 'Neuspjeli gankovi s dokazom', 'lower', (g) => g.own < g.enemy,
  (n) => text(`${n} lane fights with you ended with more deaths for your team. Ganks where nobody died are not visible.`, `${n} borbi na lajni sa tobom završilo se s više smrti tvog tima. Gankovi u kojima niko nije umro nisu vidljivi.`),
  text('Look at the wave and the health of your laner before you commit. If both are bad, take a camp instead.', 'Prije ulaska pogledaj wave i zdravlje svog lajnera. Ako je oboje loše, uzmi radije kamp.'));
const counterGanks: Analyzer = {
  id: 'counter_ganks', label: text('Lane fights with both junglers', 'Borbe na lajni sa oba džunglera'), unit: 'signed_count', better: 'higher', quality: 'estimated',
  improvement: text('When you know where the enemy jungler is likely to go, clear towards that side.', 'Kad znaš kuda će protivnički džungler vjerovatno ići, čisti kampove prema toj strani.'),
  run: withTimeline((c, t) => {
    if (!c.opponent) return NO_OPPONENT;
    const all = laneFights(c, t);
    if (!all) return NO_POSITIONS;
    const g = all.filter((x) => x.bothJunglers);
    if (!g.length) return missing('No lane fight before 14:00 names both junglers.', 'Nijedna borba na lajni prije 14:00 ne imenuje oba džunglera.');
    const v = g.reduce((s, x) => s + x.own - x.enemy, 0);
    return { value: v, tMs: g[0]!.tMs, explanation: text(`${g.length} fights, ${signed(v)} kills for your team. Who came first and who answered is not recorded.`, `${g.length} borbi, ${signed(v)} ubistava za tvoj tim. Ko je došao prvi, a ko odgovorio, to se ne bilježi.`), evidence: g.map(laneEvidence) };
  }),
};

const jungleEfficiency: Analyzer = {
  id: 'jungle_cs_per_min', label: text('Jungle CS per minute', 'CS iz džungle po minuti'), unit: 'per_min', better: 'higher', quality: 'measured',
  improvement: text('Between ganks return to the nearest camp that is up, and check your camp timers when you recall.', 'Između gankova se vrati na najbliži kamp koji je živ, a kod recall-a provjeri tajmere kampova.'),
  run: (c) => {
    if (c.me.jungleCs === null || !c.minutes) return NO_STATS;
    const theirs = c.opponent?.jungleCs;
    return {
      value: c.me.jungleCs / c.minutes, ...(theirs == null ? {} : { versus: { value: theirs / c.minutes, origin: text('enemy jungler', 'protivnički džungler') } }),
      explanation: text(`${c.me.jungleCs} jungle CS in ${Math.round(c.minutes)} minutes${theirs == null ? '' : `, the enemy jungler had ${theirs}`}.`, `${c.me.jungleCs} CS iz džungle u ${Math.round(c.minutes)} minuta${theirs == null ? '' : `, protivnički džungler je imao ${theirs}`}.`),
    };
  },
};
const objectiveControl: Analyzer = {
  id: 'objective_control', label: text('Epic monsters for your team', 'Objektivi za tvoj tim'), unit: 'percent', better: 'higher', quality: 'measured',
  improvement: text('Write down which objective comes next at every recall, and be on that side of the map a minute earlier.', 'Kod svakog recall-a odredi koji je objektiv sljedeći i budi na toj strani mape minut ranije.'),
  run: withTimeline((c, t) => {
    const all = epics(t).filter((e) => e.team !== null);
    if (!all.length) return missing('No epic monster was taken.', 'Nijedan objektiv nije uzet.');
    const own = all.filter((e) => e.team === c.team);
    return {
      value: share(own.length, all.length), versus: { value: 50, origin: text('an even split', 'ravna podjela') }, explanation: text(`Your team took ${own.length} of ${all.length}. This is a team result.`, `Tvoj tim je uzeo ${own.length} od ${all.length}. Ovo je rezultat tima.`),
      evidence: all.map((e) => (e.team === c.team ? at(e.tMs, `${monsterName(e).en} for your team`, `${monsterName(e).sr} za tvoj tim`) : at(e.tMs, `${monsterName(e).en} for the enemy`, `${monsterName(e).sr} za protivnika`))),
    };
  }),
};
const smite: Analyzer = {
  id: 'smite_casts', label: text('Smite casts', 'Korišćenja Smite-a'), unit: 'count', better: null, quality: 'measured', improvement: null,
  run: (c) => {
    if (hasSmite(c.me) === false) return missing('You did not have Smite.', 'Nisi imao Smite.');
    const n = spellCasts(c, 11);
    if (n === null) return NO_STATS;
    const stolen = c.me.objectivesStolen;
    return { value: n, explanation: text(`${n} casts in the match${stolen === null ? '' : `, ${stolen} objectives stolen`}. When and on what it was used is not recorded.`, `${n} korišćenja u meču${stolen === null ? '' : `, ukradenih objektiva: ${stolen}`}. Kada i na čemu, to se ne bilježi.`) };
  },
};
const counterJungle: Analyzer = {
  id: 'enemy_jungle_cs', label: text('CS from the enemy jungle', 'CS iz protivničke džungle'), unit: 'cs', better: null, quality: 'measured', improvement: null,
  run: (c) => {
    if (c.me.enemyJungleCs === null) return NO_STATS;
    const theirs = c.opponent?.enemyJungleCs;
    return {
      value: c.me.enemyJungleCs, ...(theirs == null ? {} : { versus: { value: theirs, origin: text('enemy jungler in your jungle', 'protivnički džungler u tvojoj džungli') } }),
      explanation: text(`${c.me.enemyJungleCs} CS from enemy camps over the whole match.`, `${c.me.enemyJungleCs} CS iz protivničkih kampova u cijelom meču.`),
    };
  },
};
const invasions: Analyzer = {
  id: 'invasion_outcome', label: text('Kills minus deaths in the enemy jungle before 20:00', 'Ubistva minus smrti u protivničkoj džungli prije 20:00'), unit: 'signed_count', better: 'higher', quality: 'estimated',
  improvement: text('Enter the enemy jungle when the lanes next to it can move first, or when you have just seen the enemy jungler elsewhere.', 'Ulazi u protivničku džunglu kad lajne pored nje mogu prve da krenu ili kad si upravo vidio protivničkog džunglera na drugom mjestu.'),
  run: withTimeline((c, t) => {
    const here = t.events.filter((e) => isKill(e) && e.tMs < 20 * 60_000 && e.pos && isEnemyJungle(areaOf(e.pos), c.team) && (e.victim === c.me.id || tookPart(e, c.me.id)));
    if (!here.length) return missing('No kill or death of yours in the enemy jungle before 20:00. Quiet invasions are not visible.', 'Nemaš ubistvo ni smrt u protivničkoj džungli prije 20:00. Tihe invazije nisu vidljive.');
    const died = here.filter((e) => e.victim === c.me.id).length;
    return {
      value: here.length - 2 * died, tMs: here[0]!.tMs, explanation: text(`${here.length - died} kills with you and ${died} deaths. The area is approximate.`, `${here.length - died} ubistava sa tobom i ${died} smrti. Oblast je približna.`),
      evidence: here.map((e) => (e.victim === c.me.id ? at(e.tMs, 'You died there', 'Tu si umro') : at(e.tMs, 'Kill with you', 'Ubistvo sa tobom'))),
    };
  }),
};

const JUNGLE: Analyzer[] = [
  firstClear, jungleEfficiency, farmingTime, downtime, ganksAll, ganksWon, ganksLost, counterGanks, counterJungle, invasions, objectiveControl,
  participation('dragon_participation', 'Dragon participation', 'Učešće u zmajevima', ['DRAGON']), participation('baron_participation', 'Baron participation', 'Učešće u Baronima', ['BARON_NASHOR']), smite,
  videoOnly('smite_timing', 'Smite timing on objectives', 'Tajming Smite-a na objektivima'), videoOnly('target_selection', 'Target selection', 'Izbor mete'),
];

// ------------------------------------------------------------------ lanes

const csPerMin: Analyzer = {
  id: 'cs_per_min', label: text('CS per minute', 'CS po minuti'), unit: 'per_min', better: 'higher', quality: 'measured',
  improvement: text('Pick one phase of the game where the Economy chart goes flat and plan where your next wave comes from.', 'Izaberi dio igre u kojem grafikon Ekonomija stagnira i planiraj odakle ti dolazi sljedeći wave.'),
  run: (c) => (c.me.cs === null || !c.minutes ? NO_STATS : { value: c.me.cs / c.minutes, explanation: text(`${c.me.cs} CS in ${Math.round(c.minutes)} minutes.`, `${c.me.cs} CS u ${Math.round(c.minutes)} minuta.`) }),
};
const damagePerGold: Analyzer = {
  id: 'damage_per_gold', label: text('Damage to champions per 100 gold', 'Šteta šampionima na 100 zlata'), unit: 'count', better: 'higher', quality: 'measured',
  improvement: text('Check whether you were in the fights your gold was made for, and whether your items fit the enemy team.', 'Provjeri da li si bio u borbama za koje ti je zlato i da li ti itemi odgovaraju protivničkom timu.'),
  run: (c) => (c.me.damage === null || !c.me.gold ? NO_STATS : { value: (c.me.damage / c.me.gold) * 100, explanation: text(`${c.me.damage} damage from ${c.me.gold} gold.`, `${c.me.damage} štete od ${c.me.gold} zlata.`) }),
};
const roaming = (home: 'mid' | 'bot'): Analyzer => ({
  id: 'roam_takedowns', label: text('Kills away from your lane before 14:00', 'Ubistva van svoje lajne prije 14:00'), unit: 'count', better: 'higher', quality: 'estimated',
  improvement: text('Move when your wave has just been pushed in: then you lose the least by leaving.', 'Kreni kad ti je wave upravo uguran: tada najmanje gubiš odlaskom.'),
  run: withTimeline((c, t) => {
    const mine = takedownsOf(c, t).filter((e) => e.tMs < LANING_END);
    if (mine.length && mine.every((e) => !e.pos)) return NO_POSITIONS;
    const away = mine.filter((e) => e.pos && areaOf(e.pos) !== home);
    return {
      value: away.length, explanation: text(`${away.length} of ${mine.length} early kills with you were outside your lane. Roams without a kill are not visible.`, `${away.length} od ${mine.length} ranih ubistava sa tobom bilo je van tvoje lajne. Odlasci bez ubistva nisu vidljivi.`),
      evidence: away.map((e) => { const a = areaName(areaOf(e.pos!)); return at(e.tMs, `Kill around ${a.en}`, `Ubistvo, ${a.sr} (otprilike)`); }),
    };
  }),
});
const jungleSynergy: Analyzer = {
  id: 'jungle_synergy', label: text('Early kills together with your jungler', 'Rana ubistva zajedno sa džunglerom'), unit: 'count', better: 'higher', quality: 'measured',
  improvement: text('Tell your jungler when your wave is on the enemy side and you can move first.', 'Reci džungleru kad ti je wave na protivničkoj strani i možeš prvi da kreneš.'),
  run: withTimeline((c, t) => {
    const j = c.r.participants.filter((p) => p.teamId === c.me.teamId && p.role === 'JUNGLE');
    if (j.length !== 1) return missing('It is not clear who your jungler was.', 'Nije jasno ko ti je bio džungler.');
    const both = takedownsOf(c, t).filter((e) => e.tMs < LANING_END && tookPart(e, j[0]!.id));
    return { value: both.length, explanation: text(`${both.length} kills before 14:00 name you both.`, `${both.length} ubistava prije 14:00 imenuje obojicu.`), evidence: both.map((e) => at(e.tMs, 'Kill with your jungler', 'Ubistvo sa džunglerom')) };
  }),
};
const teleport: Analyzer = {
  id: 'teleport_casts', label: text('Teleport casts', 'Korišćenja Teleporta'), unit: 'count', better: null, quality: 'measured', improvement: null,
  run: (c) => {
    if (c.me.spells && !c.me.spells.some((s) => s.id === 12)) return missing('You did not have Teleport.', 'Nisi imao Teleport.');
    const n = spellCasts(c, 12);
    return n === null ? NO_STATS : { value: n, explanation: text(`${n} casts. When and where to is not recorded.`, `${n} korišćenja. Kada i kuda, to se ne bilježi.`) };
  },
};
const splitPush: Analyzer = {
  id: 'side_turrets_alone', label: text('Side lane turrets without help after 14:00', 'Kule na bočnim lajnama bez pomoći poslije 14:00'), unit: 'count', better: null, quality: 'measured', improvement: null,
  run: withTimeline((c, t) => {
    const mine = t.events.filter((e) => e.kind === 'building' && e.type === 'TOWER_BUILDING' && e.actor === c.me.id && !e.assists.length && e.tMs >= LANING_END && (e.lane === 'TOP_LANE' || e.lane === 'BOT_LANE'));
    return { value: mine.length, explanation: text(`${mine.length} turrets where you are the only one named. Pressure without a turret is not visible.`, `${mine.length} kula kod kojih si jedini imenovan. Pritisak bez srušene kule nije vidljiv.`), evidence: mine.map((e) => at(e.tMs, 'Turret taken alone', 'Kula srušena bez pomoći')) };
  }),
};
const firstItem: Analyzer = {
  id: 'first_item_time', label: text('First completed item', 'Prvi završen item'), unit: 'time', better: 'lower', quality: 'measured',
  improvement: text('Compare your CS at 10:00 with earlier matches: most of the delay of the first item comes from there or from deaths.', 'Uporedi CS u 10:00 sa ranijim mečevima: kašnjenje prvog itema najčešće dolazi odatle ili od smrti.'),
  run: withTimeline((c, t) => {
    if (!c.completedItems) return missing('Item data of this patch is not loaded.', 'Podaci o itemima za ovaj patch nisu učitani.');
    const visits = shopVisits(t, c.me.id);
    if (!visits) return missing('This timeline has no purchases.', 'Ovaj timeline nema kupovine.');
    const v = visits.find((x) => x.items.some((i) => c.completedItems!.has(i)));
    return v ? { value: v.tMs / 1000, tMs: v.tMs, explanation: text(`Bought at ${clock(v.tMs)}.`, `Kupljen u ${clock(v.tMs)}.`), evidence: [at(v.tMs, 'First completed item', 'Prvi završen item')] } : missing('No completed item was bought.', 'Nije kupljen nijedan završen item.');
  }),
};
const damageShare: Analyzer = {
  id: 'damage_share', label: text('Share of team damage', 'Udio u šteti tima'), unit: 'percent', better: 'higher', quality: 'measured',
  improvement: text('Watch how late you enter fights. More hits usually come from a safer position, not from a braver one.', 'Prati koliko kasno ulaziš u borbe. Više udaraca obično dolazi iz sigurnije pozicije, a ne iz hrabrije.'),
  run: (c) => {
    const team = c.r.participants.filter((p) => p.teamId === c.me.teamId);
    if (c.me.damage === null || team.some((p) => p.damage === null)) return NO_STATS;
    const all = team.reduce((s, p) => s + p.damage!, 0);
    return all ? { value: share(c.me.damage, all), explanation: text(`${c.me.damage} of ${all} damage to champions.`, `${c.me.damage} od ${all} štete šampionima.`) } : NO_STATS;
  },
};
const vision: Analyzer = {
  id: 'vision_per_min', label: text('Vision score per minute', 'Vision score po minuti'), unit: 'per_min', better: 'higher', quality: 'measured',
  improvement: text('Buy a control ward at every recall and use the trinket as soon as it is ready.', 'Kupi control ward kod svakog recall-a i koristi trinket čim je spreman.'),
  run: (c) => {
    if (c.me.visionScore === null || !c.minutes) return NO_STATS;
    const theirs = c.opponent?.visionScore;
    const parts = [c.me.wardsPlaced, c.me.wardsKilled, c.me.controlWards];
    const detail = parts.includes(null) ? null : parts;
    return {
      value: c.me.visionScore / c.minutes, ...(theirs == null ? {} : { versus: { value: theirs / c.minutes, origin: text('your direct opponent', 'direktni protivnik') } }),
      explanation: text(`Vision score ${c.me.visionScore}${detail ? `: ${detail[0]} wards placed, ${detail[1]} destroyed, ${detail[2]} control wards bought` : ''}.`, `Vision score ${c.me.visionScore}${detail ? `: postavljeno ${detail[0]}, uništeno ${detail[1]}, kupljeno control wardova ${detail[2]}` : ''}.`),
    };
  },
};
const objectivePrep: Analyzer = {
  id: 'wards_before_objectives', label: text('Objectives you warded before', 'Objektivi prije kojih si vardovao'), unit: 'percent', better: 'higher', quality: 'estimated',
  improvement: text('Place a ward near the next objective one to two minutes before it can be fought over, not when the fight starts.', 'Postavi ward kod sljedećeg objektiva minut do dva prije borbe za njega, a ne kad borba počne.'),
  run: withTimeline((c, t) => {
    if (!t.events.some((e) => e.kind === 'ward')) return missing('This timeline has no wards.', 'Ovaj timeline nema wardove.');
    const all = epics(t);
    if (!all.length) return missing('No epic monster was taken.', 'Nijedan objektiv nije uzet.');
    const mine = (o: LolEvent) => t.events.filter((e) => e.kind === 'ward' && e.actor === c.me.id && e.tMs <= o.tMs && o.tMs - e.tMs <= 90_000).length;
    const done = all.filter((o) => mine(o) > 0);
    return {
      value: share(done.length, all.length), explanation: text(`You placed a ward in the 90 seconds before ${done.length} of ${all.length} epic monsters. Where the wards stood is not recorded.`, `Postavio si ward u 90 sekundi prije ${done.length} od ${all.length} objektiva. Gdje su wardovi stajali, to se ne bilježi.`),
      evidence: all.map((o) => at(o.tMs, `${monsterName(o).en}: ${mine(o)} wards before it`, `${monsterName(o).sr}: ${mine(o)} wardova prije njega`)),
    };
  }),
};
const lanePressure: Analyzer = {
  id: 'bot_gold_diff_10', label: text('Bot lane gold difference at 10:00', 'Razlika u zlatu bot lajne u 10:00'), unit: 'signed_gold', better: 'higher', quality: 'sampled',
  improvement: text('Look at the first two deaths or lost waves in your lane: that is where the gap usually starts.', 'Pogledaj prve dvije smrti ili izgubljene wave-ove na lajni: tu razlika obično počinje.'),
  run: withTimeline((c, t) => {
    const duo = (team: number) => c.r.participants.filter((p) => p.teamId === team && (p.role === 'BOTTOM' || p.role === 'UTILITY')).map((p) => p.id);
    const [own, enemy] = [duo(c.team), duo(c.team === 100 ? 200 : 100)];
    const f = frameAt(t, 600_000);
    if (own.length !== 2 || enemy.length !== 2) return missing('The bot lane pairs are not clear.', 'Parovi na bot lajni nisu jasni.');
    const gold = (ids: number[]) => { const g = ids.map((i) => f?.players.find((p) => p.id === i)?.gold ?? null); return g.includes(null) ? null : g.reduce<number>((s, x) => s + x!, 0); };
    const [a, b] = [gold(own), gold(enemy)];
    if (!f || a === null || b === null) return missing('There is no sample at 10:00.', 'Nema uzorka u 10:00.');
    return { value: a - b, tMs: f.tMs, versus: { value: 0, origin: text('an even lane', 'izjednačena lajna') }, explanation: text(`Your pair had ${a} gold, the enemy pair ${b}.`, `Vaš par je imao ${a} zlata, protivnički ${b}.`), evidence: [at(f.tMs, `Sample: ${a} against ${b}`, `Uzorak: ${a} prema ${b}`)] };
  }),
};

export const ROLE_ANALYZERS: Record<Role, Analyzer[]> = {
  JUNGLE,
  TOP: [csPerMin, teleport, splitPush, videoOnly('wave_management', 'Wave management', 'Kontrola wave-a'), videoOnly('trading', 'Trading', 'Razmjene'), videoOnly('side_lane_pressure', 'Side lane pressure', 'Pritisak na bočnoj lajni')],
  MIDDLE: [csPerMin, damagePerGold, roaming('mid'), jungleSynergy, videoOnly('lane_priority', 'Lane priority', 'Prioritet lajne'), videoOnly('wave_management', 'Wave management', 'Kontrola wave-a')],
  BOTTOM: [csPerMin, damageShare, damagePerGold, firstItem, videoOnly('positioning', 'Positioning', 'Pozicioniranje'), videoOnly('target_selection', 'Target selection', 'Izbor mete'), videoOnly('damage_uptime', 'Damage uptime', 'Vrijeme nanošenja štete')],
  UTILITY: [vision, objectivePrep, roaming('bot'), lanePressure, videoOnly('engage', 'Engage decisions', 'Odluke o ulasku u borbu'), videoOnly('peel', 'Peel', 'Zaštita saigrača')],
};

// ------------------------------------------------------------------ only for the player profile

/** Our own limit: a component costs 300 to 1300 gold. */
export const SMALL_RECALL_GOLD = 500;
const styleOnly: Analyzer[] = [
  {
    id: 'early_takedowns', label: text('Kills and assists before 14:00', 'Ubistva i asistencije prije 14:00'), unit: 'count', better: null, quality: 'measured', improvement: null,
    run: withTimeline((c, t) => { const n = takedownsOf(c, t).filter((e) => e.tMs < LANING_END).length; return { value: n, explanation: text(`${n} before 14:00.`, `${n} prije 14:00.`) }; }),
  },
  {
    id: 'deaths_forward', label: text('Share of deaths on the enemy half', 'Udio smrti na protivničkoj polovini'), unit: 'percent', better: null, quality: 'estimated', improvement: null,
    run: withTimeline((c, t) => {
      const d = deathsOf(c, t).filter((e) => e.pos);
      return d.length ? { value: share(d.filter((e) => isEnemyHalf(e.pos!, c.team)).length, d.length), explanation: text(`Of ${d.length} deaths with a position.`, `Od ${d.length} smrti s pozicijom.`) } : missing('No death with a position.', 'Nema smrti s pozicijom.');
    }),
  },
  {
    id: 'solo_kills', label: text('Share of your kills without help', 'Udio tvojih ubistava bez pomoći'), unit: 'percent', better: null, quality: 'measured', improvement: null,
    run: withTimeline((c, t) => {
      const k = t.events.filter((e) => isKill(e) && e.actor === c.me.id);
      return k.length ? { value: share(k.filter((e) => !e.assists.length).length, k.length), explanation: text(`Of ${k.length} kills.`, `Od ${k.length} ubistava.`) } : missing('No kills.', 'Nema ubistava.');
    }),
  },
  {
    id: 'small_recalls', label: text('Shop visits with little gold before 20:00', 'Kupovine sa malo zlata prije 20:00'), unit: 'count', better: 'lower', quality: 'estimated', improvement: null,
    run: withTimeline((c, t) => {
      const visits = shopVisits(t, c.me.id)?.filter((v) => !v.afterDeath && v.tMs < 20 * 60_000);
      if (!visits?.length) return missing('No shop visit apart from those after a death.', 'Nema kupovine osim onih poslije smrti.');
      const seen = visits.flatMap((v) => { const gold = t.frames.filter((x) => x.tMs <= v.tMs).pop()?.players.find((p) => p.id === c.me.id)?.currentGold ?? null; return gold === null ? [] : [{ v, gold }]; });
      if (!seen.length) return NO_STATS;
      const small = seen.filter((x) => x.gold < SMALL_RECALL_GOLD);
      return {
        value: small.length, explanation: text(`${small.length} of ${seen.length} shop visits came with under ${SMALL_RECALL_GOLD} gold at the sample before.`, `${small.length} od ${seen.length} kupovina bilo je sa manje od ${SMALL_RECALL_GOLD} zlata na uzorku prije.`),
        evidence: small.map(({ v, gold }) => at(v.tMs, `Shop visit with about ${gold} gold`, `Kupovina sa oko ${gold} zlata`)),
      };
    }),
  },
  ...([['mid_gold_change', 15, 25], ['late_gold_change', 25, 35]] as const).map(([id, from, to]): Analyzer => ({
    id, label: text(`Gold against your opponent from ${from}:00 to ${to}:00`, `Zlato prema protivniku od ${from}:00 do ${to}:00`), unit: 'signed_gold', better: 'higher', quality: 'sampled', improvement: null,
    run: (c) => {
      const [a, b] = [diffAt(c, from, 'gold', '', ''), diffAt(c, to, 'gold', '', '')];
      if (a.value === null || b.value === null) return a.value === null ? a : b;
      return { value: b.value - a.value, explanation: text(`From ${signed(a.value)} to ${signed(b.value)}.`, `Od ${signed(a.value)} do ${signed(b.value)}.`) };
    },
  })),
];

/** All analyzers of a role: its own ones first. Without a trusted role only the general ones run. */
export function analyzersFor(role: Role | null): Analyzer[] {
  const own = role ? ROLE_ANALYZERS[role] : [];
  return [...own, ...GENERAL.filter((g) => !own.some((o) => o.id === g.id))];
}
export const styleAnalyzers = (): Analyzer[] => [...styleOnly, csPerMin];

/** Label, unit and direction of a stored value, for trends and goals. */
export const ANALYZERS: ReadonlyMap<string, Analyzer> = new Map([...Object.values(ROLE_ANALYZERS).flat(), ...GENERAL, ...styleOnly].map((a) => [a.id, a]));

export const average = (xs: number[]): number | null => (xs.length ? mean(xs) : null);
