import { useEffect, useMemo, useRef, useState } from 'react';
import DdIcon from '../DdIcon';
import { useDDragon } from '../../hooks/useDDragon';
import { appStorage } from '../../intelligence/app/storage';
import {
  compareStyles, coverage, itemPool, loadPatch, makeSaved, MATCHUPS, OBJECTIVES, optimize, correctionsOf, patches, releaseOfPatch, rerun, staleBecause, scoreIn, SimulationStore, text,
  type CoverageCount, type Mechanic, type Objective, type OptimizeResult, type PatchData, type SavedNumbers, type SavedSimulation, type StyleComparison, type Text, type Trust,
} from '../../intelligence/theory';
import { cx } from '../../lib/cx';
import { Chips, Empty, Panel, useText } from '../lolcoach/shared';
import { withBuild, type LabState, type Row } from './lab';
import { button, Field, fmt, input, ItemSlots, NAMES, primary, Toggle, TrustTag } from './parts';
import { done, mechanicName, secs } from './Results';
import { Problems } from './Setup';

export function Icons({ patch, items, size = 30 }: { patch: PatchData; items: number[]; size?: number }) {
  const dd = useDDragon();
  return <span className="flex flex-wrap gap-1">{items.map((i, k) => <DdIcon key={k} src={dd.item(i)?.iconUrl} alt={patch.items[i]?.name ?? String(i)} size={size} />)}</span>;
}
function UseAs({ onUse, count }: { onUse: (i: number) => void; count: number }) {
  const tx = useText();
  return (
    <span className="flex items-center gap-1.5 text-[12.5px] text-ink-muted">{tx(text('Use as', 'Koristi kao'))}
      {NAMES.slice(0, Math.min(3, count + 1)).map((n, i) => <button key={n} type="button" onClick={() => onUse(i)} aria-label={tx(text(`Use as build ${n}`, `Koristi kao build ${n}`))} className="h-7 w-7 rounded-md border border-line bg-obsidian-slate text-[13px] font-bold text-ink transition hover:border-brand-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent">{n}</button>)}
    </span>
  );
}
/** Whether anything a search depends on is different now. */
const changed = (a: LabState, b: LabState, items: boolean) => a.scenario !== b.scenario || a.patch !== b.patch || a.budget !== b.budget || a.builds[0]!.runes !== b.builds[0]!.runes || (items && a.builds[0]!.items !== b.builds[0]!.items);
const Broken = () => { const tx = useText(); return <p role="alert" className="text-[13px] text-status-danger-text">{tx(text('The search could not finish for this setup. Check the champions, items and runes above.', 'Pretraga nije mogla da se završi za ova podešavanja. Provjeri šampione, iteme i rune iznad.'))}</p>; };
interface ToolProps { patch: PatchData; st: LabState; rows: Row[]; onUse: (index: number, items: number[]) => void }

export function Optimizer({ patch, st, onUse }: ToolProps) {
  const tx = useText();
  const champion = st.scenario.attacker.champion;
  const [objective, setObjective] = useState<Objective>('balanced');
  const [slots, setSlots] = useState(4);
  const [locked, setLocked] = useState<number[]>([]);
  const [banned, setBanned] = useState<number[]>([]);
  const [boots, setBoots] = useState(false);
  const [partial, setPartial] = useState(false);
  const [share, setShare] = useState<number | null>(null);
  const [out, setOut] = useState<{ r: OptimizeResult; objective: Objective; st: LabState } | null>(null);
  const [broken, setBroken] = useState(false);
  const job = useRef(0);
  useEffect(() => () => { job.current++; }, []);
  const pool = useMemo(() => itemPool(patch, champion, { allowPartial: true }), [patch, champion]);
  const run = async () => {
    const id = ++job.current;
    setShare(0); setBroken(false);
    const r = await optimize(patch, { scenario: withBuild(st.scenario, { items: [], runes: st.builds[0]!.runes }), objective, slots, goldBudget: st.budget ?? undefined, locked, banned, requireBoots: boots, allowPartial: partial, onProgress: (v) => { if (job.current === id) setShare(v); }, cancelled: () => job.current !== id }).catch((e: unknown) => { console.warn('[build lab]', e); return null; });
    if (job.current !== id) return;
    setShare(null);
    if (!r) { setBroken(true); return; }
    setOut({ r, objective, st });
  };
  const stop = () => { job.current++; setShare(null); };
  const how = OBJECTIVES.find((o) => o.id === objective)!;
  return (
    <Panel title={text('Find a build', 'Pronađi build')} note={text('Searches legal builds for your champion, enemy and fight, with the runes of build A.', 'Traži dozvoljene buildove za tvog šampiona, protivnika i borbu, sa runama builda A.')}>
      <div className="flex flex-col gap-3.5">
        <Chips label={tx(text('Goal', 'Cilj'))} value={objective} onPick={setObjective} items={OBJECTIVES.map((o) => ({ id: o.id, label: tx(o.name) }))} />
        <p className="text-[13px] text-ink-body">{tx(how.how)}</p>
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <Field label={text('Items', 'Broj itema')}><select className={input} value={slots} onChange={(e) => setSlots(Number(e.target.value))}>{[1, 2, 3, 4, 5, 6].map((n) => <option key={n}>{n}</option>)}</select></Field>
          <div className="flex flex-col gap-1 text-[12.5px] text-ink-muted">{tx(text('Must include', 'Mora da sadrži'))}<ItemSlots patch={patch} items={locked} pool={pool} size={34} slots={Math.min(3, slots)} name={tx(text('Must include', 'Mora da sadrži'))} onChange={setLocked} /></div>
          <div className="flex flex-col gap-1 text-[12.5px] text-ink-muted">{tx(text('Leave out', 'Izostavi'))}<ItemSlots patch={patch} items={banned} pool={pool} size={34} slots={Math.min(6, banned.length + 1)} name={tx(text('Leave out', 'Izostavi'))} onChange={setBanned} /></div>
          <div className="flex flex-col gap-1.5 pb-1"><Toggle on={boots} onChange={setBoots} label={text('With boots', 'Sa čizmama')} /><Toggle on={partial} onChange={setPartial} label={text('Also items whose effect is not simulated', 'I itemi čiji se efekat ne simulira')} /></div>
        </div>
        <div className="flex items-center gap-3">
          {share === null ? <button type="button" className={primary} onClick={() => void run()}>{tx(text('Search', 'Traži'))}</button> : <button type="button" className={button} onClick={stop}>{tx(text('Stop', 'Zaustavi'))}</button>}
          {share !== null && <span className="h-1.5 w-48 overflow-hidden rounded-full bg-obsidian-raised" role="progressbar" aria-valuenow={Math.round(share * 100)} aria-valuemin={0} aria-valuemax={100}><span className="block h-full bg-brand-accent transition-[width]" style={{ width: `${share * 100}%` }} /></span>}
        </div>
        {broken && <Broken />}
        {out && (
          <div className="flex flex-col gap-2.5 border-t border-line pt-3.5" aria-live="polite">
            {changed(out.st, st, false) && <p className="text-[13px] text-status-warning-text">{tx(text('The setup has changed since this search. Search again for current numbers.', 'Podešavanja su promijenjena poslije ove pretrage. Traži ponovo za tačne brojeve.'))}</p>}
            {!out.r.options.length && <Empty>{tx(text('No legal build fits these limits. Raise the budget or remove an item.', 'Nijedan dozvoljen build ne staje u ova ograničenja. Povećaj budžet ili ukloni item.'))}</Empty>}
            {out.r.options.map((o, i) => (
              <div key={i} className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg bg-obsidian-raised px-4 py-3">
                <Icons patch={patch} items={o.items} size={34} />
                <div className="min-w-[240px] flex-1">
                  <p className="text-[13.5px] text-ink">{tx(o.reason)}</p>
                  <p className="num mt-0.5 text-[12.5px] text-ink-muted">DPS {fmt(o.metrics.dps)} · burst {fmt(o.metrics.burst)} · {tx(text('effective health', 'efektivni health'))} {fmt(o.metrics.ehp)} · {tx(text('kill', 'ubistvo'))} {secs(o.ttk)} · {fmt(o.metrics.cost)} gold</p>
                </div>
                <UseAs count={st.builds.length} onUse={(k) => onUse(k, o.items)} />
              </div>
            ))}
            {out.r.options.length > 0 && <p className="text-[12.5px] leading-snug text-ink-muted">{tx(text(`${fmt(out.r.evaluated)} of ${fmt(out.r.possible)} combinations were simulated. Weak items are dropped early, so a slightly better build may exist.`, `Simulirano je ${fmt(out.r.evaluated)} od ${fmt(out.r.possible)} kombinacija. Slabi itemi ispadaju rano, pa može postojati malo bolji build.`))}</p>}
          </div>
        )}
      </div>
    </Panel>
  );
}

export function Styles({ patch, st, rows, onUse }: ToolProps) {
  const tx = useText();
  const [busy, setBusy] = useState(false), [broken, setBroken] = useState(false);
  const [out, setOut] = useState<{ c: StyleComparison; st: LabState } | null>(null);
  const job = useRef(0);
  useEffect(() => () => { job.current++; }, []);
  const ready = rows[0]?.e != null && st.builds[0]!.items.length > 0;
  const run = async () => {
    const id = ++job.current;
    setBusy(true); setBroken(false);
    const c = await compareStyles(patch, withBuild(st.scenario, st.builds[0]!), { cancelled: () => job.current !== id }).catch((e: unknown) => { console.warn('[build lab]', e); return null; });
    if (job.current !== id) return;
    setBusy(false);
    if (!c) { setBroken(true); return; }
    setOut({ c, st });
  };
  return (
    <Panel title={text('Build A against other styles', 'Build A protiv drugih stilova')} note={text('For every style the best legal build is searched with the same number of items, for the same gold or less.', 'Za svaki stil traži se najbolji dozvoljen build sa istim brojem itema, za isti gold ili manje.')}>
      {!ready ? <Empty>{tx(text('Put a legal build in A first.', 'Prvo stavi dozvoljen build u A.'))}</Empty> : <button type="button" className={primary} disabled={busy} onClick={() => void run()}>{tx(busy ? text('Searching…', 'Tražim…') : text('Compare', 'Uporedi'))}</button>}
      {broken && <div className="mt-3"><Broken /></div>}
      {out && (
        <div className="mt-4 flex flex-col gap-2">
          {changed(out.st, st, true) && <p className="text-[13px] text-status-warning-text">{tx(text('The setup has changed since this comparison.', 'Podešavanja su promijenjena poslije ovog poređenja.'))}</p>}
          <Problems list={out.c.problems} />
          <div className="overflow-x-auto"><table className="w-full text-[13px]">
            <thead><tr className="text-right align-bottom text-[12.5px] text-ink-muted"><th className="py-1 text-left font-semibold">Build</th>{MATCHUPS.map((m) => <th key={m.id} className="max-w-[150px] px-3 py-1 font-semibold leading-snug">{tx(m.name)}</th>)}<th className="px-3 py-1 font-semibold">Gold</th><th /></tr></thead>
            <tbody>{out.c.rows.map((r) => (
              <tr key={r.style} className="border-t border-line">
                <th scope="row" className="py-2 pr-3 text-left"><span className="mb-1 block text-[13.5px] font-semibold text-ink">{tx(r.name)}</span><Icons patch={patch} items={r.items} /></th>
                {MATCHUPS.map((m) => {
                  const e = r.results[m.id];
                  const v = scoreIn(r, m.id);
                  const show = m.id !== 'duel' ? `${fmt(v)} DPS` : e.survival.diedAt !== null ? tx(text(`loses at ${e.survival.diedAt.toFixed(1)} s`, `gubi u ${e.survival.diedAt.toFixed(1)} s`)) : tx(e.result.B.diedAt !== null ? text(`wins with ${fmt((e.result.A.hpLeft / e.result.A.hpMax) * 100)}% health`, `dobija sa ${fmt((e.result.A.hpLeft / e.result.A.hpMax) * 100)}% healtha`) : text('no winner in time', 'bez pobjednika na vrijeme'));
                  return <td key={m.id} className={cx('num px-3 py-2 text-right', out.c.winners[m.id] === r.style ? 'font-bold text-status-success-text' : 'text-ink')}>{show}<span className="block text-[12px] font-normal text-ink-muted">{m.id === 'duel' ? '' : secs(e.ttk.expected)}</span></td>;
                })}
                <td className="num px-3 text-right text-ink">{fmt(r.cost)}</td>
                <td className="pl-3">{r.style !== 'preferred' && <UseAs count={st.builds.length} onUse={(k) => onUse(k, r.items)} />}</td>
              </tr>))}</tbody>
          </table></div>
        </div>
      )}
    </Panel>
  );
}

const store = new SimulationStore(appStorage);
const COLS: { k: keyof SavedNumbers; t: Text; show?: (v: number | null) => string; low?: boolean }[] = [
  { k: 'dps', t: text('DPS', 'DPS') }, { k: 'burst', t: text('Burst', 'Burst') }, { k: 'ttk', t: text('Time to kill', 'Vrijeme do ubistva'), show: secs, low: true },
  { k: 'hps', t: text('Healing/s', 'Liječenje/s') }, { k: 'ehpPhysical', t: text('EHP physical', 'EHP fizička') }, { k: 'ehpMagic', t: text('EHP magic', 'EHP magična') }, { k: 'cost', t: text('Gold', 'Gold'), low: true },
];
export function Saved({ patch, st, rows, onLoad }: ToolProps & { onLoad: (x: SavedSimulation) => void }) {
  const tx = useText();
  const [list, setList] = useState<SavedSimulation[] | null>(null);
  const [error, setError] = useState<Text | null>(null);
  const [name, setName] = useState('');
  const [which, setWhich] = useState('0');
  const [other, setOther] = useState<Record<string, string>>({});
  const [data, setData] = useState<Record<string, PatchData>>({});
  const FAIL = text('Saved simulations could not be read. Nothing was changed.', 'Sačuvane simulacije nisu mogle da se učitaju. Ništa nije promijenjeno.');
  useEffect(() => { store.list().then(setList, () => setError(FAIL)); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const ok = done(rows);
  const row = ok.find((r) => String(r.index) === which) ?? ok[0];
  const attempt = (p: Promise<SavedSimulation[]>) => p.then((l) => { setList(l); setError(null); return true; }, (e: unknown) => {
    setError(e instanceof Error && e.message === 'full' ? text('60 simulations are saved, which is the limit. Delete one first.', 'Sačuvano je 60 simulacija, što je granica. Prvo obriši jednu.') : text('This could not be saved.', 'Ovo nije moglo da se sačuva.'));
    return false;
  });
  const save = async () => { if (row && await attempt(store.save(makeSaved(name.trim() || `${patch.champions[st.scenario.attacker.champion]?.name}, build ${NAMES[row.index]}`, patch, withBuild(st.scenario, row.build), row.e, undefined, undefined, releaseOfPatch(patch.patch))))) setName(''); };
  const compare = (id: string, p: string) => {
    setOther((o) => ({ ...o, [id]: p }));
    if (p) loadPatch(p).then((d) => setData((o) => ({ ...o, [p]: d })), () => setError(text('This patch could not be loaded.', 'Ovaj patch nije mogao da se učita.')));
  };
  return (
    <Panel title={text('Saved simulations', 'Sačuvane simulacije')} note={text('Kept on this computer. Run an old one on another patch to see what changed.', 'Čuvaju se na ovom računaru. Pokreni staru na drugom patchu da vidiš šta se promijenilo.')}>
      <div className="flex flex-wrap items-end gap-3">
        {ok.length > 1 && <Field label={text('Build', 'Build')}><select className={input} value={String(row?.index ?? 0)} onChange={(e) => setWhich(e.target.value)}>{ok.map((r) => <option key={r.index} value={r.index}>{NAMES[r.index]}</option>)}</select></Field>}
        <Field label={text('Name', 'Naziv')} className="w-[260px]"><input className={input} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') void save(); }} /></Field>
        <button type="button" className={primary} disabled={!row} onClick={() => void save()}>{tx(text('Save simulation', 'Sačuvaj simulaciju'))}</button>
      </div>
      {error && <p role="alert" className="mt-3 text-[13px] text-status-danger-text">{tx(error)}</p>}
      {list && !list.length && <div className="mt-3"><Empty>{tx(text('Nothing saved yet.', 'Još ništa nije sačuvano.'))}</Empty></div>}
      <ul className="mt-4 flex flex-col gap-3">
        {list?.map((x) => {
          const p = other[x.id] ?? '';
          return (
            <li key={x.id} className="rounded-lg bg-obsidian-raised px-4 py-3">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="min-w-[180px]"><p className="text-[14px] font-semibold text-ink">{x.name}</p><p className="num text-[12.5px] text-ink-muted">Patch {x.patch} · {x.savedAt.slice(0, 10)} · {x.scenario.seconds} s · {tx(text('against', 'protiv'))} {patch.champions[x.scenario.enemy.champion]?.name ?? x.scenario.enemy.champion}</p></div>
                <Icons patch={patch} items={x.scenario.attacker.items} />
                <span className="ml-auto flex flex-wrap items-center gap-2.5">
                  <select aria-label={tx(text('Compare with a patch', 'Uporedi sa patchem'))} className={input} value={p} onChange={(e) => compare(x.id, e.target.value)}><option value="">{tx(text('Compare with a patch', 'Uporedi sa patchem'))}</option>{patches().map((n) => <option key={n} value={n}>Patch {n}</option>)}</select>
                  <button type="button" className={button} onClick={() => onLoad(x)}>{tx(text('Open', 'Otvori'))}</button>
                  <button type="button" className="text-[13px] text-ink-muted hover:text-status-danger-text" onClick={() => void attempt(store.remove(x.id))}>{tx(text('Delete', 'Obriši'))}</button>
                </span>
              </div>
              {staleBecause(x, releaseOfPatch(x.patch), correctionsOf(x.patch)) && <p className="mt-2 text-[12.5px] text-status-warning-text">{tx(text(`The data of patch ${x.patch} was corrected after this was saved, and the correction touches this fight. The saved numbers stay as they were. Open it to calculate again.`, `Podaci patcha ${x.patch} su ispravljeni nakon čuvanja, a ispravka se tiče ove borbe. Sačuvani brojevi ostaju kakvi su bili. Otvori je za novi proračun.`))}</p>}
              <SavedTable x={x} other={p ? data[p] ?? null : null} />
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
function SavedTable({ x, other }: { x: SavedSimulation; other: PatchData | null }) {
  const tx = useText();
  const now = useMemo(() => (other ? rerun(other, x) : null), [other, x]);
  return (
    <div className="mt-2.5 overflow-x-auto">
      <table className="w-full text-[13px]">
        <thead><tr className="text-right text-[12.5px] text-ink-muted"><th />{COLS.map((c) => <th key={c.k} className="px-2 py-1 font-semibold">{tx(c.t)}</th>)}</tr></thead>
        <tbody>
          <tr className="num text-right text-ink"><th scope="row" className="py-1 text-left font-medium text-ink-body">Patch {x.patch}</th>{COLS.map((c) => <td key={c.k} className="px-2">{(c.show ?? ((v) => fmt(v ?? 0)))(x.numbers[c.k])}</td>)}</tr>
          {other && now?.now && <tr className="num border-t border-line text-right text-ink"><th scope="row" className="py-1 text-left font-medium text-ink-body">Patch {other.patch}</th>{COLS.map((c) => {
            const a = x.numbers[c.k]; const b = now.now![c.k];
            const d = a !== null && b !== null && a > 0 ? b / a - 1 : 0;
            return <td key={c.k} className="px-2">{(c.show ?? ((v) => fmt(v ?? 0)))(b)}{Math.abs(d) >= 0.0005 && <span className={cx('ml-1 text-[12px]', (d > 0) !== !!c.low ? 'text-status-success-text' : 'text-status-danger-text')}>{d > 0 ? '+' : ''}{fmt(d * 100, 1)}%</span>}</td>;
          })}</tr>}
        </tbody>
      </table>
      {now && now.problems.length > 0 && <div className="mt-2"><Problems list={now.problems} /></div>}
      {now?.engineChanged && <p className="mt-2 text-[12.5px] text-status-warning-text">{tx(text('The simulator itself has changed since this was saved, so part of the difference may come from that.', 'Sam simulator je promijenjen od čuvanja, pa dio razlike može biti zbog toga.'))}</p>}
    </div>
  );
}

export function CoverageView({ patch }: { patch: PatchData }) {
  const tx = useText();
  const c = useMemo(() => coverage(patch), [patch]);
  const [show, setShow] = useState<Trust | 'all'>('all');
  const total = (n: CoverageCount) => n.verified + n.assumed + n.unsupported;
  const kinds: [Text, Mechanic[], CoverageCount][] = [[text('Champion abilities', 'Sposobnosti šampiona'), Object.values(c.champions).flat(), c.count.champions], [text('Items', 'Itemi'), c.items, c.count.items], [text('Runes', 'Rune'), c.runes, c.count.runes]];
  return (
    <Panel title={text(`What is simulated on patch ${patch.patch}`, `Šta se simulira na patchu ${patch.patch}`)} note={text(`Numbers come from the game files of version ${patch.gameVersion.split('+')[0]}. A mechanic whose description changes on a patch is switched off until it is checked again.`, `Brojevi dolaze iz fajlova igre, verzija ${patch.gameVersion.split('+')[0]}. Mehanika čiji se opis promijeni na patchu isključuje se dok se ponovo ne provjeri.`)}>
      <div className="grid grid-cols-1 gap-3 min-[900px]:grid-cols-3">
        {kinds.map(([t, , n], i) => <div key={i} className="rounded-lg bg-obsidian-raised px-4 py-3"><h3 className="text-[13px] font-semibold text-ink-body">{tx(t)}</h3><p className="num mt-1 text-[20px] font-extrabold text-ink">{n.verified + n.assumed}/{total(n)}</p><p className="text-[12.5px] text-ink-muted">{tx(text(`${n.verified} verified, ${n.assumed} with an assumption, ${n.unsupported} not simulated`, `${n.verified} provjereno, ${n.assumed} uz pretpostavku, ${n.unsupported} se ne simulira`))}</p></div>)}
      </div>
      <p className="mt-3 text-[13px] text-ink-body">{tx(text(`Champions with abilities: ${Object.keys(c.champions).map((x) => patch.champions[x]?.name).join(', ')}. All others fight with basic attacks only.`, `Šampioni sa sposobnostima: ${Object.keys(c.champions).map((x) => patch.champions[x]?.name).join(', ')}. Svi ostali se bore samo osnovnim napadima.`))}</p>
      <div className="mt-3"><Chips label={tx(text('Show', 'Prikaži'))} value={show} onPick={setShow} items={[{ id: 'all', label: tx(text('All', 'Sve')) }, { id: 'verified', label: tx(text('Verified', 'Provjereno')) }, { id: 'assumed', label: tx(text('With an assumption', 'Uz pretpostavku')) }, { id: 'unsupported', label: tx(text('Not simulated', 'Ne simulira se')) }]} /></div>
      {kinds.map(([t, list], i) => {
        const l = list.filter((m) => show === 'all' || m.trust === show).map((m) => ({ m, n: mechanicName(patch, m.id) })).sort((a, b) => a.n.localeCompare(b.n));
        if (!l.length) return null;
        return (
          <details key={i} className="mt-3" open={i === 0}>
            <summary className="cursor-pointer text-[13.5px] font-semibold text-ink">{tx(t)} ({l.length})</summary>
            <ul className="mt-2 flex flex-col">{l.map(({ m, n }) => <li key={m.id} className="grid grid-cols-[minmax(160px,240px)_150px_1fr] items-baseline gap-3 border-t border-line py-1.5 text-[13px] leading-snug"><span className="font-medium text-ink">{n}</span><TrustTag trust={m.trust} /><span className="text-ink-muted">{m.note && tx(m.note)}</span></li>)}</ul>
          </details>
        );
      })}
    </Panel>
  );
}
