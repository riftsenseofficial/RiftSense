import { text, type Text } from '../lol/model.ts';
import type { Clip } from './clips.ts';
import { at, coverage, type BoardState, type VisionEvent, type VisionReport } from './schema.ts';

/** Above this the module saw it; at or below it the event is only likely and has to be worded that way. */
export const SURE = 0.6;
export const isSure = (e: { confidence: number }): boolean => e.confidence > SURE;

export const KIND_NAMES: Record<string, Text> = {
  kill: text('Kill', 'Ubistvo'), death: text('Death', 'Smrt'), assist: text('Assist', 'Asistencija'), level_up: text('Level up', 'Novi nivo'),
  health_drop: text('Big health loss', 'Veliki gubitak healtha'), purchase: text('Purchase', 'Kupovina'), recall: text('Recall', 'Recall'), fight: text('Fight', 'Borba'),
  objective: text('Objective', 'Objektiv'), round: text('New round', 'Nova runda'), health_loss: text('Lost health', 'Izgubljen health'), health_gain: text('Gained health', 'Dobijen health'),
  gold_change: text('Gold', 'Zlato'), combat: text('Fight', 'Borba'), augments_offered: text('Augments offered', 'Ponuđeni augmenti'), board_change: text('Board changed', 'Promjena table'),
  unit_upgrade: text('Unit upgraded', 'Jedinica unaprijeđena'), item_placed: text('Item placed', 'Item postavljen'), elimination: text('End of the game', 'Kraj partije'),
};
export const kindName = (k: string): Text => KIND_NAMES[k] ?? text(k.replace(/_/g, ' '), k.replace(/_/g, ' '));

const hex = (h: unknown): string => (Array.isArray(h) && h.length === 2 ? `${h[0]}/${h[1]}` : '?');
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const o = (v: unknown): Record<string, unknown> => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** One sentence about an event. `item` turns an item id into the name the app shows. */
export function describe(e: VisionEvent, item: (id: string) => string = (x) => x): Text {
  const b = e.before, a = e.after, t = say();
  return isSure(e) ? t : text(`Probably: ${t.en}`, `Vjerovatno: ${t.sr}`);
  function say(): Text {
    const change = (en: string, sr: string) => text(`${en} ${b} → ${a}`, `${sr} ${b} → ${a}`);
    const items = (v: unknown) => list(v).map((x) => (typeof x === 'string' ? item(x) : '?')).join(', ') || '–';
    switch (e.kind) {
      case 'level_up': return change('level', 'nivo');
      case 'round': return change('round', 'runda');
      case 'gold_change': return change('gold', 'zlato');
      case 'health_loss': case 'health_gain': return change('health', 'health');
      case 'health_drop': return text(`health ${pct(b)} → ${pct(a)}`, `health ${pct(b)} → ${pct(a)}`);
      case 'kill': case 'death': case 'assist': return text(`${kindName(e.kind).en.toLowerCase()}, KDA ${list(a).join('/')}`, `${kindName(e.kind).sr.toLowerCase()}, KDA ${list(a).join('/')}`);
      case 'purchase': return text(`bought ${items(o(a).new)}`, `kupljeno: ${items(o(a).new)}`);
      case 'augments_offered': return text(`offered: ${list(o(a).offered).join(', ')}. Which one was taken is not known.`, `ponuđeno: ${list(o(a).offered).join(', ')}. Koji je uzet, ne zna se.`);
      case 'board_change': {
        const came = list(o(a).came).map(hex).join(', '), left = list(o(b).left).map(hex).join(', ');
        return text([came && `new unit on ${came}`, left && `empty now: ${left}`].filter(Boolean).join('; '), [came && `nova jedinica na ${came}`, left && `sad prazno: ${left}`].filter(Boolean).join('; '));
      }
      case 'unit_upgrade': return text(`unit on ${hex(o(a).hex)}: ${o(b).stars}★ → ${o(a).stars}★`, `jedinica na ${hex(o(a).hex)}: ${o(b).stars}★ → ${o(a).stars}★`);
      case 'item_placed': return text(`unit on ${hex(o(a).hex)} has ${items(o(a).items)}`, `jedinica na ${hex(o(a).hex)} ima ${items(o(a).items)}`);
      case 'elimination': return typeof o(a).placement === 'number' ? text(`placed ${o(a).placement}`, `${o(a).placement}. mjesto`) : text('the game ended, the place was not readable', 'partija je završena, mjesto se ne vidi');
      case 'combat': return text('the fight of this round', 'borba ove runde');
      case 'recall': return text('back in the base', 'povratak u bazu');
      case 'fight': return text('several kills, deaths or big health losses close together', 'više ubistava, smrti ili velikih gubitaka healtha zaredom');
      default: return text(kindName(e.kind).en.toLowerCase(), kindName(e.kind).sr.toLowerCase());
    }
  }
}
const pct = (v: unknown): string => (typeof v === 'number' ? `${Math.round(v * 100)}%` : '?');

export interface Fact { label: Text; value: string; t: number; confidence: number }
const SHOWN: Record<'lol' | 'tft', [string, Text][]> = {
  lol: [['clock', text('Game time', 'Vrijeme meča')], ['kda', text('KDA', 'KDA')], ['level', text('Level', 'Nivo')], ['cs', text('CS', 'CS')], ['gold', text('Gold', 'Zlato')], ['health', text('Health', 'Health')], ['mana', text('Mana', 'Mana')]],
  tft: [['stage', text('Round', 'Runda')], ['level', text('Level', 'Nivo')], ['xp', text('XP', 'XP')], ['gold', text('Gold', 'Zlato')], ['health', text('Health', 'Health')]],
};
/** What the screen said at a moment. A field that could not be read is left out, never guessed. */
export function factsAt(r: VisionReport, t: number): Fact[] {
  return SHOWN[r.game].flatMap(([field, label]) => {
    const x = at(r, field, t, field === 'stage' || field === 'level' ? 30 : 6);
    if (!x) return [];
    let v: unknown = x.value;
    if (field === 'clock' && typeof v === 'number') { const s = Math.round(v + (t - x.t)); v = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
    return [{ label, value: Array.isArray(v) ? v.join(field === 'kda' ? '/' : ' / ') : String(v), t: x.t, confidence: x.confidence }];
  });
}

/** Things to check while watching. Questions, because the picture alone does not say what the right play was. */
const ASK: Record<string, Text[]> = {
  death: [text('Pause 10 seconds before. Which enemies did you see, and where could the others be?', 'Pauziraj 10 sekundi prije. Koje protivnike si vidio, a gdje su mogli biti ostali?'), text('What was the last moment when you could still walk away?', 'Koji je zadnji trenutak kad si još mogao otići?')],
  kill: [text('What did you take after the kill: a wave, a tower, an objective?', 'Šta si uzeo poslije ubistva: wave, toranj, objektiv?')],
  fight: [text('Who started it, and were your important abilities ready?', 'Ko je počeo borbu i da li su ti važne sposobnosti bile spremne?'), text('Where did you stand when it started?', 'Gdje si stajao kad je počela?')],
  health_drop: [text('Which ability hit you, and could you have stood elsewhere?', 'Koja sposobnost te pogodila i da li si mogao stajati drugdje?')],
  combat: [text('Which of your units died first, and did your main damage unit reach its target?', 'Koja tvoja jedinica je umrla prva i da li je glavna damage jedinica stigla do mete?'), text('Would another hex have changed that? Try it on the board below.', 'Da li bi drugi hex to promijenio? Probaj na tabli ispod.')],
  health_loss: [text('Was the board as strong as your gold allowed at that moment?', 'Da li je tabla bila jaka koliko ti je zlato tada dozvoljavalo?')],
  augments_offered: [text('Which offered augment fits the board you already had?', 'Koji ponuđeni augment odgovara tabli koju si već imao?')],
  elimination: [text('In which round did the game turn, and what did you have then?', 'U kojoj rundi se partija okrenula i šta si tada imao?')],
};
export const questions = (c: Clip): Text[] => ASK[c.kind] ?? [];

export function nearestBoard(r: VisionReport, t: number, phase: BoardState['phase'] | null = null): BoardState | null {
  // Effects can hide the other side for a moment, so a picture inside a fight only looks like planning.
  const fight = (s: number) => r.events.some((e) => e.kind === 'combat' && s >= e.t - 1 && s <= (e.t_end ?? e.t) + 4);
  const all = r.boards.filter((b) => b.units.length > 0 && (!phase || b.phase === phase) && !(phase === 'planning' && fight(b.timestamp_seconds)));
  return all.reduce<BoardState | null>((best, b) => (!best || Math.abs(b.timestamp_seconds - t) < Math.abs(best.timestamp_seconds - t) ? b : best), null);
}

const FIELD_NAMES: Record<string, Text> = Object.fromEntries([...SHOWN.lol, ...SHOWN.tft, ['streak', text('Streak', 'Niz')], ['team_kills_own', text('Kills of your team', 'Ubistva tvog tima')], ['team_kills_enemy', text('Kills of the enemy team', 'Ubistva protivnika')], ['dead', text('Death screen', 'Ekran smrti')]] as [string, Text][]);
export function warningText(w: string): Text {
  if (w.startsWith('rarely_read:')) {
    const f = FIELD_NAMES[w.slice(12)] ?? text(w.slice(12), w.slice(12));
    return text(`${f.en} was readable in less than a third of the pictures, so changes of it can be missing.`, `${f.sr}: čitljivo u manje od trećine slika, pa neke promjene mogu nedostajati.`);
  }
  return ({
    calibration_partial: text('Only a part of the interface was found. Check the regions below.', 'Nađen je samo dio interfejsa. Provjeri regije ispod.'),
    several_games: text('There is more than one game in this recording. Each has its own analysis.', 'U snimku je više partija. Svaka ima svoju analizu.'),
    edited_recording: text('The values jump faster than a game can, so this looks like an edited video. Everything is marked as probable, and it is not connected with an official match.', 'Vrijednosti skaču brže nego što partija može, pa ovo izgleda kao montiran video. Sve je označeno kao vjerovatno i ne povezuje se sa zvaničnim mečom.'),
  } as Record<string, Text>)[w] ?? text(w, w);
}

/** LoL detectors were only checked on drawn pictures so far, and the app has to say it. */
export const untested = (r: VisionReport): boolean => coverage(r, r.game === 'lol' ? 'clock' : 'stage') !== 'real';
