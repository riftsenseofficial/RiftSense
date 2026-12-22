import { plainWords } from '../coach/ask.ts';

/**
 * What a spoken sentence asks for. Fixed rules, on this computer: a language model never chooses an action.
 * The only actions are the screens below. There is no action that reaches the game, the League client,
 * the account, a purchase or a deletion.
 */
export const DESTINATIONS = [
  'previous_match', 'jungle_analysis', 'last_death', 'compare_saved', 'tft_positioning', 'weekly_progress', 'training', 'exercises', 'memory', 'coach', 'video_review',
  'saved_builds', 'build_lab', 'tft_economy', 'tft_comps', 'tft_shop', 'tft_lab', 'tft_review', 'champions', 'match_history', 'voice_settings', 'dashboard',
] as const;
export type Destination = (typeof DESTINATIONS)[number];
export type Command =
  | { kind: 'open'; to: Destination }
  | { kind: 'stop' } | { kind: 'repeat' }
  /** control = play or press something for the player; live = help during a running match. */
  | { kind: 'refuse'; why: 'control' | 'live' }
  | { kind: 'ask' };

const STOP = /^(please )?(stop|stop (talking|it)|be quiet|quiet|cancel|enough|never ?mind|shut up|stani|prekini|dosta|tisina|cuti|otkazi|zaustavi( se)?|nema veze)( please| molim te)?$/;
const REPEAT = /^(repeat|repeat (that|it)|say (that|it) again|again|ponovi|ponovi (to|mi)|reci (to )?(opet|ponovo))( please| molim te)?$/;
const LEAD = /^(hey |ok |okay |hej |ajde |hajde |please |molim te |can you |could you |will you |would you |mozes li |da li mozes |hocu da |zelim da |i want you to |riftsense |coach |treneru? )+/;
// Orders to act in the game or in its client. A question ("which item should I buy first on Vi?") does not start like this.
const CONTROL = /^(click|press|cast|attack|recall|walk|move (my|to|the mouse)|buy|sell|pick|ban|lock( in)?|accept|decline|surrender|reroll|roll|level up|type|flash|ult|smite|play (the game )?for me|aim|klikni\w*|pritisni\w*|baci\w*|napadni\w*|kupi\w*|prodaj\w*|izaberi mi|pikuj\w*|banuj\w*|zakljucaj\w*|prihvati\w*|odbij\w*|predaj\w*|kucaj\w*|roluj\w*|rolaj\w*|igraj umjesto mene|igraj za mene|smajtuj\w*|flesuj\w*)\b/;
const LIVE = [
  /\b(right now|at the moment|this second|in my current (game|match)|in this (game|match) right now|upravo sad\w*|bas sad\w*|ovog trenutka|u trenutnom mecu|u mecu koji igram)\b/,
  /\b(what|where|who|which|should|sta|gdje|gde|koga|koji|da li|trebam li)\b.*\b(do|buy|go|gank|fight|roll|level|attack|take|kupim|kupiti|idem|gankujem|napadnem|radim|rolujem|levelujem|uzmem)\b.*\b(now|sad|sada|odmah)$/,
  /\bwhere is (the |their |my )?(enemy|opponent|jungler)\b|\bgdj?e (je|su) (protivnic\w*|neprijatelj\w*|njihov\w*|dzangler\w*|jungler\w*)\b/,
  /\b(is|are|does|do) (the |their )?(enemy|opponent)\w*\b.*\b(flash|ult|ultimate|summoners?)\b.*\b(up|down|ready|have)\b|\b(ima li|da li ima)\b.*\b(flash|fles|ult\w*)\b/,
];

const SEE = /\b(show|open|go to|take me to|bring up|display|see|compare|start|pokazi\w*|prikazi\w*|otvori\w*|idi na|vodi me|odvedi me|uporedi\w*|pogleda\w*|pokreni\w*|vidim)\b/;
const LAST = '(previous|last|latest|most recent|prosl\\w*|posljednj\\w*|poslednj\\w*|zadnj\\w*|prethodn\\w*)';
// The first rule that fits wins, so the narrow ones stand first.
const PLACES: [Destination, RegExp][] = [
  ['voice_settings', /\b(voice|microphone|glas\w*|mikrofon\w*)\b.*\b(settings?|options?|podesavanj\w*|postavk\w*)\b|\b(podesavanj\w*|postavk\w*)\b.*\b(glas\w*|mikrofon\w*)\b/],
  ['tft_positioning', /\b(position\w*|pozicion\w*|pozicij\w*)\b/],
  ['compare_saved', /\b(compare|uporedi\w*|poredi\w*)\b.*\b(build\w*|bild\w*|simulation\w*|simulacij\w*)\b/],
  ['saved_builds', /\b(saved|my|sacuvan\w*|snimljen\w*|moj\w*)\b.*\b(build\w*|bild\w*|simulation\w*|simulacij\w*)\b/],
  ['last_death', new RegExp(`\\b${LAST} (death|time i died|smrt\\w*|pogibij\\w*)\\b|\\b(where|when|gdj?e|kad\\w*) (i died last|sam (${LAST} )?(umro|umrla|poginuo|poginula))\\b`)],
  ['jungle_analysis', /\b(jungle|jungl\w*|dzungl\w*|jangl\w*)\b.*\b(analysis|review|report|game|match|analiz\w*|pregled\w*|izvjestaj\w*|mec\w*)\b|\b(analysis|review|analiz\w*|pregled\w*)\b.*\b(jungle|jungl\w*|dzungl\w*|jangl\w*)\b/],
  ['weekly_progress', /\b(weekly|this week|week s|week|sedmic\w*|nedjeljn\w*|nedeljn\w*|nedelj\w*)\b.*\b(progress|review|report|napred\w*|pregled\w*|izvjestaj\w*)\b|\b(progress|napred\w*)\b.*\b(week|sedmic\w*|nedj?elj\w*)\b|\b(my|moj) (progress|napredak)\b/],
  ['video_review', /\b(video|recordings?|replays?|vod|snim(ak|ka|ke|ci|aka)\w*)\b/],
  ['exercises', /\b(exercises?|drills?|quiz|vjezb\w*|vezb\w*|zadat\w*)\b/],
  ['training', /\b(training plan|training goals?|goals?|plan treninga|plan za trening|cilj\w*|moj trening)\b/],
  ['memory', /\b(memory|what you (know|remember)|pamcenj\w*|sta (znas|pamtis))\b/],
  ['tft_review', /\b(tft|teamfight tactics)\b.*\b(review|match\w*|history|mec\w*|istorij\w*|pregled\w*)\b/],
  ['tft_economy', /\b(tft )?(economy|econ|ekonomij\w*)\b/],
  ['tft_shop', /\b(shop odds|shop|sanse u (shopu|radnji)|rolldown)\b/],
  ['tft_comps', /\b(comps?|compositions?|kompozicij\w*)\b/],
  ['tft_lab', /\b(training lab|trening laboratorij\w*|tft lab\w*)\b/],
  ['build_lab', /\b(build lab\w*|bild lab\w*|laboratorij\w*|simulator\w*)\b/],
  ['previous_match', new RegExp(`\\b${LAST} (match|game|mec|meca|partij\\w*|igr\\w*)\\b`)],
  ['match_history', /\b(match history|history|matches|istorij\w*|mecev\w*)\b/],
  ['champions', /\b(tier list|champions?|sampion\w*|tir list\w*)\b/],
  ['dashboard', /\b(home|dashboard|overview|main page|pocetn\w*|pregled)\b/],
  ['coach', /\b(personal coach|coach|licn\w* trener\w*|trener\w*)\b/],
];

export function commandOf(spoken: string): Command {
  const all = plainWords(spoken), q = all.replace(LEAD, '');
  if (STOP.test(q) || STOP.test(all)) return { kind: 'stop' };
  if (REPEAT.test(q)) return { kind: 'repeat' };
  if (CONTROL.test(q)) return { kind: 'refuse', why: 'control' };
  if (LIVE.some((r) => r.test(q))) return { kind: 'refuse', why: 'live' };
  const see = SEE.exec(q);
  // "Show me the moment I lost my lead" is a question about a match, and so is a sentence that asks for a reason.
  if (see && see.index <= 12 && !/\b(why|how|moment|trenut\w*|zasto|kako)\b/.test(q)) {
    const to = PLACES.find(([, r]) => r.test(q))?.[0];
    if (to) return { kind: 'open', to };
  }
  return { kind: 'ask' };
}
