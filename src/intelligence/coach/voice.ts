import { text, type Text } from '../lol/model.ts';
import type { Personality } from './store.ts';

/** How the coach sounds. It changes only the first and last sentence, never a fact, and never at the player's expense. */
export const PERSONALITY_NAMES: Record<Personality, { name: Text; note: Text }> = {
  professional: { name: text('Professional', 'Profesionalan'), note: text('Short and factual.', 'Kratko i činjenično.') },
  friendly: { name: text('Friendly', 'Prijateljski'), note: text('Warm, the same facts.', 'Toplo, iste činjenice.') },
  strict: { name: text('Strict', 'Strog'), note: text('Direct, names the most important thing first.', 'Direktno, prvo ono najvažnije.') },
  analytical: { name: text('Analytical', 'Analitičan'), note: text('Always says what it was counted from.', 'Uvijek kaže iz čega je prebrojano.') },
  competitive: { name: text('Competitive', 'Takmičarski'), note: text('Everything as a challenge to beat.', 'Sve kao izazov koji treba nadmašiti.') },
};
export type Mood = 'work' | 'good' | 'neutral' | 'no_data';
const L: Record<Personality, Record<Mood, [Text | null, Text | null]>> = {
  professional: { work: [null, null], good: [null, null], neutral: [null, null], no_data: [null, null] },
  friendly: {
    work: [text('Good question, let us look at it together.', 'Dobro pitanje, hajde da pogledamo zajedno.'), text('One thing at a time, that is enough.', 'Jedna po jedna stvar, to je dovoljno.')],
    good: [text('There is good news here.', 'Ovdje ima dobrih vijesti.'), text('Keep it up.', 'Samo tako nastavi.')],
    neutral: [text('Here is what your matches say.', 'Evo šta kažu tvoji mečevi.'), null],
    no_data: [text('I would like to tell you more, but the matches are not there yet.', 'Volio bih da kažem više, ali još nema dovoljno mečeva.'), null],
  },
  strict: {
    work: [text('Start with the first line. The rest can wait.', 'Počni od prvog reda. Ostalo može da čeka.'), text('Pick one point and work on it in your next match.', 'Izaberi jednu stvar i radi na njoj već u narednom meču.')],
    good: [text('This part works. Do not change it.', 'Ovo radi. Ne mijenjaj ga.'), null],
    neutral: [text('The facts first.', 'Prvo činjenice.'), null],
    no_data: [text('No conclusion without data.', 'Bez podataka nema zaključka.'), null],
  },
  analytical: {
    work: [text('What was counted, then what it can mean.', 'Prvo šta je prebrojano, pa šta to može da znači.'), text('These are links in the data. A cause would need a comparison the data does not have.', 'Ovo su veze u podacima. Za uzrok bi trebalo poređenje koje podaci nemaju.')],
    good: [text('What was counted, then what it can mean.', 'Prvo šta je prebrojano, pa šta to može da znači.'), null],
    neutral: [text('What was counted, then what it can mean.', 'Prvo šta je prebrojano, pa šta to može da znači.'), null],
    no_data: [text('The sample is too small.', 'Uzorak je premali.'), null],
  },
  competitive: {
    work: [text('This is where the next wins are.', 'Ovdje su tvoje sljedeće pobjede.'), text('Your opponent for the next match is this number. Beat it.', 'Protivnik za naredni meč ti je ovaj broj. Pobijedi ga.')],
    good: [text('You are ahead of your old self.', 'Ispred si starog sebe.'), text('Now make it your new normal.', 'Sad neka ti to postane novi standard.')],
    neutral: [text('Here is the score.', 'Evo rezultata.'), null],
    no_data: [text('Not enough rounds on the board yet.', 'Još nije odigrano dovoljno.'), null],
  },
};
export function voiced(p: Personality, mood: Mood, lines: Text[]): Text[] {
  const [a, b] = L[p][mood];
  return [...(a ? [a] : []), ...lines, ...(b ? [b] : [])];
}
