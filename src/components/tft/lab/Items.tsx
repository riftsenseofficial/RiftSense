import { useMemo, useState } from 'react';
import { alternatives, effectOf, itemFit, itemStats, loadoutProblems, ROLE_NAMES, sheet, STAT_NAMES, TAG_NAMES, text, type Fit, type ItemData, type ItemKind, type Sheet, type StatKey, type Text } from '../../../intelligence/tft';
import { Chips, Empty, Panel, useText } from '../../lolcoach/shared';
import { Field, fmt, input, TrustTag } from '../../theory/parts';
import { cell, ItemSlots, ItemTag, pct, Pic, Table, UnitPicker, useIcons, type Lab } from './ui';

const KINDS: { id: ItemKind; t: Text }[] = [{ id: 'completed', t: text('Completed', 'Gotovi') }, { id: 'component', t: text('Components', 'Komponente') }, { id: 'emblem', t: text('Emblems', 'Emblemi') }, { id: 'radiant', t: text('Radiant', 'Radiant') }, { id: 'artifact', t: text('Artifacts', 'Artefakti') }, { id: 'support', t: text('Support', 'Support') }];
const FIT: Record<Fit['fit'], { t: Text; c: string }> = { recommended: { t: text('Fits', 'Odgovara'), c: 'text-status-success-text' }, works: { t: text('Usable', 'Upotrebljiv'), c: 'text-ink-body' }, weak: { t: text('Weak fit', 'Slabo odgovara'), c: 'text-status-warning-text' } };
const statText = (i: ItemData, tx: (t: Text) => string) => (Object.entries(itemStats(i)) as [StatKey, number][]).map(([k, v]) => `+${STAT_NAMES[k].pct ? pct(v, Math.round(v * 1000) % 10 ? 1 : 0) : fmt(v)} ${tx(STAT_NAMES[k].name)}`).join(', ');
const SHEET: { k: keyof Sheet; t: Text; f: (x: number) => string }[] = [
  { k: 'hp', t: text('Health', 'Health'), f: fmt }, { k: 'ad', t: text('Attack Damage', 'Attack Damage'), f: (x) => fmt(x, 1) }, { k: 'ap', t: text('Ability Power', 'Ability Power'), f: fmt }, { k: 'as', t: text('Attack Speed', 'Attack Speed'), f: (x) => fmt(x, 2) },
  { k: 'armor', t: text('Armor', 'Armor'), f: fmt }, { k: 'mr', t: text('Magic Resist', 'Magic Resist'), f: fmt }, { k: 'crit', t: text('Crit Chance', 'Crit Chance'), f: (x) => pct(x, 0) }, { k: 'dps', t: text('Attack damage per second', 'Šteta napada u sekundi'), f: fmt },
  { k: 'ehpPhysical', t: text('Health against physical', 'Health protiv fizičke štete'), f: fmt }, { k: 'ehpMagic', t: text('Health against magic', 'Health protiv magične štete'), f: fmt },
];

export default function Items({ lab: { set } }: { lab: Lab }) {
  const tx = useText(), icons = useIcons(set);
  const [unit, setUnit] = useState(() => (set.data.units.find((u) => u.name === 'Karma' || u.name === 'Ahri') ?? set.data.units[0]!).id);
  const [stars, setStars] = useState(2), [items, setItems] = useState<string[]>([]), [role, setRole] = useState<string | null>(null);
  const [kind, setKind] = useState<ItemKind>('completed'), [q, setQ] = useState(''), [open, setOpen] = useState<string | null>(null);
  const u = set.unit(unit)!, r = u.role ?? role, base = sheet(set, u, stars, []), now = sheet(set, u, stars, items), problems = loadoutProblems(set, u, items);
  const order = { recommended: 0, works: 1, weak: 2 };
  const list = useMemo(() => set.data.items.filter((i) => i.kind === kind && i.name.toLowerCase().includes(q.trim().toLowerCase())).map((i) => ({ i, fit: itemFit(set, u, i, r) })).sort((a, b) => order[a.fit.fit] - order[b.fit.fit] || a.i.name.localeCompare(b.i.name)), [set, kind, q, u, r]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="flex flex-col gap-4">
      <Panel title={text('Champion with items', 'Šampion sa itemima')} note={text('Numbers at the start of a fight, without traits.', 'Brojevi na početku borbe, bez traitova.')}>
        <div className="flex flex-wrap items-end gap-3">
          <Field className="w-64" label={text('Champion', 'Šampion')}><UnitPicker set={set} value={unit} onPick={setUnit} label={text('Champion', 'Šampion')} /></Field>
          <Field label={text('Stars', 'Zvjezdice')}><select className={input} value={stars} onChange={(e) => setStars(Number(e.target.value))}>{[1, 2, 3].map((s) => <option key={s} value={s}>{'★'.repeat(s)}</option>)}</select></Field>
          <div className="flex flex-col gap-1 text-[12.5px] text-ink-muted">{tx(text('Items', 'Itemi'))}<ItemSlots set={set} items={items} onChange={setItems} /></div>
          {!u.role && <Field label={text('Role (not public for this set)', 'Uloga (nije javna za ovaj set)')}><select className={input} value={role ?? ''} onChange={(e) => setRole(e.target.value || null)}><option value="">{tx(text('Choose', 'Izaberi'))}</option>{Object.keys(set.data.roleItems).filter((k) => ROLE_NAMES[k]).map((k) => <option key={k} value={k}>{tx(ROLE_NAMES[k]!)}</option>)}</select></Field>}
          {u.role && ROLE_NAMES[u.role] && <p className="pb-2 text-[13px] text-ink-muted">{tx(text('Role', 'Uloga'))}: <span className="text-ink">{tx(ROLE_NAMES[u.role]!)}</span></p>}
        </div>
        {problems.map((p, n) => <p key={n} role="alert" className="mt-2 text-[13px] text-status-danger-text">{set.item(p.item)?.name ?? p.item}: {tx(p.reason)}</p>)}
        {u.ability && <p className="mt-3 text-[13px] leading-snug text-ink-body"><strong className="text-ink">{u.ability.name}</strong> · {tx(text('scales with', 'raste sa'))} {u.ability.scales.join(', ') || '–'}</p>}
        {base && now ? <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">{SHEET.map(({ k, t, f }) => <div key={k} className="rounded-lg bg-obsidian-raised px-3 py-2"><p className="text-[12px] text-ink-muted">{tx(t)}</p><p className="num text-[17px] font-bold text-ink">{f(now[k])}{Math.abs(now[k] - base[k]) > 1e-9 && <span className="ml-1.5 text-[12px] font-semibold text-status-success-text">{tx(text('was', 'bilo'))} {f(base[k])}</span>}</p></div>)}</div>
          : <div className="mt-3"><Empty>{tx(text('Champion stats of this set are not public yet, so only the items are shown. Set 17 has all numbers.', 'Brojevi šampiona u ovom setu još nijesu javni, pa se prikazuju samo itemi. Set 17 ima sve brojeve.'))}</Empty></div>}
      </Panel>
      <Panel title={text(`Items for ${u.name}`, `Itemi za ${u.name}`)} note={text("Fit comes from Riot's item list for the role and from what the ability scales with. No win rates.", 'Procjena dolazi iz Riotove liste itema za ulogu i iz toga sa čim sposobnost raste. Bez win rate-a.')}>
        <div className="flex flex-wrap items-center gap-3"><Chips label={tx(text('Kind of item', 'Vrsta itema'))} items={KINDS.filter((k) => set.data.items.some((i) => i.kind === k.id)).map((k) => ({ id: k.id, label: tx(k.t) }))} value={kind} onPick={setKind} /><input className={`${input} w-48`} value={q} onChange={(e) => setQ(e.target.value)} placeholder={tx(text('Search items', 'Traži iteme'))} aria-label={tx(text('Search items', 'Traži iteme'))} /></div>
        <div className="mt-3"><Table label={tx(text('Items', 'Itemi'))} head={[tx(text('Item', 'Item')), tx(text('Made from', 'Pravi se od')), tx(text('Stats', 'Brojevi')), tx(text('Fit', 'Procjena')), tx(text('In fights', 'U borbama'))]}>
          {list.map(({ i, fit }) => { const e = effectOf(i), alt = open === i.id ? alternatives(set, u, i.id, r) : []; return [
            <tr key={i.id}><td className={cell}><button type="button" aria-expanded={open === i.id} onClick={() => setOpen(open === i.id ? null : i.id)} className="flex items-center gap-2 text-left font-semibold text-ink hover:text-brand-soft"><Pic src={icons.item(i.id)} name={i.name} size={28} />{i.name}</button></td>
              <td className={cell}><span className="flex gap-1">{i.recipe?.map((c, n) => <ItemTag key={n} set={set} id={c} name={false} />) ?? '–'}</span></td><td className={cell}>{statText(i, tx) || '–'}</td><td className={cell}><span className={`font-semibold ${FIT[fit.fit].c}`}>{tx(FIT[fit.fit].t)}</span></td><td className={cell}><TrustTag trust={e?.trust ?? 'unsupported'} /></td></tr>,
            open === i.id && <tr key={`${i.id}-more`} className="!border-t-0"><td colSpan={5} className="px-2.5 pb-3 text-[13px] leading-snug"><div className="flex flex-col gap-1.5 rounded-lg bg-obsidian-raised px-4 py-3">
              {i.text && <p>{i.text}</p>}
              {i.unique && <p>{tx(text('A champion can hold only one.', 'Šampion može nositi samo jedan.'))}</p>}
              {e && e.tags.length > 0 && <p className="text-ink-muted">{tx(e.when)}: {e.tags.map((t) => tx(TAG_NAMES[t])).join(', ')}{e.note && `. ${tx(e.note)}`}</p>}
              {fit.good.map((g) => <p key={g.en} className="text-status-success-text">+ {tx(g)}</p>)}{fit.bad.map((g) => <p key={g.en} className="text-status-warning-text">− {tx(g)}</p>)}
              {alt.length > 0 && <div><p className="font-semibold text-ink">{tx(text('Instead of it', 'Umjesto njega'))}</p><ul className="mt-1 flex flex-col gap-1">{alt.map((a) => <li key={a.item} className="flex flex-wrap items-center gap-2"><ItemTag set={set} id={a.item} /><span className="text-ink-muted">{tx(text('also gives', 'takođe daje'))}: {a.shared.map(tx).join(', ')}</span></li>)}</ul></div>}
              {i.carried && <p className="text-ink-muted">{tx(text('Numbers from the last public game files, with the changes from the set 19 patch notes.', 'Brojevi iz posljednjih javnih fajlova igre, sa izmjenama iz patch notesa za set 19.'))}</p>}
            </div></td></tr>,
          ]; })}
        </Table></div>
        {!list.length && <Empty>{tx(text('Nothing found.', 'Nema rezultata.'))}</Empty>}
      </Panel>
    </div>
  );
}
