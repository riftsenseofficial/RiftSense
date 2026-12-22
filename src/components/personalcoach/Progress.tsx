import { useMemo, useState } from 'react';
import { patterns, playerDna, review, type DnaRow, type Pattern } from '../../intelligence/coach';
import { text, type Text } from '../../intelligence/lol';
import { Chips, Empty, Panel, useText } from '../lolcoach/shared';
import { cell, Table } from '../tft/lab/ui';
import { matchName, Source } from './bits';
import type { Section } from './PersonalCoach';

const CHANGE: Record<NonNullable<DnaRow['change']>, { t: Text; c: string }> = {
  better: { t: text('Better than before', 'Bolje nego ranije'), c: 'text-status-success-text' }, worse: { t: text('Worse than before', 'Lošije nego ranije'), c: 'text-status-danger-text' },
  up: { t: text('More than before', 'Više nego ranije'), c: 'text-ink-body' }, down: { t: text('Less than before', 'Manje nego ranije'), c: 'text-ink-body' }, no_clear_change: { t: text('No clear change', 'Bez jasne promjene'), c: 'text-ink-muted' },
};
const TREND = { less: text('Less often lately', 'U posljednje vrijeme rjeđe'), more: text('More often lately', 'U posljednje vrijeme češće'), no_clear_change: text('No clear change lately', 'U posljednje vrijeme bez jasne promjene') };
const SURE = { insufficient: text('not enough matches', 'nema dovoljno mečeva'), low: text('low confidence', 'niska pouzdanost'), medium: text('medium confidence', 'srednja pouzdanost'), high: text('high confidence', 'visoka pouzdanost') };

let keptDays: 7 | 30 = 30;
/** Which period the review shows the next time it is opened. */
export const showDays = (d: 7 | 30): void => { keptDays = d; };

export default function Progress({ c, lang, onSpot, go }: Section) {
  const tx = useText(), f = c.facts!, dna = useMemo(() => playerDna(f), [f]), list = useMemo(() => patterns(f), [f]), [days, setDays] = useState(keptDays), month = useMemo(() => review(f, days), [f, days]);
  const known = dna.filter((r) => r.status === 'ok'), open = dna.filter((r) => r.status !== 'ok');
  const repeating = list.filter((p) => p.status === 'pattern'), seen = list.filter((p) => p.status === 'seen'), rest = list.filter((p) => p.status === 'not_seen' || p.status === 'not_enough');
  return (
    <div className="flex flex-col gap-4">
      <Panel title={text('Mistakes that repeat', 'Greške koje se ponavljaju')} note={text('Counted in your newest 20 matches that can be checked. From 10 matches, 3 of them with the mistake and at least 30 %, it is called a pattern.', 'Broji se u tvojih najnovijih 20 mečeva koji se mogu provjeriti. Obrazac je tek od 10 mečeva, kad je greška u najmanje 3 i u bar 30 % njih.')}>
        <div className="flex flex-col gap-3">
          {repeating.map((p) => patternCard(p))}
          {!repeating.length && <Empty>{tx(text('No mistake repeats often enough to call it a pattern.', 'Nijedna greška se ne ponavlja dovoljno često da bi bila obrazac.'))}</Empty>}
          {seen.length > 0 && <details><summary className="cursor-pointer text-[13px] font-semibold text-ink-muted">{tx(text(`Seen, but not a pattern (${seen.length})`, `Viđeno, ali nije obrazac (${seen.length})`))}</summary><div className="mt-3 flex flex-col gap-3">{seen.map((p) => patternCard(p))}</div></details>}
          {rest.length > 0 && <details><summary className="cursor-pointer text-[13px] font-semibold text-ink-muted">{tx(text(`Not seen or too little data (${rest.length})`, `Nije viđeno ili premalo podataka (${rest.length})`))}</summary>
            <ul className="mt-2 flex flex-col gap-1 text-[13px] leading-snug text-ink-muted">{rest.map((p) => <li key={p.id}><span className="text-ink-body">{tx(p.label)}:</span> {tx(p.status === 'not_seen' ? text(`not once in ${p.relevant} matches.`, `nijednom u ${p.relevant} mečeva.`) : text(`only ${p.relevant} matches can be checked.`, `može se provjeriti samo ${p.relevant} mečeva.`))}</li>)}</ul></details>}
        </div>
      </Panel>

      <Panel title={text('Your profile', 'Tvoj profil')} note={text('Your own averages with the range they usually fall in. There is no total score, because it would hide what it was made of.', 'Tvoji prosjeci sa rasponom u kojem se obično kreću. Nema ukupne ocjene, jer bi sakrila od čega je napravljena.')}>
        {known.length > 0 && (
          <Table label={tx(text('Your profile', 'Tvoj profil'))} head={['', tx(text('You', 'Ti')), tx(text('Usual range', 'Uobičajen raspon')), tx(text('Matches', 'Mečevi')), tx(text('Change', 'Promjena'))]}>
            {known.map((r) => (
              <tr key={r.id} className="border-t border-line">
                <td className={cell}><span className="text-[13.5px] font-semibold text-ink">{tx(r.label)}</span><span className="block max-w-[52ch] text-[12.5px] leading-snug text-ink-muted">{tx(r.formula)}</span></td>
                <td className={`${cell} text-[13.5px] text-ink`}>{r.champions?.length ? r.champions.map(c.names.champion).join(', ') : r.items?.length ? r.items.map(c.names.item).join(' + ') : r.traits?.length ? r.traits.map(c.names.trait).join(', ') : null}{(r.champions?.length || r.items?.length || r.traits?.length) && r.value ? <span className="block text-[12.5px] text-ink-muted">{tx(r.value)}</span> : !r.champions?.length && !r.items?.length && !r.traits?.length && r.value ? tx(r.value) : null}</td>
                <td className={`${cell} num text-[13px] text-ink-muted`}>{r.range ? tx(r.range) : '–'}</td>
                <td className={`${cell} num text-[13px] text-ink-muted`} title={tx(SURE[r.confidence.level])}>{r.sample}</td>
                <td className={`${cell} text-[13px] ${r.change ? CHANGE[r.change].c : 'text-ink-muted'}`}>{r.change ? tx(CHANGE[r.change].t) : '–'}</td>
              </tr>
            ))}
          </Table>
        )}
        {open.length > 0 && <ul className="mt-3 flex flex-col gap-1 text-[13px] leading-snug text-ink-muted">{open.map((r) => <li key={r.id}><span className="text-ink-body">{tx(r.label)}:</span> {tx(r.status === 'needs_recording' ? text('match data has no positions. Add a recording in Video review.', 'podaci o meču nemaju pozicije. Dodaj snimak u Pregledu snimka.') : text(`needs ${r.needed} matches with this data, there are ${r.sample}.`, `treba ${r.needed} mečeva sa ovim podatkom, a ima ih ${r.sample}.`))}</li>)}</ul>}
      </Panel>

      <Panel title={text(`Last ${days} days`, `Posljednjih ${days} dana`)} note={text(`${month.matches} matches, ${month.before} in the ${days} days before. Goals reached: ${month.goals.met} of ${month.goals.closed}. Exercises: ${month.exercises}.`, `Mečeva: ${month.matches}, u ${days} dana prije toga ${month.before}. Dostignuti ciljevi: ${month.goals.met} od ${month.goals.closed}. Vježbi: ${month.exercises}.`)}>
        <div className="mb-3"><Chips label={tx(text('Period', 'Period'))} value={days === 7 ? 'week' : 'month'} onPick={(v) => { showDays(v === 'week' ? 7 : 30); setDays(keptDays); }} items={[{ id: 'week', label: tx(text('7 days', '7 dana')) }, { id: 'month', label: tx(text('30 days', '30 dana')) }]} /></div>
        {month.note ? <Empty>{tx(month.note)}</Empty> : (
          <Table label={tx(text('Last 30 days', 'Posljednjih 30 dana'))} head={['', tx(text('Before', 'Ranije')), tx(text('Now', 'Sada')), tx(text('Change', 'Promjena'))]}>
            {month.rows.map((r) => <tr key={r.metric} className="border-t border-line"><td className={`${cell} text-[13.5px] text-ink`}>{tx(r.label)}</td><td className={`${cell} num text-[13.5px] text-ink-muted`}>{r.before}</td><td className={`${cell} num text-[13.5px] text-ink`}>{r.now}</td><td className={`${cell} text-[13px] ${CHANGE[r.direction].c}`}>{tx(CHANGE[r.direction].t)}</td></tr>)}
          </Table>
        )}
      </Panel>
    </div>
  );

  function patternCard(p: Pattern) {
    const matches = p.matchIds.filter((id) => !p.moments.some((m) => m.matchId === id));
    return (
      <article key={p.id} className="flex flex-col gap-2 rounded-lg bg-obsidian-raised px-4 py-3" data-pattern={p.id}>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 className="flex-1 text-[14.5px] font-semibold text-ink">{tx(p.label)}</h3>
          <span className="num text-[13px] text-ink-body">{tx(text(`${p.hits} of ${p.relevant} matches, ${p.occurrences} times`, `${p.hits} od ${p.relevant} mečeva, ukupno ${p.occurrences} puta`))}</span>
        </div>
        <p className="text-[12.5px] leading-snug text-ink-muted">{tx(p.rule)} {tx(SURE[p.confidence.level]).replace(/^./, (x) => x.toUpperCase())}.{p.trend && <> {tx(TREND[p.trend.direction])}.</>}</p>
        {p.association && <p className="text-[13.5px] leading-snug text-ink-body">{tx(p.association.text)}</p>}
        {(p.moments.length > 0 || matches.length > 0) && (
          <details><summary className="cursor-pointer text-[13px] font-semibold text-brand-soft">{tx(text('Where it happened', 'Gdje se desilo'))}</summary>
            <ul className="mt-2 flex flex-col gap-1.5">{p.moments.slice(0, 12).map((m, i) => <li key={i} className="flex items-baseline gap-2 text-[13px] leading-snug text-ink-muted"><Source spot={m} c={c} lang={lang} onOpen={onSpot} /><span>{tx(m.text)}{m.clip && ` ${tx(text('There is a recording.', 'Postoji snimak.'))}`}</span></li>)}</ul>
            {matches.length > 0 && <p className="num mt-2 text-[12.5px] leading-snug text-ink-muted">{tx(text('Also, without a saved moment:', 'Takođe, bez sačuvanog trenutka:'))} {matches.slice(0, 10).map((id) => matchName(c, id, lang)).join('; ')}</p>}</details>
        )}
        <p className="border-l-2 border-brand-accent pl-2.5 text-[13.5px] leading-snug text-ink">{tx(p.exercise)} <button type="button" className="font-semibold text-brand-soft hover:text-ink" onClick={() => go('goals')}>{tx(text('Goals', 'Ciljevi'))}</button></p>
        <p className="text-[12.5px] leading-snug text-ink-muted">{tx(p.caution)}</p>
      </article>
    );
  }
}
