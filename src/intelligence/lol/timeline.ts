import { areaName, areaOf, distance } from './map.ts';
import { clock, knowledgeOf, teamOf, text, type Frame, type Knowledge, type LolEvent, type LolRecord, type LolTimeline, type Text } from './model.ts';

/** Our own cut of a game; Riot does not define these borders. */
export const PHASES = { earlyEndMs: 14 * 60_000, midEndMs: 25 * 60_000 };
export type Phase = 'early' | 'mid' | 'late';
export const phaseOf = (tMs: number): Phase => (tMs < PHASES.earlyEndMs ? 'early' : tMs < PHASES.midEndMs ? 'mid' : 'late');

/** The sample at a moment, or null when none lies within 30 seconds. Never interpolated. */
export function frameAt(t: LolTimeline, tMs: number): Frame | null {
  let best: Frame | null = null;
  for (const f of t.frames) if (!best || Math.abs(f.tMs - tMs) < Math.abs(best.tMs - tMs)) best = f;
  return best && Math.abs(best.tMs - tMs) <= 30_000 ? best : null;
}

export const EPIC = ['DRAGON', 'BARON_NASHOR', 'RIFTHERALD', 'HORDE', 'ATAKHAN'];
export const isEpic = (e: LolEvent): boolean => e.kind === 'monster' && EPIC.includes(e.type ?? '');
export const isKill = (e: LolEvent): boolean => e.kind === 'kill' && e.victim !== null;
export const tookPart = (e: LolEvent, id: number): boolean => e.actor === id || e.assists.includes(id);

const MONSTER: Record<string, Text> = {
  DRAGON: text('Dragon', 'Zmaj'), BARON_NASHOR: text('Baron', 'Baron'), RIFTHERALD: text('Rift Herald', 'Rift Herald'),
  HORDE: text('Voidgrub', 'Voidgrub'), ATAKHAN: text('Atakhan', 'Atakhan'),
};
export const monsterName = (e: LolEvent): Text => MONSTER[e.type ?? ''] ?? text(e.type ?? 'Monster', e.type ?? 'Čudovište');

/** Team gold minus enemy team gold per sample; samples with a missing player are left out. */
export function goldDiff(t: LolTimeline, team: number): { tMs: number; diff: number }[] {
  return t.frames.flatMap((f) => {
    if (f.players.some((p) => p.gold === null)) return [];
    return [{ tMs: f.tMs, diff: f.players.reduce((s, p) => s + p.gold! * (teamOf(p.id) === team ? 1 : -1), 0) }];
  });
}

export interface Fight {
  startMs: number;
  endMs: number;
  kills: LolEvent[];
  /** Players named in the kill events. Others may have been there without a kill, death or assist. */
  involved: number[];
  pos: [number, number] | null;
  /** Champion kills of each team. */
  score: { own: number; enemy: number };
}

/**
 * Kills close in time (15 s) and place (4000 units) form one fight. "Major" = at least 3 kills and
 * 6 named players. A fight without kills leaves no trace in the data and cannot be found.
 */
export function fights(t: LolTimeline, team: number): Fight[] {
  const groups: LolEvent[][] = [];
  for (const k of t.events.filter(isKill)) {
    const g = groups.find((x) => {
      const last = x[x.length - 1]!;
      return k.tMs - last.tMs <= 15_000 && (!k.pos || !last.pos || distance(k.pos, last.pos) <= 4000);
    });
    if (g) g.push(k);
    else groups.unshift([k]);
  }
  return groups.reverse().map((kills) => ({
    startMs: kills[0]!.tMs,
    endMs: kills[kills.length - 1]!.tMs,
    kills,
    involved: [...new Set(kills.flatMap((k) => [k.actor, k.victim, ...k.assists]).filter((x): x is number => x !== null))],
    pos: kills.find((k) => k.pos)?.pos ?? null,
    score: { own: kills.filter((k) => teamOf(k.victim!) !== team).length, enemy: kills.filter((k) => teamOf(k.victim!) === team).length },
  }));
}
export const isMajor = (f: Fight): boolean => f.kills.length >= 3 && f.involved.length >= 6;

/** Biggest changes of the team gold difference over three minutes, at most `max`, not overlapping. */
export function swings(t: LolTimeline, team: number, max = 3): { fromMs: number; toMs: number; change: number }[] {
  const d = goldDiff(t, team);
  const all = d.flatMap((a) => {
    const b = d.find((x) => x.tMs - a.tMs >= 170_000 && x.tMs - a.tMs <= 200_000);
    return b ? [{ fromMs: a.tMs, toMs: b.tMs, change: b.diff - a.diff }] : [];
  });
  const out: typeof all = [];
  for (const s of all.sort((a, b) => Math.abs(b.change) - Math.abs(a.change))) {
    if (out.length === max || Math.abs(s.change) < 1500) break;
    if (out.every((o) => s.fromMs >= o.toMs || s.toMs <= o.fromMs)) out.push(s);
  }
  return out.sort((a, b) => a.fromMs - b.fromMs);
}

export interface ShopVisit {
  tMs: number;
  items: number[];
  /** Bought within the 70 seconds after a death: the player did not have to recall for it. */
  afterDeath: boolean;
}

/** Purchases less than 45 s apart are one visit. Undone purchases are removed. The start of the game does not count. */
export function shopVisits(t: LolTimeline, me: number): ShopVisit[] | null {
  if (!t.events.some((e) => e.kind === 'buy')) return null;
  const bought: LolEvent[] = [];
  for (const e of t.events) {
    if (e.actor !== me) continue;
    if (e.kind === 'buy') bought.push(e);
    if (e.kind === 'undo' && e.value) {
      const at = bought.map((b) => b.value).lastIndexOf(e.value);
      if (at >= 0) bought.splice(at, 1);
    }
  }
  const deaths = t.events.filter((e) => e.kind === 'kill' && e.victim === me).map((e) => e.tMs);
  const out: ShopVisit[] = [];
  for (const b of bought) {
    if (b.tMs < 90_000 || b.value === null) continue;
    const last = out[out.length - 1];
    if (last && b.tMs - last.tMs < 45_000) last.items.push(b.value);
    else out.push({ tMs: b.tMs, items: [b.value], afterDeath: deaths.some((d) => b.tMs >= d && b.tMs - d <= 70_000) });
  }
  return out;
}

// ------------------------------------------------------------------ the story shown to the user

export type StoryKind = 'kill' | 'death' | 'objective' | 'building' | 'fight' | 'swing' | 'shop' | 'level';
export interface StoryItem {
  id: string;
  kind: StoryKind;
  tMs: number;
  phase: Phase;
  title: Text;
  /** Good or bad for the player's team; null = neither. */
  good: boolean | null;
  mine: boolean;
  knowledge: Knowledge;
  /** Each line is one thing the data says. */
  evidence: Text[];
  /** Item ids of a shop visit, for icons. */
  items: number[];
  /** Participants in the event, for champion icons. */
  players: { own: number[]; enemy: number[] };
  pos: [number, number] | null;
}

export function story(r: LolRecord): StoryItem[] {
  const t = r.timeline;
  if (!t) return [];
  const me = r.me;
  const team = teamOf(me);
  const diff = goldDiff(t, team);
  const split = (ids: (number | null)[]) => {
    const known = [...new Set(ids.filter((x): x is number => x !== null))];
    return { own: known.filter((x) => teamOf(x) === team), enemy: known.filter((x) => teamOf(x) !== team) };
  };
  const goldLine = (tMs: number): Text[] => {
    const near = diff.filter((d) => d.tMs <= tMs).pop();
    return near ? [text(`Team gold difference at the sample before it (${clock(near.tMs)}): ${signed(near.diff)}.`, `Razlika u zlatu timova na uzorku prije toga (${clock(near.tMs)}): ${signed(near.diff)}.`)] : [];
  };
  const place = (pos: [number, number] | null): Text[] => {
    if (!pos) return [text('The source gives no position.', 'Izvor ne daje poziciju.')];
    const a = areaName(areaOf(pos));
    return [text(`Position from the event: around ${a.en}.`, `Pozicija iz događaja: ${a.sr} (otprilike).`)];
  };
  const out: StoryItem[] = [];
  const add = (x: Omit<StoryItem, 'id' | 'phase' | 'items' | 'players' | 'pos'> & Partial<Pick<StoryItem, 'items' | 'players' | 'pos'>>) =>
    out.push({ items: [], players: { own: [], enemy: [] }, pos: null, ...x, id: `${x.kind}-${x.tMs}-${out.length}`, phase: phaseOf(x.tMs) });

  const major = fights(t, team).filter(isMajor);
  for (const f of major) {
    const mine = f.involved.includes(me);
    add({
      kind: 'fight', tMs: f.startMs, mine, good: f.score.own === f.score.enemy ? null : f.score.own > f.score.enemy, knowledge: mine ? 'involved' : 'announced', pos: f.pos, players: split(f.involved),
      title: text(`Team fight ${f.score.own} : ${f.score.enemy}`, `Teamfight ${f.score.own} : ${f.score.enemy}`),
      evidence: [
        text(`${f.kills.length} kills between ${clock(f.startMs)} and ${clock(f.endMs)}, ${f.involved.length} players named in them.`, `${f.kills.length} ubistava između ${clock(f.startMs)} i ${clock(f.endMs)}, u njima je imenovano ${f.involved.length} igrača.`),
        mine ? text('You have a kill, an assist or a death in it.', 'Imaš ubistvo, asistenciju ili smrt u njemu.') : text('You are not named in these kills. You may still have been there.', 'Nisi imenovan u ovim ubistvima. Možda si ipak bio tu.'),
        ...place(f.pos), ...goldLine(f.startMs),
      ],
    });
  }
  t.events.forEach((e) => {
    const knowledge = knowledgeOf(e, me, team);
    const mine = knowledge === 'involved';
    if (isKill(e) && mine) {
      const died = e.victim === me;
      const helpers = e.assists.length;
      add({
        kind: died ? 'death' : 'kill', tMs: e.tMs, mine, knowledge, good: !died, pos: e.pos, players: split([e.actor, e.victim, ...e.assists]),
        title: died ? text('You died', 'Tvoja smrt') : e.actor === me ? (helpers ? text('Your kill', 'Tvoje ubistvo') : text('Your solo kill', 'Tvoje solo ubistvo')) : text('Your assist', 'Tvoja asistencija'),
        evidence: [
          died
            ? e.actor === null
              ? text('No enemy champion got the kill.', 'Nijedan protivnički šampion nije dobio ubistvo.')
              : text(`${1 + helpers} enemies took part.`, `Učestvovalo je protivnika: ${1 + helpers}.`)
            : text(`${1 + helpers} of your team took part.`, `Učestvovalo je iz tvog tima: ${1 + helpers}.`),
          ...place(e.pos), ...goldLine(e.tMs),
        ],
      });
    } else if (isEpic(e)) {
      const name = monsterName(e);
      const own = e.team === null ? null : e.team === team;
      add({
        kind: 'objective', tMs: e.tMs, mine, knowledge, good: own, pos: e.pos, players: split([e.actor, ...e.assists]),
        title: own === null ? name : own ? text(`${name.en} for your team`, `${name.sr} za tvoj tim`) : text(`${name.en} for the enemy`, `${name.sr} za protivnika`),
        evidence: [
          mine ? text('You are named in the event.', 'Imenovan si u događaju.') : own ? text('You are not named in the event.', 'Nisi imenovan u događaju.') : text('Taken by the enemy team.', 'Uzeo ga je protivnički tim.'),
          ...deadBefore(t, e.tMs, team).map((n) => text(`${n} of your team had died in the 30 seconds before.`, `U 30 sekundi prije toga umrlo je iz tvog tima: ${n}.`)),
          ...goldLine(e.tMs),
        ],
      });
    } else if (e.kind === 'building') {
      const own = e.team === team;
      const inhib = e.type === 'INHIBITOR_BUILDING';
      const what = inhib ? text('Inhibitor', 'Inhibitor') : text('Turret', 'Kula');
      add({
        kind: 'building', tMs: e.tMs, mine, knowledge, good: own, pos: e.pos, players: split([e.actor, ...e.assists]),
        title: own ? text(`${what.en} destroyed`, `${what.sr}: srušen objekat protivnika`) : text(`${what.en} lost`, `${what.sr}: izgubljen objekat`),
        evidence: [mine ? text('You are named in the event.', 'Imenovan si u događaju.') : text('You are not named in the event.', 'Nisi imenovan u događaju.'), ...goldLine(e.tMs)],
      });
    } else if (e.kind === 'level' && e.actor === me && (e.value === 6 || e.value === 11 || e.value === 16)) {
      add({ kind: 'level', tMs: e.tMs, mine, knowledge, good: null, title: text(`Level ${e.value}`, `Nivo ${e.value}`), evidence: [text('Your ultimate got a rank available.', 'Dostupan je novi nivo ultimate-a.')] });
    }
  });
  for (const v of shopVisits(t, me) ?? []) {
    add({
      kind: 'shop', tMs: v.tMs, mine: true, knowledge: 'involved', good: null, items: v.items, title: text('Shop visit', 'Kupovina'),
      evidence: [v.afterDeath ? text('Shortly after a death, so this was no recall.', 'Ubrzo poslije smrti, dakle nije bio recall.') : text('No death shortly before, so you most likely recalled.', 'Nije bilo smrti neposredno prije, pa je ovo vjerovatno bio recall.')],
    });
  }
  for (const s of swings(t, team)) {
    add({
      kind: 'swing', tMs: s.toMs, mine: false, good: s.change > 0, knowledge: 'not_known',
      title: text(`Gold swing ${signed(s.change)}`, `Promjena zlata ${signed(s.change)}`),
      evidence: [text(`The team gold difference changed by ${signed(s.change)} from ${clock(s.fromMs)} to ${clock(s.toMs)}.`, `Razlika u zlatu timova promijenila se za ${signed(s.change)} od ${clock(s.fromMs)} do ${clock(s.toMs)}.`), text('Measured from samples one minute apart.', 'Mjereno iz uzoraka na minut.')],
    });
  }
  return out.sort((a, b) => a.tMs - b.tMs);
}

const deadBefore = (t: LolTimeline, tMs: number, team: number): number[] => {
  const n = new Set(t.events.filter((e) => isKill(e) && teamOf(e.victim!) === team && e.tMs <= tMs && tMs - e.tMs <= 30_000).map((e) => e.victim)).size;
  return n ? [n] : [];
};

export const signed = (n: number): string => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(Math.round(n)).toLocaleString('en-US').replace(/,/g, ' ');
