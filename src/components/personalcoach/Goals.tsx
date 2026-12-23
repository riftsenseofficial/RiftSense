import { useMemo } from 'react';
import { measureOf, plan, progressOf, type Objective, type Progress, type Proposal } from '../../intelligence/coach';
import { text, type Text } from '../../intelligence/lol';
import { Empty, Panel, useText } from '../lolcoach/shared';
import { button, primary } from '../theory/parts';
import type { Section } from './PersonalCoach';

const KIND: Record<Objective['kind'], Text> = {
  daily: text('Today', 'Danas'), five_match: text('Next five matches', 'Narednih pet mečeva'), weekly: text('This week', 'Ova sedmica'), champion: text('Champion', 'Šampion'), role: text('Role', 'Pozicija'),
  tft_economy: text('Economy', 'Ekonomija'), tft_positioning: text('Positioning', 'Pozicioniranje'),
};
const STATE: Record<Progress['state'], { t: Text; c: string }> = {
  running: { t: text('Running', 'U toku'), c: 'text-ink-muted' }, met: { t: text('Reached', 'Dostignuto'), c: 'text-status-success-text' },
  not_met: { t: text('Not reached this time', 'Ovaj put nije dostignuto'), c: 'text-status-warning-text' }, expired: { t: text('Time ran out before there were enough matches', 'Vrijeme je isteklo prije dovoljno mečeva'), c: 'text-ink-muted' },
};

export default function Goals({ c, lang, go }: Section) {
  const tx = useText(), f = c.facts!, p = useMemo(() => plan(f), [f]);
  const mine = c.record.objectives.filter((o) => o.playerId === f.playerId && (f.game === 'lol' || (o.set === f.scope.set && o.queueId === f.scope.queueId)));
  const active = mine.filter((o) => o.status === 'active'), closed = mine.filter((o) => o.status !== 'active').slice(0, 10), older = f.game === 'lol' ? (c.loaded.memory?.objectives ?? []).filter((o) => o.game === 'lol' && o.status === 'active') : [];
  const same = (x: Proposal) => active.some((o) => o.kind === x.kind && o.metric === x.metric && o.championId === x.championId && o.role === x.role);
  const value = (o: Pick<Objective, 'metric'>, v: number) => measureOf(o.metric)!.format(v), day = (t: number) => new Date(t).toLocaleDateString(lang === 'sr' ? 'sr-Latn' : 'en-GB', { day: 'numeric', month: 'short' });
  const scope = (o: Proposal) => (o.championId === null ? null : c.names.champion(o.championId));
  const groups: [Text, Proposal[]][] = [[text('For today', 'Za danas'), p.daily], [text('For the next five matches', 'Za narednih pet mečeva'), p.fiveMatch], [text('For this week', 'Za ovu sedmicu'), p.weekly], [f.game === 'lol' ? text('For your champion and role', 'Za tvog šampiona i poziciju') : text('Economy and positioning', 'Ekonomija i pozicioniranje'), p.special]];
  return (
    <div className="flex flex-col gap-4">
      <Panel title={text('Your goals', 'Tvoji ciljevi')} note={text('Only matches you play after the start count.', 'Računaju se samo mečevi odigrani poslije početka.')}>
        {!active.length && <Empty>{tx(text('No goal is running. Choose one below; one or two at a time are enough.', 'Nijedan cilj nije u toku. Izaberi jedan ispod; jedan ili dva odjednom su dovoljni.'))}</Empty>}
        <ul className="flex flex-col gap-3">
          {active.map((o) => {
            const g = progressOf(o, f);
            return (
              <li key={o.id} className="flex flex-col gap-2 rounded-lg bg-obsidian-raised px-4 py-3">
                <div className="flex flex-wrap items-baseline gap-x-3"><h3 className="flex-1 text-[14.5px] font-semibold text-ink">{scope(o) && `${scope(o)}: `}{tx(o.title)}</h3><span className={`text-[13px] font-semibold ${STATE[g.state].c}`}>{tx(STATE[g.state].t)}</span></div>
                <div className="flex items-center gap-3">
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-obsidian-bar" role="progressbar" aria-valuemin={0} aria-valuemax={g.needed} aria-valuenow={g.done} aria-label={tx(o.title)}><div className="h-full rounded-full bg-brand-accent" style={{ width: `${(100 * g.done) / g.needed}%` }} /></div>
                  <span className="num text-[13px] text-ink-body">{g.done} / {g.needed}</span>
                </div>
                <dl className="flex flex-wrap gap-x-6 gap-y-1 text-[13px]">
                  {o.baseline && <Fact t={text('Start', 'Početak')} v={value(o, o.baseline.value)} />}
                  <Fact t={text('Target', 'Cilj')} v={value(o, o.target.value)} />
                  {o.baseline && <Fact t={text('Now', 'Sada')} v={g.value === null ? '–' : value(o, g.value)} />}
                  {g.endsAt !== null && <Fact t={text('Until', 'Do')} v={day(g.endsAt)} />}
                </dl>
                <p className="text-[13px] leading-snug text-ink-muted">{tx(text('Done when', 'Gotovo kad je'))}: {tx(g.criteria)} {tx(o.method)}</p>
                <p className="border-l-2 border-brand-accent pl-2.5 text-[13.5px] leading-snug text-ink">{tx(o.exercise)}</p>
                <div className="flex flex-wrap gap-2">
                  {o.metric === 'exercises' && g.state === 'running' && <button type="button" className={button} onClick={() => go('exercises')}>{tx(text('Open exercises', 'Otvori vježbe'))}</button>}
                  {g.state === 'running' ? <button type="button" className={button} onClick={() => void c.change((s) => s.close(c.id, o.id, 'dropped'))}>{tx(text('Stop this goal', 'Odustani od cilja'))}</button>
                    : <button type="button" className={primary} onClick={() => void c.change((s) => s.close(c.id, o.id, g.state === 'met' ? 'achieved' : 'dropped'))}>{tx(text('Close the goal', 'Završi cilj'))}</button>}
                </div>
              </li>
            );
          })}
        </ul>
        {older.length > 0 && <p className="mt-3 text-[13px] leading-snug text-ink-muted">{tx(text('Also running, from the Training Plan of a match:', 'Takođe u toku, iz Plana treninga jednog meča:'))} {older.map((o) => o.title).join('; ')}</p>}
      </Panel>

      <Panel title={text('Suggested for you', 'Predlozi za tebe')} note={text('Made from your own matches: each starts at your average and asks for something you already reach in some of them.', 'Napravljeno iz tvojih mečeva: svaki kreće od tvog prosjeka i traži nešto što u nekima već dostižeš.')}>
        {p.missing && <Empty>{tx(p.missing)}</Empty>}
        <div className="flex flex-col gap-5">
          {groups.filter(([, l]) => l.length).map(([t, l]) => (
            <div key={t.en}>
              <h3 className="mb-2 text-[13.5px] font-semibold text-ink-body">{tx(t)}</h3>
              <ul className="grid gap-3 min-[1000px]:grid-cols-2">
                {l.map((x, i) => (
                  <li key={i} className="flex flex-col gap-2 rounded-lg border border-line px-4 py-3">
                    <p className="text-[14px] font-semibold leading-snug text-ink">{scope(x) && `${scope(x)}: `}{tx(x.title)}</p>
                    <p className="text-[13px] leading-snug text-ink-body">{tx(x.why)}</p>
                    <p className="text-[13px] leading-snug text-ink-muted">{tx(x.exercise)}</p>
                    <div className="mt-auto pt-1"><button type="button" className={button} disabled={same(x)} onClick={() => void c.change((s) => s.start(c.id, x))}>{tx(same(x) ? text('Running', 'U toku') : text('Start', 'Započni'))}</button></div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </Panel>

      {closed.length > 0 && <Panel title={text('Finished goals', 'Završeni ciljevi')}><ul className="flex flex-col gap-1.5 text-[13.5px] text-ink-body">{closed.map((o) => <li key={o.id} className="flex flex-wrap gap-x-3"><span className="flex-1">{tx(KIND[o.kind])}: {tx(o.title)}</span><span className={o.status === 'achieved' ? 'text-status-success-text' : 'text-ink-muted'}>{tx(o.status === 'achieved' ? text('Reached', 'Dostignuto') : text('Not reached', 'Nije dostignuto'))}</span><span className="num text-ink-muted">{o.closedAt ? day(o.closedAt) : ''}</span></li>)}</ul></Panel>}
    </div>
  );
}
const Fact = ({ t, v }: { t: Text; v: string }) => { const tx = useText(); return <div className="flex gap-1.5"><dt className="text-ink-muted">{tx(t)}</dt><dd className="num font-semibold text-ink">{v}</dd></div>; };
