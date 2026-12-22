import { useMemo, useState } from 'react';
import { boardValue, costToLevel, lossDamage, parseRound, planFor, project, STRATEGIES, text, type Strategy, type StrategyKind, type Text } from '../../../intelligence/tft';
import { Empty, Panel, useText } from '../../lolcoach/shared';
import { button, Field, fmt, input, NumberInput, primary, TrustTag } from '../../theory/parts';
import { cell, Stat, Table, useSaved, type Lab } from './ui';

export const STYLE_NAMES: Record<StrategyKind, Text> = {
  standard: text('Standard leveling', 'Standardno levelovanje'), fast8: text('Fast 8', 'Fast 8'), fast9: text('Fast 9', 'Fast 9'), slow_roll: text('Slow roll', 'Slow roll'), reroll: text('Reroll', 'Reroll'), economy: text('Economy', 'Ekonomija'), tempo: text('Tempo', 'Tempo'),
};
const KINDS = Object.keys(STRATEGIES) as StrategyKind[];
const RESULTS: { id: string; t: Text; r: ('win' | 'loss')[] }[] = [
  { id: 'mixed', t: text('Win, loss, win, loss…', 'Pobjeda, poraz, pobjeda, poraz…'), r: Array.from({ length: 60 }, (_, i) => (i % 2 ? 'loss' : 'win') as 'win' | 'loss') },
  { id: 'win', t: text('Every round won', 'Sve runde dobijene'), r: ['win'] }, { id: 'loss', t: text('Every round lost', 'Sve runde izgubljene'), r: ['loss'] },
  { id: 'lossthenwin', t: text('Stages 2 and 3 lost, then won', 'Stage 2 i 3 izgubljeni, pa pobjede'), r: [...Array<'loss'>(14).fill('loss'), 'win'] },
];

export default function Economy({ lab: { set, rules } }: { lab: Lab }) {
  const tx = useText(), saved = useSaved();
  const [kind, setKind] = useState<StrategyKind>('standard');
  const [start, setStart] = useState({ round: '2-1', gold: 10, level: 3, xp: 2 }), [until, setUntil] = useState('5-1');
  const [results, setResults] = useState('mixed'), [unitGold, setUnitGold] = useState(3), [enemyLeft, setEnemyLeft] = useState(3);
  const plan = (k: StrategyKind): Strategy => (saved.file && planFor(saved.file, set.set, set.data.patch, k)?.strategy) || STRATEGIES[k];
  const ok = parseRound(start.round) && parseRound(until);
  const rows = useMemo(() => {
    if (!ok) return null;
    try { return KINDS.map((k) => ({ k, p: project(rules, plan(k), { start, until, results: RESULTS.find((r) => r.id === results)!.r, unitGold, enemyLeft }) })); } catch { return null; }
  }, [rules, saved.file, start, until, results, unitGold, enemyLeft]); // eslint-disable-line react-hooks/exhaustive-deps
  const now = rows?.find((r) => r.k === kind)!.p;
  return (
    <div className="flex flex-col gap-4">
      <Panel title={text('Compare strategies', 'Uporedi strategije')} note={text('The same start and the same results of the fights for every plan. It compares plans; it does not predict a match.', 'Isti početak i isti rezultati borbi za svaki plan. Poredi planove, ne predviđa meč.')}>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
          <Field label={text('From round', 'Od runde')}><input className={input} value={start.round} onChange={(e) => setStart({ ...start, round: e.target.value })} aria-invalid={!parseRound(start.round)} /></Field>
          <Field label={text('To round', 'Do runde')}><input className={input} value={until} onChange={(e) => setUntil(e.target.value)} aria-invalid={!parseRound(until)} /></Field>
          <Field label={text('Gold', 'Zlato')}><NumberInput value={start.gold} min={0} max={200} onChange={(x) => setStart({ ...start, gold: x ?? 0 })} /></Field>
          <Field label={text('Level', 'Nivo')}><NumberInput value={start.level} min={1} max={rules.maxLevel} onChange={(x) => setStart({ ...start, level: x ?? 1 })} /></Field>
          <Field label={text('XP', 'XP')}><NumberInput value={start.xp} min={0} max={80} onChange={(x) => setStart({ ...start, xp: x ?? 0 })} /></Field>
          <Field label={text('Units per round (gold)', 'Uniti po rundi (zlato)')}><NumberInput value={unitGold} min={0} max={50} onChange={(x) => setUnitGold(x ?? 0)} /></Field>
          <Field label={text('Enemies left on a loss', 'Protivnika ostane na poraz')}><NumberInput value={enemyLeft} min={0} max={12} onChange={(x) => setEnemyLeft(x ?? 0)} /></Field>
          <Field label={text('Results', 'Rezultati')}><select className={input} value={results} onChange={(e) => setResults(e.target.value)}>{RESULTS.map((r) => <option key={r.id} value={r.id}>{tx(r.t)}</option>)}</select></Field>
        </div>
        {!rows && <div className="mt-3"><Empty>{tx(text('Write rounds like 2-1, with the end after the start.', 'Piši runde kao 2-1, s krajem poslije početka.'))}</Empty></div>}
        {rows && <div className="mt-4"><Table label={tx(text('Strategies', 'Strategije'))} head={[tx(text('Plan', 'Plan')), tx(text('Level 7', 'Nivo 7')), tx(text('Level 8', 'Nivo 8')), tx(text('Level 9', 'Nivo 9')), tx(text('Rerolls', 'Rerollovi')), tx(text('Interest', 'Kamata')), tx(text('Gold at the end', 'Zlato na kraju')), tx(text('Health', 'Health'))]}>
          {rows.map(({ k, p }) => { const e = p.rows[p.rows.length - 1]!; return <tr key={k} className={k === kind ? 'bg-brand-primary/15 font-semibold text-ink' : ''}><td className={cell}><button type="button" aria-pressed={k === kind} className="text-left font-semibold text-brand-soft hover:underline" onClick={() => setKind(k)}>{tx(STYLE_NAMES[k])}{saved.file && planFor(saved.file, set.set, set.data.patch, k) ? ` (${tx(text('yours', 'tvoj'))})` : ''}</button></td>{[7, 8, 9].map((l) => <td key={l} className={cell}>{p.reached[l] ?? '–'}</td>)}<td className={cell}>{p.rerolls}</td><td className={cell}>{p.interest}</td><td className={cell}>{e.endGold}</td><td className={cell}>{e.health}</td></tr>; })}
        </Table></div>}
      </Panel>
      {now && <Panel title={text(`${STYLE_NAMES[kind].en}, round by round`, `${STYLE_NAMES[kind].sr}, runda po runda`)}>
        <Table label={tx(STYLE_NAMES[kind])} head={[tx(text('Round', 'Runda')), tx(text('Gold', 'Zlato')), 'XP', tx(text('Rerolls', 'Rerollovi')), tx(text('Units', 'Uniti')), tx(text('Kept', 'Ostaje')), tx(text('Level', 'Nivo')), tx(text('Income: base + interest + streak + win', 'Prihod: osnova + kamata + niz + pobjeda')), tx(text('Health', 'Health'))]}>
          {now.rows.map((r) => <tr key={r.round}><td className={cell}>{r.round}</td><td className={cell}>{r.startGold}</td><td className={cell}>{r.xpGold || '–'}</td><td className={cell}>{r.rollGold ? `${r.rollGold} (${r.rerolls})` : '–'}</td><td className={cell}>{r.unitGold || '–'}</td><td className={cell}>{r.endGold}</td><td className={cell}>{r.level}{r.xpToNext ? ` (${r.xp}/${r.xpToNext})` : ''}</td><td className={cell}>{r.income.total} = {r.income.base} + {r.income.interest} + {r.income.streak} + {r.income.win}</td><td className={cell}>{r.health}</td></tr>)}
        </Table>
      </Panel>}
      <PlanEditor key={`${kind}-${saved.file ? 1 : 0}`} lab={{ set, rules }} plan={plan(kind)} saved={saved} />
      <Calculators lab={{ set, rules }} />
    </div>
  );
}

function PlanEditor({ lab: { set, rules }, plan, saved }: { lab: Lab; plan: Strategy; saved: ReturnType<typeof useSaved> }) {
  const tx = useText();
  const [p, setP] = useState<Strategy>(() => structuredClone(plan));
  const own = saved.file && planFor(saved.file, set.set, set.data.patch, p.kind);
  const valid = p.levels.every((l) => parseRound(l.at)) && p.rolls.every((r) => parseRound(r.from) && (r.to === null || parseRound(r.to)));
  return (
    <Panel title={text(`Change the plan: ${STYLE_NAMES[p.kind].en}`, `Promijeni plan: ${STYLE_NAMES[p.kind].sr}`)} note={text(`Saved for set ${set.set}, patch ${set.data.patch} only. The starting values are common timings, not measured for this patch.`, `Čuva se samo za set ${set.set}, patch ${set.data.patch}. Početne vrijednosti su uobičajeni tajminzi, nijesu mjereni za ovaj patch.`)}>
      <div className="flex flex-wrap items-end gap-3">
        {p.levels.map((l, n) => <Field key={n} label={text(`Level ${l.level} at`, `Nivo ${l.level} na`)}><input className={`${input} w-20`} value={l.at} aria-invalid={!parseRound(l.at)} onChange={(e) => setP({ ...p, levels: p.levels.map((x, i) => (i === n ? { ...x, at: e.target.value } : x)) })} /></Field>)}
        {p.levels.length > 1 && <button type="button" className={button} onClick={() => setP({ ...p, levels: p.levels.slice(0, -1) })}>{tx(text('Remove last level', 'Ukloni zadnji nivo'))}</button>}
        {(p.levels[p.levels.length - 1]?.level ?? 3) < rules.maxLevel && <button type="button" className={button} onClick={() => setP({ ...p, levels: [...p.levels, { level: (p.levels[p.levels.length - 1]?.level ?? 3) + 1, at: p.levels[p.levels.length - 1]?.at ?? '2-1' }] })}>{tx(text('Add a level', 'Dodaj nivo'))}</button>}
      </div>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <Field label={text('Never below for early levels', 'Ne ispod za rane nivoe')}><NumberInput className="w-24" value={p.floor} min={0} max={100} onChange={(x) => setP({ ...p, floor: x ?? 0 })} /></Field>
        {p.rolls.map((r, n) => <div key={n} className="flex items-end gap-2"><Field label={text('Roll from', 'Roll od')}><input className={`${input} w-20`} value={r.from} aria-invalid={!parseRound(r.from)} onChange={(e) => setP({ ...p, rolls: p.rolls.map((x, i) => (i === n ? { ...x, from: e.target.value } : x)) })} /></Field><Field label={text('down to gold', 'do zlata')}><NumberInput className="w-20" value={r.keep} min={0} max={100} onChange={(x) => setP({ ...p, rolls: p.rolls.map((y, i) => (i === n ? { ...y, keep: x ?? 0 } : y)) })} /></Field></div>)}
        <button type="button" className={primary} disabled={!valid} onClick={() => void saved.run((s) => s.savePlan({ set: set.set, patch: set.data.patch, strategy: p }))}>{tx(text('Save plan', 'Sačuvaj plan'))}</button>
        {own && <button type="button" className={button} onClick={() => void saved.run((s) => s.removePlan(set.set, set.data.patch, p.kind)).then((ok) => { if (ok) setP(structuredClone(STRATEGIES[p.kind])); })}>{tx(text('Back to the default', 'Vrati početni'))}</button>}
      </div>
      {saved.error && <p role="alert" className="mt-2 text-[13px] text-status-danger-text">{tx(saved.error)}</p>}
    </Panel>
  );
}

function Calculators({ lab: { rules } }: { lab: Lab }) {
  const tx = useText();
  const [l, setL] = useState({ level: 6, xp: 0, to: 8 }), [team, setTeam] = useState<Record<string, number>>({ '4-2': 1, '1-2': 2 }), [loss, setLoss] = useState({ stage: 4, left: 3 });
  const c = costToLevel(rules, l, Math.min(l.to, rules.maxLevel)), v = boardValue(Object.entries(team).flatMap(([k, n]) => { const [cost, stars] = k.split('-').map(Number); return Array.from({ length: n }, () => ({ cost: cost!, stars: stars! })); })), d = lossDamage(rules, loss.stage, loss.left);
  return (
    <Panel title={text('Calculators', 'Kalkulatori')}>
      <div className="grid gap-5 lg:grid-cols-3">
        <div className="flex flex-col gap-3"><p className="text-[13px] font-semibold text-ink">{tx(text('Cost of a level', 'Cijena nivoa'))}</p>
          <div className="grid grid-cols-3 gap-2"><Field label={text('Level', 'Nivo')}><NumberInput value={l.level} min={1} max={rules.maxLevel} onChange={(x) => setL({ ...l, level: x ?? 1 })} /></Field><Field label={text('XP', 'XP')}><NumberInput value={l.xp} min={0} max={80} onChange={(x) => setL({ ...l, xp: x ?? 0 })} /></Field><Field label={text('To level', 'Do nivoa')}><NumberInput value={l.to} min={2} max={rules.maxLevel} onChange={(x) => setL({ ...l, to: x ?? 2 })} /></Field></div>
          {c && <Stat label={text('Gold for XP', 'Zlato za XP')} value={fmt(c.gold)} note={tx(text(`${c.xp} XP in ${c.buys} purchases`, `${c.xp} XP u ${c.buys} kupovina`))} />}</div>
        <div className="flex flex-col gap-3"><p className="text-[13px] font-semibold text-ink">{tx(text('Value of a board', 'Vrijednost table'))}</p>
          <table className="num text-[13px]"><thead><tr className="text-ink-muted"><th className="text-left font-semibold">{tx(text('Cost', 'Cijena'))}</th>{[1, 2, 3].map((s) => <th key={s} className="font-semibold">{'★'.repeat(s)}</th>)}</tr></thead><tbody>{[1, 2, 3, 4, 5].map((cost) => <tr key={cost}><td className="text-ink-muted">{cost}</td>{[1, 2, 3].map((s) => { const k = `${cost}-${s}`; return <td key={s} className="p-0.5"><NumberInput label={`${tx(text('Cost', 'Cijena'))} ${cost}, ${s}★`} value={team[k] ?? 0} min={0} max={12} onChange={(x) => setTeam({ ...team, [k]: x ?? 0 })} /></td>; })}</tr>)}</tbody></table>
          <Stat label={text('Gold spent', 'Uloženo zlato')} value={fmt(v.cost)} note={tx(text(`${v.sell} back when sold, ${v.lostBySelling} lost`, `${v.sell} nazad pri prodaji, ${v.lostBySelling} izgubljeno`))} /></div>
        <div className="flex flex-col gap-3"><p className="text-[13px] font-semibold text-ink">{tx(text('Health for a lost round', 'Health za izgubljenu rundu'))}</p>
          <div className="grid grid-cols-2 gap-2"><Field label={text('Stage', 'Stage')}><NumberInput value={loss.stage} min={1} max={8} onChange={(x) => setLoss({ ...loss, stage: x ?? 1 })} /></Field><Field label={text('Enemy units left', 'Preostalih protivnika')}><NumberInput value={loss.left} min={0} max={14} onChange={(x) => setLoss({ ...loss, left: x ?? 0 })} /></Field></div>
          <Stat label={text('Health lost', 'Izgubljen health')} value={d ?? '–'} />
          <div className="flex flex-col gap-1 text-[12.5px] leading-snug text-ink-muted">{[{ n: 'XP', s: rules.xpToNext }, { n: tx(text('Damage by stage', 'Šteta po stage-u')), s: rules.stageDamage }, { n: tx(text('Streaks', 'Nizovi')), s: rules.streak }].map(({ n, s }) => <p key={n}>{n} · <TrustTag trust={s.trust} /> · {s.source}{s.note && `. ${tx(s.note)}`}</p>)}</div></div>
      </div>
    </Panel>
  );
}
