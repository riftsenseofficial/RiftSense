import { useMemo, useState } from 'react';
import { RUNS, SHOP_ASSUMPTIONS, shopChance, shopProblem, simulateShop, text, type Runs, type ShopInput, type ShopSimResult, type Target } from '../../../intelligence/tft';
import { Empty, Panel, useText } from '../../lolcoach/shared';
import { button, Field, fmt, input, NumberInput, primary, Toggle, TrustTag } from '../../theory/parts';
import { Bars, cell, Notes, pct, range, Stat, Table, UnitPicker, UnitTag, type Lab } from './ui';

type Goal = 3 | 9;
interface Row extends Target { id: string }

export default function Shop({ lab: { set, rules } }: { lab: Lab }) {
  const tx = useText();
  const first = set.data.units.find((u) => u.cost === 4 && !u.unlock)!;
  const [unit, setUnit] = useState(first.id);
  const [v, setV] = useState({ level: 8, owned: 1, taken: 0, takenSameCost: 0, extraUnits: 0, budget: 50, want: 3 as Goal, freeShop: true });
  const u = set.unit(unit)!;
  const put = (p: Partial<typeof v>) => setV((o) => ({ ...o, ...p }));
  const per = rules.poolCopies.value[u.cost] ?? 0;
  const req: ShopInput = { ...v, cost: u.cost, owned: Math.min(v.owned, v.want - 1) };
  const problem = shopProblem(rules, req);
  const r = useMemo(() => (problem ? null : shopChance(rules, req)), [rules, JSON.stringify(req)]); // eslint-disable-line react-hooks/exhaustive-deps
  const levels = useMemo(() => (problem ? [] : Object.keys(rules.odds.value).map(Number).filter((l) => l >= 4 && l <= rules.maxLevel).map((level) => ({ level, odds: rules.odds.value[level]![u.cost - 1] ?? 0, x: shopChance(rules, { ...req, level }) }))), [rules, JSON.stringify(req)]); // eslint-disable-line react-hooks/exhaustive-deps
  const num = (label: ReturnType<typeof text>, k: 'level' | 'owned' | 'taken' | 'takenSameCost' | 'extraUnits' | 'budget', min: number, max: number) => <Field label={label}><NumberInput value={v[k]} min={min} max={max} onChange={(x) => put({ [k]: x ?? min })} /></Field>;
  return (
    <div className="flex flex-col gap-4">
      <Panel title={text('Chance to find a champion', 'Šansa da nađeš šampiona')} note={text('An exact calculation for an example you type. Nothing is read from your game.', 'Tačan račun za primjer koji upišeš. Ništa se ne čita iz tvoje igre.')}>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Field label={text('Champion', 'Šampion')}><UnitPicker set={set} value={unit} onPick={setUnit} label={text('Champion', 'Šampion')} /></Field>
          {num(text('Your level', 'Tvoj nivo'), 'level', 1, rules.maxLevel)}
          {num(text('Gold to spend', 'Zlato za trošenje'), 'budget', 0, 400)}
          <Field label={text('Goal', 'Cilj')}><select className={input} value={v.want} onChange={(e) => put({ want: Number(e.target.value) as Goal })}><option value={3}>★★ (3)</option><option value={9}>★★★ (9)</option></select></Field>
          {num(text('Copies you have', 'Kopije koje imaš'), 'owned', 0, 8)}
          {num(text('Copies others hold', 'Kopije kod drugih'), 'taken', 0, per)}
          {num(text(`Other ${u.cost}-costs out of the pool`, `Drugi od ${u.cost} van poola`), 'takenSameCost', 0, 200)}
          {num(text('Unlocked champions of this cost', 'Otključani šampioni te cijene'), 'extraUnits', 0, 10)}
        </div>
        <div className="mt-3"><Toggle on={v.freeShop} onChange={(freeShop) => put({ freeShop })} label={text('Count the shop that is already open', 'Računaj i shop koji je već otvoren')} /></div>
        {problem && <div className="mt-3"><Empty>{tx(problem)}</Empty></div>}
        {r && (
          <>
            <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat label={text('At least one more copy', 'Bar još jedna kopija')} value={pct(r.chance.any)} />
              <Stat label={text('Two stars', 'Dvije zvjezdice')} value={r.chance.two === null ? '–' : pct(r.chance.two)} />
              <Stat label={text('Three stars', 'Tri zvjezdice')} value={r.chance.three === null ? '–' : pct(r.chance.three)} note={v.want === 3 ? tx(text('Choose the goal of 9 copies', 'Izaberi cilj od 9 kopija')) : undefined} />
              <Stat label={text('Average until the goal', 'Prosjek do cilja')} value={r.expected ? `${fmt(r.expected.rerolls, 1)} ${tx(text("rerolls", "rerollova"))}` : tx(text('Not possible', 'Nije moguće'))} note={r.expected ? `${fmt(r.expected.gold)} ${tx(text('gold with no limit', 'zlata bez ograničenja'))}` : tx(text('Too few copies are left or the level is too low', 'Ostalo je premalo kopija ili je nivo prenizak'))} />
            </div>
            <div className="mt-4 grid gap-5 md:grid-cols-2">
              <div><p className="mb-2 text-[13px] font-semibold text-ink">{tx(text('New copies for this gold', 'Nove kopije za ovo zlato'))}</p><Bars label={tx(text('New copies', 'Nove kopije'))} rows={r.distribution.map((p, k) => ({ name: String(k), value: p, note: pct(p) }))} />
                <p className="num mt-2 text-[12.5px] text-ink-muted">{tx(text(`Pool: ${r.pool.copies} copies of ${u.name}, ${r.pool.tier} of all ${u.cost}-costs. Up to ${r.rerolls} rerolls. Average spent: ${fmt(r.spent, 1)} gold.`, `Pool: ${r.pool.copies} kopija ${u.name}, ${r.pool.tier} svih od ${u.cost}. Najviše ${r.rerolls} rerollova. U prosjeku potrošeno: ${fmt(r.spent, 1)} zlata.`))}</p></div>
              <div><p className="mb-2 text-[13px] font-semibold text-ink">{tx(text('The same gold at other levels', 'Isto zlato na drugim nivoima'))}</p>
                <Table label={tx(text('Chance by level', 'Šansa po nivou'))} head={[tx(text('Level', 'Nivo')), tx(text('Odds per slot', 'Šansa po slotu')), tx(text('One copy', 'Jedna kopija')), v.want === 3 ? '★★' : '★★★']}>{levels.map((l) => <tr key={l.level} className={l.level === v.level ? 'font-bold text-ink' : ''}><td className={cell}>{l.level}</td><td className={cell}>{l.odds}%</td><td className={cell}>{pct(l.x.chance.any)}</td><td className={cell}>{pct((v.want === 3 ? l.x.chance.two : l.x.chance.three) ?? 0)}</td></tr>)}</Table></div>
            </div>
          </>
        )}
      </Panel>
      <Simulation lab={{ set, rules }} level={v.level} />
      <Panel title={text('What this counts on', 'Na šta se račun oslanja')}>
        <div className="flex flex-col gap-2 text-[13px] leading-snug text-ink-body">
          {[{ n: text('Shop odds', 'Šanse u shopu'), s: rules.odds }, { n: text('Copies of each champion', 'Kopije svakog šampiona'), s: rules.poolCopies }, { n: text('Champions in the pool', 'Šampioni u poolu'), s: rules.poolUnits }].map(({ n, s }) => <p key={n.en}><strong>{tx(n)}</strong> · <TrustTag trust={s.trust} /> · {s.source}{s.note && `. ${tx(s.note)}`}</p>)}
          <ul className="list-disc pl-5">{SHOP_ASSUMPTIONS.map((a) => <li key={a.en}>{tx(a)}</li>)}</ul>
        </div>
      </Panel>
    </div>
  );
}

function Simulation({ lab: { set, rules }, level }: { lab: Lab; level: number }) {
  const tx = useText();
  const [rows, setRows] = useState<Row[]>([]);
  const [budget, setBudget] = useState(50), [runs, setRuns] = useState<Runs>(1000), [seed, setSeed] = useState(1);
  const [out, setOut] = useState<ShopSimResult | null>(null);
  const change = (f: () => void) => { f(); setOut(null); };
  const add = (id: string) => { const u = set.unit(id)!; if (rules.poolCopies.value[u.cost] && !rows.some((r) => r.id === id) && rows.length < 6) change(() => setRows([...rows, { id, name: u.name, cost: u.cost, owned: 0, taken: 0, want: 3 }])); };
  const edit = (n: number, p: Partial<Row>) => change(() => setRows(rows.map((r, i) => (i === n ? { ...r, ...p } : r))));
  return (
    <Panel title={text('Several champions at once', 'Više šampiona odjednom')} note={text(`A simulation at level ${level} with a fixed seed: the same numbers always give the same result.`, `Simulacija na nivou ${level} sa fiksnim seedom: isti brojevi uvijek daju isti rezultat.`)}>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Field label={text('Add a champion', 'Dodaj šampiona')}><UnitPicker set={set} value={null} onPick={add} label={text('Add a champion', 'Dodaj šampiona')} /></Field>
        <Field label={text('Gold to spend', 'Zlato za trošenje')}><NumberInput value={budget} min={0} max={400} onChange={(x) => change(() => setBudget(x ?? 0))} /></Field>
        <Field label={text('Runs', 'Broj simulacija')}><select className={input} value={runs} onChange={(e) => change(() => setRuns(Number(e.target.value) as Runs))}>{RUNS.map((r) => <option key={r} value={r}>{fmt(r)}</option>)}</select></Field>
        <Field label={text('Seed', 'Seed')}><NumberInput value={seed} min={0} max={999999} onChange={(x) => change(() => setSeed(x ?? 0))} /></Field>
      </div>
      {rows.length > 0 && (
        <div className="mt-3"><Table label={tx(text('Champions', 'Šampioni'))} head={[tx(text('Champion', 'Šampion')), tx(text('You have', 'Imaš')), tx(text('Others hold', 'Kod drugih')), tx(text('Goal', 'Cilj')), tx(text('Chance', 'Šansa')), tx(text('95% interval', '95% interval')), '']}>
          {rows.map((r, n) => <tr key={r.id}><td className={cell}><UnitTag set={set} id={r.id} /></td><td className={cell}><NumberInput className="w-20" label={`${r.name}: ${tx(text('You have', 'Imaš'))}`} value={r.owned} min={0} max={8} onChange={(x) => edit(n, { owned: x ?? 0 })} /></td><td className={cell}><NumberInput className="w-20" label={`${r.name}: ${tx(text('Others hold', 'Kod drugih'))}`} value={r.taken} min={0} max={30} onChange={(x) => edit(n, { taken: x ?? 0 })} /></td>
            <td className={cell}><select aria-label={`${r.name}: ${tx(text('Goal', 'Cilj'))}`} className={input} value={r.want} onChange={(e) => edit(n, { want: Number(e.target.value) })}><option value={1}>★</option><option value={3}>★★</option><option value={9}>★★★</option></select></td>
            <td className={cell}>{out ? <strong className="text-ink">{pct(out.targets[n]!.chance)}</strong> : '–'}</td><td className={cell}>{out ? range(out.targets[n]!.interval) : '–'}</td><td className={cell}><button type="button" className="text-ink-muted hover:text-ink" aria-label={`${r.name}: ${tx(text('remove', 'ukloni'))}`} onClick={() => change(() => setRows(rows.filter((_, i) => i !== n)))}>✕</button></td></tr>)}
        </Table></div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" className={primary} disabled={!rows.length} onClick={() => setOut(simulateShop(rules, { level, targets: rows.map(({ id: _, ...t }) => t), takenSameCost: {}, extraUnits: {}, budget, freeShop: false, seed, runs }))}>{tx(text('Simulate', 'Simuliraj'))}</button>
        {out && <button type="button" className={button} onClick={() => change(() => setSeed(seed + 1))}>{tx(text('Next seed', 'Sljedeći seed'))}</button>}
        {out && <p className="num text-[13px] text-ink-body">{tx(text(`Everything together: ${pct(out.all.chance)} (${range(out.all.interval)}). Average spent ${fmt(out.gold.mean, 1)} gold, ${fmt(out.rerolls.mean, 1)} rerolls.`, `Sve zajedno: ${pct(out.all.chance)} (${range(out.all.interval)}). U prosjeku ${fmt(out.gold.mean, 1)} zlata i ${fmt(out.rerolls.mean, 1)} rerollova.`))}</p>}
      </div>
      <div className="mt-2"><Notes title={text('How the simulation plays', 'Kako simulacija igra')} items={[text('It buys in the order of the list and stops when all goals are reached or the gold runs out.', 'Kupuje redom po listi i staje kad su svi ciljevi ispunjeni ili nestane zlata.'), text('The interval says how much the result could move because of chance alone with this number of runs.', 'Interval kaže koliko bi se rezultat mogao pomjeriti samo zbog slučajnosti uz ovaj broj simulacija.')]} /></div>
    </Panel>
  );
}
