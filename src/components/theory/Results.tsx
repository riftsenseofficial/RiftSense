import { useMemo, useState } from 'react';
import { goldEfficiency, itemMechanic, itemSpikes, levelSpikes, monteCarlo, runeMechanic, championMechanics, hasKit, text, type Evaluation, type Mechanic, type MonteCarlo, type PatchData, type Scenario, type Text } from '../../intelligence/theory';
import { cx } from '../../lib/cx';
import { Chips, Empty, Panel, useText } from '../lolcoach/shared';
import { Bars, button, COLORS, fmt, NAMES, TotalsChart, TrustTag } from './parts';
import { withBuild, type LabState, type Row } from './lab';

type Done = Row & { e: Evaluation };
export const secs = (v: number | null) => (v === null ? '60+ s' : `${v.toFixed(1)} s`);
export const done = (rows: Row[]) => rows.filter((r): r is Done => r.e !== null);

export function mechanicName(p: PatchData, id: string): string {
  const [kind, a, b] = id.split(':') as [string, string, string?];
  if (kind === 'item') return p.items[a]?.name ?? a;
  if (kind === 'rune') return p.runes[a]?.name ?? a;
  const kit = p.kits[a];
  const part = b === 'P' ? kit?.passive.name : kit?.slots[b as 'Q']?.name;
  return `${p.champions[a]?.name ?? a} ${b === 'P' ? '' : `${b} `}${part ?? ''}`.trim();
}
/** Everything in these builds that is not simulated or rests on an assumption. */
function Limits({ patch, st, rows }: { patch: PatchData; st: LabState; rows: Done[] }) {
  const tx = useText();
  const { attacker, enemy } = st.scenario;
  const champs = [...new Set([attacker.champion, enemy.champion])];
  const list = [...new Map<string, Mechanic>([
    ...champs.flatMap((c) => championMechanics(patch, c)),
    ...[...rows.flatMap((r) => r.build.items), ...enemy.items].map((i) => itemMechanic(patch, i)),
    ...[...rows.map((r) => r.build.runes), enemy.runes].flatMap((r) => (r ? [r.keystone, ...r.minors, ...r.secondaryMinors, ...r.shards] : [])).map((r) => runeMechanic(patch, r)),
    // A formula the data did not explain while the fight ran.
    ...rows.flatMap((r) => r.e.result.off).map((id): Mechanic => ({ id, trust: 'unsupported', note: text('Switched off: the data of this patch does not explain it.', 'Isključeno: podaci ovog patcha je ne objašnjavaju.') })),
  ].map((m) => [m.id, m])).values()].filter((m) => m.trust !== 'verified').sort((a, b) => (a.trust === b.trust ? 0 : a.trust === 'unsupported' ? -1 : 1));
  const bare = champs.filter((c) => !hasKit(c)).map((c) => patch.champions[c]?.name ?? c);
  // The engine uses 30% of the attack period when the game files give no wind-up.
  const noWindup = champs.filter((c) => patch.champions[c]?.windup === null).map((c) => patch.champions[c]!.name);
  if (!list.length && !bare.length && !noWindup.length) return null;
  const missing = list.filter((m) => m.trust === 'unsupported').length + bare.length;
  return (
    <details className="panel px-5 py-3.5" open={missing > 0}>
      <summary className="cursor-pointer text-[13.5px] font-semibold text-ink-body">
        {tx(text(`Limits of this simulation: ${missing} not simulated, ${list.length + bare.length + noWindup.length - missing} with an assumption`, `Granice ove simulacije: ${missing} se ne simulira, ${list.length + bare.length + noWindup.length - missing} uz pretpostavku`))}
      </summary>
      <ul className="mt-2.5 flex flex-col gap-1.5 text-[13px] leading-snug text-ink-body">
        {bare.map((n) => <li key={n}><span className="font-semibold text-ink">{n}.</span> {tx(text('Only basic attacks count: the abilities are not simulated.', 'Računaju se samo osnovni napadi: sposobnosti se ne simuliraju.'))}</li>)}
        {noWindup.map((n) => <li key={`w${n}`} className="flex items-baseline gap-2.5"><TrustTag trust="assumed" /><span><span className="font-semibold text-ink">{n}.</span> {tx(text('The game files give no attack wind-up, so 30% of the time between attacks is used.', 'Fajlovi igre ne daju pripremu napada, pa se koristi 30% vremena između napada.'))}</span></li>)}
        {list.map((m) => <li key={m.id} className="flex items-baseline gap-2.5"><TrustTag trust={m.trust} /><span><span className="font-semibold text-ink">{mechanicName(patch, m.id)}.</span> {m.note && tx(m.note)}</span></li>)}
      </ul>
    </details>
  );
}

interface Line { label: Text; hint?: Text; get: (e: Evaluation, r: Done) => number | null; show: (v: number | null, e: Evaluation) => string; low?: boolean; neutral?: boolean }
function Table({ patch, st, rows }: { patch: PatchData; st: LabState; rows: Done[] }) {
  const tx = useText();
  const n = (v: number | null) => (v === null ? '–' : fmt(v));
  const fights = st.scenario.enemyFights;
  const lines: Line[] = [
    { label: text('DPS', 'DPS'), get: (e) => e.dps, show: n },
    fights ? { label: text('Damage until the end of the fight', 'Šteta do kraja borbe'), get: (e) => e.damage.expected, show: n, neutral: true } : { label: text(`Damage in ${st.scenario.seconds} s`, `Šteta za ${st.scenario.seconds} s`), hint: text('Average critical strikes; in brackets without any and with every possible one.', 'Prosječni kritični udarci; u zagradi bez ijednog i sa svakim mogućim.'), get: (e) => e.damage.expected, show: (v, e) => `${n(v)} (${n(e.damage.min)}–${n(e.damage.max)})` },
    { label: text('Burst, first 3 s', 'Burst, prve 3 s'), get: (e) => e.burst, show: n },
    { label: text('Time to kill', 'Vrijeme do ubistva'), get: (e) => e.ttk.expected, show: (v, e) => (v !== null && e.ttk.fastest !== null ? `${secs(v)} (${e.ttk.fastest.toFixed(1)}–${e.ttk.slowest === null ? '60+' : e.ttk.slowest.toFixed(1)})` : secs(v)), low: true },
    { label: text('Effective damage', 'Efektivna šteta'), hint: text('Damage minus what the enemy healed and shielded.', 'Šteta umanjena za ono što je protivnik izliječio i blokirao shieldom.'), get: (e) => e.effective, show: n, neutral: fights },
    { label: text('Healing per second', 'Liječenje po sekundi'), get: (e) => e.hps, show: n },
    { label: text('Effective health, physical', 'Efektivni health, fizička'), get: (e) => e.survival.ehpPhysical, show: n },
    { label: text('Effective health, magic', 'Efektivni health, magična'), get: (e) => e.survival.ehpMagic, show: n },
    ...(fights ? [
      { label: text('Health left', 'Preostali health'), get: (e: Evaluation) => e.survival.hpLeft, show: (v: number | null, e: Evaluation) => (e.survival.diedAt === null ? n(v) : tx(text(`Died at ${e.survival.diedAt.toFixed(1)} s`, `Pao u ${e.survival.diedAt.toFixed(1)} s`))) },
      { label: text('Damage taken', 'Primljena šteta'), get: (e: Evaluation) => e.survival.damageTaken, show: n, low: true },
    ] : []),
    { label: text('Cost', 'Cijena'), get: (e) => e.cost, show: n, neutral: true },
    { label: text('DPS per 1000 gold', 'DPS na 1000 golda'), get: (e) => (e.cost ? (e.dps * 1000) / e.cost : null), show: n },
    { label: text('Stats for the gold', 'Statovi za gold'), hint: text('Price of the same stats as basic items, divided by the cost. Effects are not in it.', 'Cijena istih statova kroz osnovne iteme, podijeljena sa cijenom builda. Efekti nisu uračunati.'), get: (_e, r) => (r.build.items.length ? goldEfficiency(patch, r.build.items).ratio * 100 : null), show: (v) => (v === null ? '–' : `${fmt(v)}%`) },
  ];
  const best = (l: Line) => {
    if (rows.length < 2 || l.neutral) return -1;
    const v = rows.map((r) => l.get(r.e, r) ?? (l.low ? Infinity : -Infinity));
    const b = l.low ? Math.min(...v) : Math.max(...v);
    return Number.isFinite(b) && v.filter((x) => Math.abs(x - b) <= Math.abs(b) * 0.001).length === 1 ? v.indexOf(b) : -1;
  };
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[13.5px]">
        <thead><tr className="text-left text-[12.5px] text-ink-muted"><th className="py-1.5 pr-3 font-semibold" />{rows.map((r) => <th key={r.index} className="px-3 py-1.5 text-right font-semibold text-ink"><span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm" style={{ background: COLORS[r.index] }} />Build {NAMES[r.index]}</th>)}</tr></thead>
        <tbody>
          {lines.map((l, i) => {
            const b = best(l);
            return (
              <tr key={i} className="border-t border-line">
                <th scope="row" title={l.hint && tx(l.hint)} className="py-1.5 pr-3 text-left font-medium text-ink-body">{tx(l.label)}{l.hint && <span className="block text-[12px] font-normal leading-snug text-ink-muted">{tx(l.hint)}</span>}</th>
                {rows.map((r, k) => <td key={r.index} className={cx('num whitespace-nowrap px-3 py-1.5 text-right', k === b ? 'font-bold text-status-success-text' : 'text-ink')}>{l.show(l.get(r.e, r), r.e)}{k === b && <span className="sr-only"> ({tx(text('best', 'najbolje'))})</span>}</td>)}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const TYPES = [{ id: 'physical', t: text('physical', 'fizička') }, { id: 'magic', t: text('magic', 'magična') }, { id: 'true', t: text('true', 'true') }] as const;
function Breakdown({ rows }: { rows: Done[] }) {
  const tx = useText();
  const names = [...new Set(rows.flatMap((r) => Object.keys(r.e.result.A.byLabel)))].map((n) => ({ n, top: Math.max(...rows.map((r) => r.e.result.A.byLabel[n] ?? 0)) })).filter((x) => x.top >= 0.5).sort((a, b) => b.top - a.top);
  const max = names[0]?.top ?? 1;
  const label = (n: string) => (n === 'attack' ? tx(text('Basic attacks', 'Osnovni napadi')) : n);
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-2.5">
        {names.map(({ n }) => (
          <li key={n} className="grid grid-cols-[180px_1fr] items-center gap-3 text-[13px]">
            <span className="truncate text-ink-body" title={label(n)}>{label(n)}</span>
            <span className="flex flex-col gap-0.5">
              {rows.map((r) => { const v = r.e.result.A.byLabel[n] ?? 0; const total = r.e.result.A.damage || 1; return (
                <span key={r.index} className="flex items-center gap-2" title={`Build ${NAMES[r.index]}: ${fmt(v)} (${fmt((v / total) * 100)}%)`}>
                  <span className="h-2.5 rounded-r" style={{ width: `${(v / max) * 72}%`, background: COLORS[r.index] }} />
                  <span className="num whitespace-nowrap text-[12px] text-ink-muted">{fmt(v)} · {fmt((v / total) * 100)}%</span>
                </span>); })}
            </span>
          </li>
        ))}
      </ul>
      {rows.map((r) => <p key={r.index} className="num text-[12.5px] text-ink-muted">Build {NAMES[r.index]}: {TYPES.filter((t) => r.e.result.A.byType[t.id] > 0.5).map((t) => `${tx(t.t)} ${fmt((r.e.result.A.byType[t.id] / (r.e.result.A.damage || 1)) * 100)}%`).join(', ')}. {tx(text(`${r.e.result.A.attacks} attacks`, `${r.e.result.A.attacks} napada`))}.</p>)}
    </div>
  );
}

function Rolls({ patch, st, rows }: { patch: PatchData; st: LabState; rows: Done[] }) {
  const tx = useText();
  const [out, setOut] = useState<{ key: unknown; list: (MonteCarlo & { index: number })[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const run = () => {
    setBusy(true);
    // One frame for the button to show that it works.
    setTimeout(() => { setOut({ key: rows, list: rows.map((r) => ({ index: r.index, ...monteCarlo(patch, withBuild(st.scenario, r.build), 400, 1) })) }); setBusy(false); }, 30);
  };
  const list = out?.key === rows ? out.list : null;
  // In a real fight the damage is always the enemy's health: the time is what luck changes.
  const fights = st.scenario.enemyFights;
  const cell = (m: MonteCarlo) => (!fights ? [fmt(m.mean), `${fmt(m.p5)}–${fmt(m.p95)}`] : m.ttk ? [`${m.ttk.mean.toFixed(1)} s`, `${m.ttk.p5.toFixed(1)}–${m.ttk.p95.toFixed(1)} s`] : ['–', '–']);
  return (
    <Panel title={text('Luck with critical strikes', 'Sreća sa kritičnim udarcima')} note={text('The same fight 400 times with rolled critical strikes. The seed is fixed, so the answer repeats.', 'Ista borba 400 puta sa izvučenim kritičnim udarcima. Seed je fiksan, pa se odgovor ponavlja.')}>
      {!list ? <button type="button" className={button} disabled={busy} onClick={run}>{tx(busy ? text('Simulating…', 'Simuliram…') : text('Roll 400 fights', 'Odigraj 400 borbi'))}</button> : (
        <table className="w-full text-[13px]">
          <thead><tr className="text-right text-[12.5px] text-ink-muted"><th /><th className="px-2 py-1 font-semibold">{tx(fights ? text('Average kill time', 'Prosječno vrijeme ubistva') : text('Average damage', 'Prosječna šteta'))}</th><th className="px-2 py-1 font-semibold">{tx(text('9 of 10 fights', '9 od 10 borbi'))}</th><th className="px-2 py-1 font-semibold">{tx(text('Kills in time', 'Ubije na vrijeme'))}</th></tr></thead>
          <tbody>{list.map((m) => <tr key={m.index} className="num border-t border-line text-right text-ink"><th scope="row" className="py-1.5 text-left font-semibold">Build {NAMES[m.index]}</th>{cell(m).map((c, i) => <td key={i} className="px-2">{c}</td>)}<td className="px-2">{fmt(m.killRate * 100)}%</td></tr>)}</tbody>
        </table>
      )}
    </Panel>
  );
}

export function Results({ patch, st, rows }: { patch: PatchData; st: LabState; rows: Row[] }) {
  const tx = useText();
  const ok = done(rows);
  if (!ok.length) return <Panel title={text('Results', 'Rezultati')}><Empty>{tx(text('Fix the problems shown above to see results.', 'Ispravi probleme prikazane iznad da vidiš rezultate.'))}</Empty></Panel>;
  const line = (get: (e: Evaluation) => [number, number][]) => ok.map((r) => ({ name: NAMES[r.index]!, color: COLORS[r.index]!, points: get(r.e) }));
  const bars = (get: (e: Evaluation) => number | null) => ok.map((r) => ({ name: NAMES[r.index]!, color: COLORS[r.index]!, value: get(r.e) }));
  const heals = ok.some((r) => r.e.result.A.healing > 1);
  return (
    <div className="flex flex-col gap-4">
      <Panel title={text('Comparison', 'Poređenje')} note={st.scenario.enemyFights ? text('A real fight: it ends when one side dies.', 'Prava borba: završava se kada jedna strana padne.') : text('The enemy stands still. When it runs out of health it is replaced by the same one, so damage is not cut short.', 'Protivnik stoji. Kad ostane bez healtha zamijeni ga isti takav, pa se šteta ne prekida.')}>
        <Table patch={patch} st={st} rows={ok} />
      </Panel>
      <Limits patch={patch} st={st} rows={ok} />
      <div className="grid grid-cols-1 gap-4 min-[1000px]:grid-cols-2">
        <Panel title={text('Damage over time', 'Šteta kroz vrijeme')}><TotalsChart title={tx(text('Total damage', 'Ukupna šteta'))} seconds={st.scenario.seconds} lines={line((e) => e.result.A.damageCurve)} /></Panel>
        <Panel title={text('Healing over time', 'Liječenje kroz vrijeme')}>{heals ? <TotalsChart title={tx(text('Total healing', 'Ukupno liječenje'))} seconds={st.scenario.seconds} lines={line((e) => e.result.A.healCurve)} /> : <Empty>{tx(text('Nothing to heal in this fight. Turn on “The enemy fights back” to measure healing.', 'U ovoj borbi nema šta da se liječi. Uključi „Protivnik uzvraća“ da izmjeriš liječenje.'))}</Empty>}</Panel>
        <Panel title={text('Where the damage comes from', 'Odakle dolazi šteta')}><Breakdown rows={ok} /></Panel>
        <div className="flex flex-col gap-4">
          <Panel title={text('Kill time and survival', 'Vrijeme ubistva i preživljavanje')}>
            <div className="flex flex-col gap-4">
              <Bars title={tx(text('Time to kill (shorter is better)', 'Vrijeme do ubistva (kraće je bolje)'))} rows={bars((e) => e.ttk.expected)} digits={1} unit=" s" missing="60+ s" />
              <Bars title={tx(text('Effective health against physical damage', 'Efektivni health protiv fizičke štete'))} rows={bars((e) => e.survival.ehpPhysical)} />
              <Bars title={tx(text('Effective health against magic damage', 'Efektivni health protiv magične štete'))} rows={bars((e) => e.survival.ehpMagic)} />
              {st.scenario.enemyFights && <Bars title={tx(text('Health left at the end', 'Preostali health na kraju'))} rows={bars((e) => e.survival.hpLeft)} />}
            </div>
          </Panel>
          <Rolls patch={patch} st={st} rows={ok} />
        </div>
      </div>
      <Panel title={text('Damage by length of the fight', 'Šteta po trajanju borbe')}>
        <div className="overflow-x-auto"><table className="w-full text-[13.5px]">
          <thead><tr className="text-right text-[12.5px] text-ink-muted"><th />{ok[0]!.e.at.map((a) => <th key={a.t} className="px-3 py-1 font-semibold">{a.t} s</th>)}</tr></thead>
          <tbody>{ok.map((r) => <tr key={r.index} className="num border-t border-line text-right text-ink"><th scope="row" className="py-1.5 text-left font-semibold">Build {NAMES[r.index]}</th>{r.e.at.map((a) => <td key={a.t} className="px-3">{fmt(a.damage)}</td>)}</tr>)}</tbody>
        </table></div>
      </Panel>
    </div>
  );
}

export function Spikes({ patch, st, rows }: { patch: PatchData; st: LabState; rows: Row[] }) {
  const tx = useText();
  const ok = done(rows);
  const [pick, setPick] = useState('0');
  const row = ok.find((r) => String(r.index) === pick) ?? ok[0];
  const data = useMemo(() => { if (!row) return null; const s: Scenario = withBuild(st.scenario, row.build); return { items: itemSpikes(patch, s), levels: levelSpikes(patch, s) }; }, [patch, st.scenario, row]);
  if (!row || !data) return <Empty>{tx(text('Fix the problems shown above to see results.', 'Ispravi probleme prikazane iznad da vidiš rezultate.'))}</Empty>;
  const top = Math.max(...data.levels.map((l) => l.damage));
  const gain = (v: number) => `${v >= 0 ? '+' : ''}${fmt(v * 100)}%`;
  return (
    <div className="flex flex-col gap-4">
      <Chips label="Build" value={String(row.index)} onPick={setPick} items={ok.map((r) => ({ id: String(r.index), label: `Build ${NAMES[r.index]}` }))} />
      <div className="grid grid-cols-1 items-start gap-4 min-[1000px]:grid-cols-2">
        <Panel title={text('Item by item', 'Item po item')} note={text('Bought in the order of the slots, at the level set above. The enemy stands still.', 'Kupljeno redom kojim stoje mjesta, na levelu podešenom iznad. Protivnik stoji.')}>
          <table className="w-full text-[13px]">
            <thead><tr className="text-right text-[12.5px] text-ink-muted"><th /><th className="px-2 py-1 font-semibold">Gold</th><th className="px-2 py-1 font-semibold">DPS</th><th className="px-2 py-1 font-semibold">{tx(text('Growth', 'Rast'))}</th><th className="px-2 py-1 font-semibold">{tx(text('Per 1000 gold', 'Na 1000 golda'))}</th></tr></thead>
            <tbody>{data.items.map((s, i) => <tr key={i} className="num border-t border-line text-right text-ink"><th scope="row" className="py-1.5 text-left font-medium text-ink-body">{s.label || tx(text('No items', 'Bez itema'))}</th><td className="px-2">{fmt(s.cost)}</td><td className="px-2">{fmt(s.damage)}</td><td className="px-2">{i ? gain(s.gain) : ''}</td><td className="px-2">{s.per1000Gold === null ? '' : `+${fmt(s.per1000Gold)}`}</td></tr>)}</tbody>
          </table>
        </Panel>
        <Panel title={text('Level by level', 'Level po level')} note={text(`With all ${row.build.items.length} items, against an enemy of the same level that stands still.`, `Sa svih ${row.build.items.length} itema, protiv protivnika istog levela koji stoji.`)}>
          <ul className="flex flex-col gap-1">{data.levels.map((l) => <li key={l.level} className="flex items-center gap-2.5 text-[12.5px]" title={`${l.level}: ${fmt(l.damage)} DPS`}><span className="num w-5 text-right text-ink-muted">{l.level}</span><span className="h-2.5 flex-1"><span className="block h-2.5 rounded-r" style={{ width: `${(l.damage / top) * 100}%`, background: COLORS[row.index] }} /></span><span className="num w-12 text-right text-ink">{fmt(l.damage)}</span><span className={cx('num w-12 text-right', l.gain >= 0.12 ? 'font-bold text-status-success-text' : 'text-ink-muted')}>{l.level > 1 ? gain(l.gain) : ''}</span></li>)}</ul>
        </Panel>
      </div>
    </div>
  );
}
