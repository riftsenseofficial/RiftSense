import { useEffect, useMemo, useRef, useState } from 'react';
import { COMBAT_SET, compareBoards, copyOf, coverageOf, emptyBoard, FIGHT_RUNS, mirror, newId, parseRound, reviewPositions, RULE_ASSUMPTIONS, simulateFights, text, TRAITS, UNITS, type Board, type Check, type FightReport, type FightRuns, type Interval, type PositionReview, type TftSet } from '../../../intelligence/tft';
import { cx } from '../../../lib/cx';
import { Chips, Empty, Panel, useText } from '../../lolcoach/shared';
import { button, Field, fmt, input, NumberInput, primary, TrustTag } from '../../theory/parts';
import { BoardEditor, Palette } from './Editor';
import { keepBoards, keptBoards } from './kept';
import { cell, HexGrid, Notes, pct, range, Stat, Table, UnitTag, useSaved, type Lab } from './ui';

const breathe = () => new Promise<void>((r) => setTimeout(r));
const secs = (x: number) => `${x.toFixed(1)} s`;

export default function Boards({ lab, onSet }: { lab: Lab; onSet: (set: number) => void }) {
  const { set, rules } = lab, tx = useText(), saved = useSaved();
  const [pair, setPair] = useState(() => keptBoards(rules)), [held, setHeld] = useState<string | null>(null), [diff, setDiff] = useState(false);
  const fights = set.set === COMBAT_SET;
  const put = (n: 0 | 1, b: Board) => setPair((o) => { const next: [Board, Board] = n ? [o[0], b] : [b, o[1]]; keepBoards(set.set, next); return next; });
  const names = [text('Board A (yours)', 'Tabla A (tvoja)'), text('Board B (the other side)', 'Tabla B (druga strana)')];
  return (
    <div className="flex flex-col gap-4">
      <Panel title={text('Two training boards', 'Dvije trening table')} note={text('You build both by hand, also from a finished recording. The front row is on top.', 'Obje slažeš ručno, i sa snimka završenog meča. Prvi red je gore.')}>
        <Palette key={set.set} set={set} held={held} onHold={setHeld} simulated={fights} />
        <div className="mt-4 grid gap-6 xl:grid-cols-2">
          {([0, 1] as const).map((n) => (
            <div key={n} className="flex flex-col gap-2.5">
              <p className="text-[13.5px] font-bold text-ink">{tx(names[n]!)}</p>
              <BoardEditor set={set} board={pair[n]} onChange={(b) => put(n, b)} held={held} onPlaced={() => setHeld(null)} label={tx(names[n]!)} simulated={fights} />
              <div className="flex flex-wrap gap-2">
                <button type="button" className={button} disabled={!pair[n].units.length} onClick={() => put(n, mirror(pair[n]))}>{tx(text('Mirror', 'Preslikaj'))}</button>
                <button type="button" className={button} disabled={!pair[n].units.length} onClick={() => put(n ? 0 : 1, { ...copyOf(pair[n]), name: '' })}>{tx(n ? text('Copy to A', 'Kopiraj na A') : text('Copy to B', 'Kopiraj na B'))}</button>
                <button type="button" className={button} disabled={!pair[n].units.length} onClick={() => put(n, emptyBoard(rules))}>{tx(text('Clear', 'Očisti'))}</button>
              </div>
              <SaveBar board={pair[n]} set={set} saved={saved} onChange={(b) => put(n, b)} />
            </div>
          ))}
        </div>
        {saved.error && <p role="alert" className="mt-2 text-[13px] text-status-danger-text">{tx(saved.error)}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-3"><button type="button" className={button} aria-pressed={diff} disabled={!pair[0].units.length || !pair[1].units.length} onClick={() => setDiff(!diff)}>{tx(text('Compare the boards', 'Uporedi table'))}</button></div>
        {diff && <Diff set={set} a={pair[0]} b={pair[1]} />}
      </Panel>
      {!fights && <Panel title={text('Fights', 'Borbe')}><Empty>{tx(text(`Champion numbers of set ${set.set} are not public, so fights cannot be calculated. They work in set ${COMBAT_SET}.`, `Brojevi šampiona iz seta ${set.set} nijesu javni, pa se borbe ne mogu računati. Rade u setu ${COMBAT_SET}.`))} <button type="button" className="font-semibold text-brand-soft hover:underline" onClick={() => onSet(COMBAT_SET)}>{tx(text(`Open set ${COMBAT_SET}`, `Otvori set ${COMBAT_SET}`))}</button></Empty></Panel>}
      {fights && <Fights set={set} pair={pair} />}
      <Positions key={set.set} set={set} pair={pair} onUse={(b) => put(0, copyOf(b))} />
    </div>
  );
}

function SaveBar({ board, set, saved, onChange }: { board: Board; set: TftSet; saved: ReturnType<typeof useSaved>; onChange: (b: Board) => void }) {
  const tx = useText(), list = saved.file?.boards.filter((b) => b.set === set.set) ?? [];
  const known = list.some((b) => b.id === board.id), badRound = board.round !== null && !parseRound(board.round);
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Field label={text('Name', 'Ime')}><input className={cx(input, 'w-36')} maxLength={60} value={board.name} onChange={(e) => onChange({ ...board, name: e.target.value })} /></Field>
      <Field label={text('From', 'Porijeklo')}><select className={input} value={board.source} onChange={(e) => onChange({ ...board, source: e.target.value as Board['source'], round: null })}><option value="training">{tx(text('Training', 'Trening'))}</option><option value="recording">{tx(text('My recording', 'Moj snimak'))}</option></select></Field>
      {board.source === 'recording' && <Field label={text('Round', 'Runda')}><input className={cx(input, 'w-16')} placeholder="4-2" value={board.round ?? ''} aria-invalid={badRound} onChange={(e) => onChange({ ...board, round: e.target.value || null })} /></Field>}
      <button type="button" className={button} disabled={!board.units.length || !board.name.trim() || badRound} onClick={() => void saved.run((s) => s.saveBoard({ ...board, savedAt: new Date().toISOString() }))}>{tx(known ? text('Save changes', 'Sačuvaj izmjene') : text('Save', 'Sačuvaj'))}</button>
      {list.length > 0 && <Field label={text('Load', 'Učitaj')}><select className={cx(input, 'max-w-[180px]')} value={known ? board.id : ''} onChange={(e) => { const b = list.find((x) => x.id === e.target.value); if (b) onChange(structuredClone(b)); }}><option value="">–</option>{list.map((b) => <option key={b.id} value={b.id}>{b.name}{b.round ? ` (${b.round})` : ''}</option>)}</select></Field>}
      {known && <button type="button" className={button} onClick={() => void saved.run((s) => s.removeBoard(board.id)).then((ok) => { if (ok) onChange({ ...board, id: newId('board') }); })}>{tx(text('Delete saved', 'Obriši sačuvanu'))}</button>}
    </div>
  );
}

function Diff({ set, a, b }: { set: TftSet; a: Board; b: Board }) {
  const tx = useText(), d = compareBoards(a, b), at = (u: { row: number; col: number }) => `${u.row + 1}/${u.col + 1}`;
  const row = (t: ReturnType<typeof text>, l: { k: string; id: string; note: string }[]) => l.length > 0 && <div className="flex flex-wrap items-center gap-x-4 gap-y-1"><span className="text-ink-muted">{tx(t)}</span>{l.map((x) => <UnitTag key={x.k} set={set} id={x.id} note={x.note && <span className="num text-ink-muted">{x.note}</span>} />)}</div>;
  return <div className="mt-3 flex flex-col gap-2 rounded-lg bg-obsidian-raised px-4 py-3 text-[13px] text-ink-body">
    {row(text('Only on A', 'Samo na A'), d.onlyA.map((u) => ({ k: u.key, id: u.unitId, note: '' })))}{row(text('Only on B', 'Samo na B'), d.onlyB.map((u) => ({ k: u.key, id: u.unitId, note: '' })))}
    {row(text('On another hex (row/hex)', 'Na drugom hexu (red/hex)'), d.moved.map((m) => ({ k: m.a.key, id: m.a.unitId, note: `${at(m.a)} → ${at(m.b)}` })))}{row(text('Other stars or items', 'Druge zvjezdice ili itemi'), d.changed.map((m) => ({ k: m.a.key, id: m.a.unitId, note: `${m.a.stars}★ → ${m.b.stars}★` })))}
    <p className="num">{tx(text(`The same on both: ${d.same}`, `Isto na obje: ${d.same}`))}</p></div>;
}

/** Runs one job at a time; a changed board or leaving the page stops it. */
function useJob<T>(depends: unknown): { value: T | null; progress: number | null; failed: boolean; start: (job: (pause: (done: number, of: number) => Promise<boolean>) => Promise<T | null>) => void; stop: () => void } {
  const run = useRef(0);
  const [value, setValue] = useState<T | null>(null), [progress, setProgress] = useState<number | null>(null), [failed, setFailed] = useState(false);
  const stop = () => { run.current++; setProgress(null); };
  useEffect(() => { stop(); setValue(null); setFailed(false); return stop; }, [depends]); // eslint-disable-line react-hooks/exhaustive-deps
  const start: ReturnType<typeof useJob<T>>['start'] = (job) => {
    const me = ++run.current;
    setProgress(0); setFailed(false);
    job(async (done, of) => { await breathe(); if (run.current !== me) return false; setProgress(done / of); return true; })
      .then((v) => { if (run.current === me) { setValue(v); setProgress(null); } }, (e) => { console.warn('[tft lab]', e); if (run.current === me) { setFailed(true); setProgress(null); } });
  };
  return { value, progress, failed, start, stop };
}
const Controls = ({ runs, setRuns, seed, setSeed }: { runs: FightRuns; setRuns: (r: FightRuns) => void; seed: number; setSeed: (s: number) => void }) => <>
  <Field label={text('Fights', 'Broj borbi')}><select className={input} value={runs} onChange={(e) => setRuns(Number(e.target.value) as FightRuns)}>{FIGHT_RUNS.map((r) => <option key={r} value={r}>{fmt(r)}</option>)}</select></Field>
  <Field label={text('Seed', 'Seed')}><NumberInput className="w-28" value={seed} min={0} max={999999} onChange={(x) => setSeed(x ?? 0)} /></Field></>;

function Fights({ set, pair }: { set: TftSet; pair: [Board, Board] }) {
  const tx = useText();
  const [runs, setRuns] = useState<FightRuns>(1000), [seed, setSeed] = useState(1);
  const cover = useMemo(() => coverageOf(set, pair), [set, pair]), input_ = useMemo(() => ({ pair, runs, seed }), [pair, runs, seed]);
  const job = useJob<FightReport>(input_), r = job.value;
  return (
    <Panel title={text('Simulated fight', 'Simulirana borba')} note={text('An estimate from a model of the rules, not the result of a real fight.', 'Procjena iz modela pravila, a ne rezultat prave borbe.')}>
      <div className="flex flex-wrap items-end gap-3"><Controls runs={runs} setRuns={setRuns} seed={seed} setSeed={setSeed} />
        <button type="button" className={primary} disabled={cover.blocking.length > 0 || job.progress !== null} onClick={() => job.start((pause) => simulateFights(set, pair, runs, seed, (d) => pause(d, runs)))}>{tx(text('Fight', 'Pokreni borbu'))}</button>
        {job.progress !== null && <><span role="status" className="num pb-2 text-[13px] text-ink-muted">{pct(job.progress, 0)}</span><button type="button" className={button} onClick={job.stop}>{tx(text('Stop', 'Zaustavi'))}</button></>}</div>
      {cover.blocking.length > 0 && <div className="mt-3 text-[13px] leading-snug text-ink-body"><p className="font-semibold text-ink">{tx(text('This fight cannot be calculated:', 'Ova borba se ne može izračunati:'))}</p><ul className="list-disc pl-5">{cover.blocking.map((x) => <li key={x.en}>{tx(x)}</li>)}</ul></div>}
      {job.failed && <p role="alert" className="mt-2 text-[13px] text-status-danger-text">{tx(text('The simulation stopped because of an error.', 'Simulacija je stala zbog greške.'))}</p>}
      {r && <Outcome r={r} />}
      <div className="mt-3 flex flex-col gap-1.5">{cover.missing.length > 0 && <p className="text-[13px] font-semibold leading-snug text-status-warning-text">{tx(text('Left out of this fight: ', 'Nije uračunato u ovu borbu: '))}{cover.missing.map((m) => tx(m)).join(' ')}</p>}<Notes title={text('Assumptions for these champions and items', 'Pretpostavke za ove šampione i iteme')} items={cover.assumed} /><Notes title={text('Assumptions of the model', 'Pretpostavke modela')} items={RULE_ASSUMPTIONS} />
        <details className="text-[13px] text-ink-muted"><summary className="cursor-pointer font-semibold text-ink-body">{tx(text(`What is simulated (${Object.keys(UNITS).length} champions, ${Object.keys(TRAITS).length} traits)`, `Šta se simulira (šampiona: ${Object.keys(UNITS).length}, traitova: ${Object.keys(TRAITS).length})`))}</summary><ul className="mt-1.5 flex flex-col gap-1 leading-snug">{[...Object.entries(UNITS).map(([id, c]) => ({ n: set.unit(id)?.name, c })), ...Object.entries(TRAITS).map(([id, c]) => ({ n: set.trait(id)?.name, c }))].map(({ n, c }) => <li key={n}><strong className="text-ink">{n}</strong> · <TrustTag trust={c.trust} /> · {tx(c.note)}</li>)}</ul></details></div>
    </Panel>
  );
}
function Outcome({ r }: { r: FightReport }) {
  const tx = useText(), s = (i: Interval) => range(i);
  const EVENT = { cast: text('casts on', 'koristi sposobnost na'), death: text('falls to', 'pada od'), item: text('item triggers', 'aktivira se item'), overtime: text('Overtime begins', 'Počinje overtime'), end: text('The fight ends', 'Borba se završava') };
  return (
    <div className="mt-4 flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat label={text('Board A wins (estimate)', 'Tabla A pobjeđuje (procjena)')} value={pct(r.win.share)} note={`95%: ${s(r.win.interval)}`} /><Stat label={text('Board B wins', 'Tabla B pobjeđuje')} value={pct(r.loss)} note={r.undecided ? `${pct(r.undecided)} ${tx(text('undecided', 'neodlučeno'))}` : undefined} />
        <Stat label={text('Units left', 'Preživjelih')} value={`${r.survivors[0].toFixed(1)} : ${r.survivors[1].toFixed(1)}`} /><Stat label={text('Length of the fight', 'Trajanje borbe')} value={secs(r.duration.mean)} />
        <Stat label={text('Carry lives', 'Carry preživi')} value={r.carry ? secs(r.carry.survival) : '–'} note={r.carry?.name} /><Stat label={text('Front row lives', 'Prvi red preživi')} value={r.frontline === null ? '–' : secs(r.frontline)} />
      </div>
      <Table label={tx(text('Champions', 'Šampioni'))} head={['', tx(text('Champion', 'Šampion')), tx(text('Damage dealt', 'Nanesena šteta')), tx(text('Received', 'Primljena')), tx(text('Absorbed by shields', 'Upili shieldovi')), tx(text('Healing', 'Liječenje')), tx(text('Casts', 'Sposobnosti')), tx(text('Lives', 'Živi')), tx(text('Survives', 'Preživi'))]}>
        {r.units.map((u) => <tr key={u.key}><td className={cell}>{u.side ? 'B' : 'A'}</td><td className={cx(cell, 'font-semibold text-ink')}>{u.name}</td><td className={cell}>{fmt(u.damage)}</td><td className={cell}>{fmt(u.received)}</td><td className={cell}>{fmt(u.absorbed)}</td><td className={cell}>{fmt(u.healed)}</td><td className={cell}>{u.casts.toFixed(1)}</td><td className={cell}>{secs(u.survival)}</td><td className={cell}>{pct(u.survived, 0)}</td></tr>)}
      </Table>
      <details className="text-[13px] text-ink-body"><summary className="cursor-pointer font-semibold">{tx(text('First of the fights, event by event', 'Prva od borbi, događaj po događaj'))}</summary><ol className="num mt-2 max-h-72 space-y-0.5 overflow-y-auto">{r.example.log.map((e, n) => <li key={n}><span className="inline-block w-14 text-ink-muted">{secs(e.t)}</span>{e.unit ? <><strong>{e.side ? 'B' : 'A'} {e.unit}</strong> {tx(EVENT[e.kind])} {e.item ? e.item.replace('TFT_Item_', '') : e.by}</> : tx(EVENT[e.kind])}</li>)}</ol></details>
    </div>
  );
}

function Positions({ set, pair, onUse }: { set: TftSet; pair: [Board, Board]; onUse: (b: Board) => void }) {
  const tx = useText();
  const [runs, setRuns] = useState<FightRuns>(100), [seed, setSeed] = useState(1), [shown, setShown] = useState('0');
  const key = useMemo(() => ({ pair, runs, seed }), [pair, runs, seed]);
  const job = useJob<PositionReview>(key), r = job.value, enemy = pair[1].units.length ? pair[1] : null;
  useEffect(() => setShown('0'), [r]);
  const alt = r?.alternatives[Number(shown)] ?? null;
  return (
    <Panel title={text('Positioning coach', 'Trener pozicioniranja')} note={text('Looks at board A. With a full board B it also fights every idea against it, with the same seeds.', 'Gleda tablu A. Sa popunjenom tablom B svaku ideju i odigra protiv nje, sa istim seedovima.')}>
      <div className="flex flex-wrap items-end gap-3"><Controls runs={runs} setRuns={setRuns} seed={seed} setSeed={setSeed} />
        <button type="button" className={primary} disabled={!pair[0].units.length || job.progress !== null} onClick={() => job.start((pause) => reviewPositions(set, pair[0], enemy, runs, seed, pause))}>{tx(text('Review positions', 'Pregledaj pozicije'))}</button>
        {job.progress !== null && <><span role="status" className="num pb-2 text-[13px] text-ink-muted">{pct(job.progress, 0)}</span><button type="button" className={button} onClick={job.stop}>{tx(text('Stop', 'Zaustavi'))}</button></>}</div>
      {job.failed && <p role="alert" className="mt-2 text-[13px] text-status-danger-text">{tx(text('The review stopped because of an error.', 'Pregled je stao zbog greške.'))}</p>}
      {r && (
        <div className="mt-4 flex flex-col gap-5">
          <div className="grid gap-6 xl:grid-cols-2">
            <div className="flex flex-col gap-2"><p className="text-[13.5px] font-bold text-ink">{tx(text('Original board', 'Originalna tabla'))}{r.original.sim && <span className="num ml-2 font-semibold text-ink-muted">{pct(r.original.sim.win.share)} ({range(r.original.sim.win.interval)})</span>}</p><HexGrid set={set} board={r.original.board} label={tx(text('Original board', 'Originalna tabla'))} marked={r.original.checks.flatMap((c) => (c.status === 'look' ? c.units : []))} /></div>
            <div className="flex flex-col gap-2">
              {alt ? <><p className="text-[13.5px] font-bold text-ink">{tx(text('Alternative', 'Alternativa'))}{alt.sim && <span className="num ml-2 font-semibold text-status-success-text">{pct(alt.sim.win.share)} ({range(alt.sim.win.interval)})</span>}</p><HexGrid set={set} board={alt.board} label={tx(text('Alternative', 'Alternativa'))} /><p className="text-[13px] text-ink-body">{tx(alt.what)}</p>
                {r.alternatives.length > 1 && <Chips label={tx(text('Alternatives', 'Alternative'))} value={shown} onPick={setShown} items={r.alternatives.map((_, n) => ({ id: String(n), label: String(n + 1) }))} />}<div><button type="button" className={button} onClick={() => onUse(alt.board)}>{tx(text('Use on board A', 'Koristi na tabli A'))}</button></div></>
                : <Empty>{tx(r.simulated ? text(`None of the ${r.tried} tried boards was clearly better than yours in these fights.`, `Nijedna od ${r.tried} isprobanih tabli nije bila jasno bolja od tvoje u ovim borbama.`) : text('No single change improves the points below.', 'Nijedna pojedinačna izmjena ne popravlja tačke ispod.'))}</Empty>}
              {alt && !r.simulated && <p className="text-[12.5px] text-ink-muted">{tx(text('Better only by the geometry below. Without a fight nobody knows if it wins more.', 'Bolja samo po geometriji ispod. Bez borbe se ne zna da li više pobjeđuje.'))}</p>}
            </div>
          </div>
          <Checks list={r.original.checks} />
        </div>
      )}
    </Panel>
  );
}
function Checks({ list }: { list: Check[] }) {
  const tx = useText();
  const S = { ok: { t: text('Fine', 'U redu'), c: 'text-status-success-text' }, look: { t: text('Worth a look', 'Vrijedi pogledati'), c: 'text-status-warning-text' }, unavailable: { t: text('Not available', 'Nije dostupno'), c: 'text-ink-muted' } };
  return <ul className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">{list.map((c) => <li key={c.id} className="rounded-lg bg-obsidian-raised px-4 py-3"><p className="flex items-center justify-between gap-2 text-[13px]"><strong className="text-ink">{tx(c.title)}</strong><span className={cx('font-semibold', S[c.status].c)}>{tx(S[c.status].t)}</span></p><p className="mt-1 text-[13px] leading-snug text-ink-body">{tx(c.detail)}</p></li>)}</ul>;
}
