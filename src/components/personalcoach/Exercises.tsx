import { useMemo, useState } from 'react';
import { drills, feedback, type Drill } from '../../intelligence/coach';
import { clock, text, type Text } from '../../intelligence/lol';
import { Empty, Panel, useText } from '../lolcoach/shared';
import { button, primary } from '../theory/parts';
import { matchName, Recording } from './bits';
import type { Section } from './PersonalCoach';

/** Stops a finished match before a decision. What happened afterwards is shown only once the player has chosen. */
export default function Exercises({ c, lang, onSpot }: Section) {
  const tx = useText(), f = c.facts!;
  // The list as it was when the page opened: an answered one stays on the screen until "Next".
  const [list, setList] = useState<Drill[]>(() => drills(f)), [i, setI] = useState(0), [chosen, setChosen] = useState<string | null>(null);
  const done = useMemo(() => c.record.drills.filter((d) => d.playerId === f.playerId), [c.record.drills, f.playerId]);
  const d = list[i];
  const choose = (id: string) => {
    if (chosen || !d) return;
    setChosen(id);
    void c.change((s) => s.addDrill(c.id, { playerId: f.playerId, game: d.game, drillId: d.id, kind: d.kind, matchId: d.matchId, option: id, leaned: feedback(d, id).leaned }));
  };
  const next = () => { setChosen(null); if (i + 1 < list.length) setI(i + 1); else { setList(drills(f)); setI(0); } };
  if (!d) return <Panel title={text('Exercises', 'Vježbe')}><Empty>{tx(done.length ? text('You have answered all exercises from your saved matches. New ones come with new matches, and old ones return after two weeks.', 'Uradio si sve vježbe iz sačuvanih mečeva. Nove dolaze sa novim mečevima, a stare se vraćaju poslije dvije sedmice.')
    : c.game === 'lol' ? text('Exercises are made from decisions in your newest analysed matches. None were found yet.', 'Vježbe se prave od odluka iz tvojih najnovijih analiziranih mečeva. Još nijedna nije nađena.') : text('TFT exercises need a log of your rounds. Write one in Post-game Coach or read it from a recording.', 'TFT vježbe traže zapis tvojih rundi. Upiši ga u Post-game Coachu ili ga pročitaj iz snimka.'))}</Empty></Panel>;
  const when = d.stopMs !== null ? clock(d.stopMs) : d.round, after = chosen ? feedback(d, chosen) : null, pick = d.options.find((o) => o.id === chosen);
  return (
    <div className="grid items-start gap-4 min-[1000px]:grid-cols-[minmax(0,1fr)_260px]">
      <Panel title={text(`Stopped at ${when}: ${matchName(c, d.matchId, 'en')}`, `Zaustavljeno u ${when}: ${matchName(c, d.matchId, 'sr')}`)} note={d.reason}>
        <div className="flex flex-col gap-4">
          {!chosen && d.clip && <p className="text-[13px] text-ink-muted">{tx(text('The recording of this moment opens after your choice, so it does not give away the end.', 'Snimak ovog trenutka se otvara poslije tvog izbora, da ne bi otkrio kraj.'))}</p>}
          <div className="grid gap-4 md:grid-cols-2"><List t={text('What you could know', 'Šta si mogao znati')} l={d.known} /><List t={text('What you could not know', 'Šta nisi mogao znati')} l={d.missing} /></div>
          <h3 className="text-[16px] font-semibold text-ink">{tx(d.question)}</h3>
          {!chosen && <div className="grid gap-2.5 md:grid-cols-2">{d.options.map((o) => <button key={o.id} type="button" onClick={() => choose(o.id)} className="rounded-lg border border-line bg-obsidian-raised px-4 py-3 text-left text-[14px] font-semibold text-ink transition hover:border-brand-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent">{tx(o.label)}</button>)}</div>}
          {after && pick && (
            <>
              <div className="flex flex-col gap-1.5 border-l-2 border-brand-accent pl-4">{after.lines.map((l, n) => <p key={n} className="text-[14px] leading-relaxed text-ink">{tx(l)}</p>)}</div>
              <div className="grid gap-3 md:grid-cols-2">
                {d.options.map((o) => (
                  <article key={o.id} className={`flex flex-col gap-1.5 rounded-lg bg-obsidian-raised px-4 py-3 text-[13px] leading-snug ${o.id === chosen ? 'outline outline-1 outline-brand-accent' : ''}`}>
                    <h4 className="text-[14px] font-semibold text-ink">{tx(o.label)}{o.id === chosen && <span className="ml-2 text-[12.5px] font-normal text-brand-soft">{tx(text('your choice', 'tvoj izbor'))}</span>}</h4>
                    <p className="text-ink-body"><span className="text-ink-muted">{tx(text('Gives', 'Donosi'))}: </span>{tx(o.benefits)}</p>
                    <p className="text-ink-body"><span className="text-ink-muted">{tx(text('Risks', 'Rizik'))}: </span>{tx(o.risks)}</p>
                    {o.for.length > 0 && <p className="text-ink-body"><span className="text-ink-muted">{tx(text('Here it helped that', 'Ovdje u prilog ide'))}: </span>{o.for.map(tx).join(' ')}</p>}
                    {o.against.length > 0 && <p className="text-ink-body"><span className="text-ink-muted">{tx(text('Here it spoke against it that', 'Ovdje protiv toga govori'))}: </span>{o.against.map(tx).join(' ')}</p>}
                  </article>
                ))}
              </div>
              <List t={text('What happened in the match', 'Šta se desilo u meču')} l={d.happened} />
              <p className="text-[12.5px] leading-snug text-ink-muted">{tx(text('How it ended does not prove that the choice was good or bad.', 'To kako se završilo ne dokazuje da je izbor bio dobar ili loš.'))}</p>
              {d.clip && <Recording id={d.clip.recordingId} game={d.clip.gameIndex} spot={{ matchId: d.matchId, tMs: d.stopMs, round: d.round }} />}
              <div className="flex flex-wrap gap-2"><button type="button" className={primary} onClick={next}>{tx(text('Next', 'Sljedeća'))}</button>{d.game === 'lol' && <button type="button" className={button} onClick={() => onSpot({ matchId: d.matchId, tMs: d.stopMs, round: d.round })}>{tx(text('Show on the timeline', 'Prikaži na timeline-u'))}</button>}</div>
            </>
          )}
        </div>
      </Panel>
      <aside className="panel flex flex-col gap-1.5 px-4 py-4 text-[13px] leading-snug text-ink-muted">
        <p className="num text-ink-body">{tx(text(`${done.length} answered, ${Math.max(0, list.length - i - (chosen ? 1 : 0))} waiting`, `Urađeno: ${done.length}, čeka: ${Math.max(0, list.length - i - (chosen ? 1 : 0))}`))}</p>
        <p>{tx(text('The next exercises follow your repeated mistakes and the choices where you went against the facts.', 'Naredne vježbe prate tvoje ponovljene greške i izbore u kojima si išao protiv činjenica.'))}</p>
        <p>{tx(text('More than one choice can be right.', 'Više od jednog izbora može biti dobro.'))} {lang === 'sr' ? 'Nema bodova.' : 'There are no points.'}</p>
      </aside>
    </div>
  );
}
const List = ({ t, l }: { t: Text; l: Text[] }) => { const tx = useText(); return <div><h4 className="mb-1.5 text-[13px] font-semibold text-ink-muted">{tx(t)}</h4><ul className="flex list-disc flex-col gap-1 pl-4 text-[13.5px] leading-snug text-ink-body">{l.map((x, i) => <li key={i}>{tx(x)}</li>)}</ul></div>; };
