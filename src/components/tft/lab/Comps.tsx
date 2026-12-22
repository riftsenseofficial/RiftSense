import { useMemo, useState } from 'react';
import { activeTraits, compareComps, compProblems, emptyBoard, facts, fromTeam, library, place, search, text, transitions, type Board, type Composition, type StrategyKind } from '../../../intelligence/tft';
import { cx } from '../../../lib/cx';
import { Chips, Empty, Panel, useText } from '../../lolcoach/shared';
import { button, Field, input, primary, Toggle } from '../../theory/parts';
import { BoardEditor, Palette, TraitList } from './Editor';
import { STYLE_NAMES } from './Economy';
import { keepBoards, keptBoards } from './kept';
import { cell, HexGrid, ItemTag, Pic, costColor, Table, UnitTag, useIcons, useSaved, type Lab } from './ui';

const boardOf = (c: Composition, lab: Lab, stage: 'early' | 'mid' | 'late' = 'late'): Board => c[stage].units.reduce((b, u) => place(b, u.unitId, u, 1, stage === 'late' ? c.items.find((i) => i.unitId === u.unitId)?.priority ?? [] : []), emptyBoard(lab.rules, c.name));
let building: Board | null = null;

export default function Comps({ lab, onBoards }: { lab: Lab; onBoards: () => void }) {
  const { set, rules } = lab, tx = useText(), saved = useSaved(), icons = useIcons(set);
  const lib = useMemo(() => library(set, rules), [set, rules]);
  const all = useMemo(() => [...(saved.file?.comps.filter((c) => c.set === set.set) ?? []), ...lib], [saved.file, lib, set]);
  const favorites = useMemo(() => new Set(saved.file?.favorites ?? []), [saved.file]);
  const [q, setQ] = useState(''), [style, setStyle] = useState<StrategyKind | 'all'>('all'), [fav, setFav] = useState(false), [cheap, setCheap] = useState(false);
  const [open, setOpen] = useState<string | null>(null), [vs, setVs] = useState<string | null>(null);
  const found = search(set, all, { q, styles: style === 'all' ? [] : [style], maxCost: cheap ? 3 : null, favorites: fav ? favorites : null });
  const a = all.find((c) => c.id === open) ?? null, b = all.find((c) => c.id === vs) ?? null;
  const styles = [...new Set(all.map((c) => c.playstyle))];
  return (
    <div className="flex flex-col gap-4">
      <Panel title={text('Composition library', 'Biblioteka kompozicija')} note={text('Worked out from the trait table of the set: what fits together, not what wins. RiftSense shows no win rates here and no augment statistics.', 'Izračunato iz tabele traitova za ovaj set: šta ide zajedno, a ne šta pobjeđuje. RiftSense ovdje ne prikazuje win rate ni statistiku augmenta.')}>
        <div className="flex flex-wrap items-center gap-3">
          <input className={cx(input, 'w-64')} value={q} onChange={(e) => setQ(e.target.value)} placeholder={tx(text('Champion, trait or name', 'Šampion, trait ili ime'))} aria-label={tx(text('Search compositions', 'Traži kompozicije'))} />
          <Chips label={tx(text('Style', 'Stil'))} items={[{ id: 'all' as const, label: tx(text('All', 'Sve')) }, ...styles.map((s) => ({ id: s, label: tx(STYLE_NAMES[s]) }))]} value={style} onPick={setStyle} />
          <Toggle on={fav} onChange={setFav} label={text('Favorites', 'Omiljene')} /><Toggle on={cheap} onChange={setCheap} label={text('Nothing over 3 gold', 'Ništa preko 3 zlata')} />
        </div>
        <ul className="mt-3 grid max-h-[420px] gap-2 overflow-y-auto pr-1 md:grid-cols-2">
          {found.map((c) => (
            <li key={c.id} className={cx('flex items-center gap-2 rounded-lg border bg-obsidian-raised px-3 py-2', open === c.id ? 'border-brand-accent' : 'border-line')}>
              <button type="button" aria-pressed={favorites.has(c.id)} aria-label={`${c.name}: ${tx(text('favorite', 'omiljena'))}`} onClick={() => void saved.run((s) => s.favorite(c.id, !favorites.has(c.id)))} className={cx('text-[18px]', favorites.has(c.id) ? 'text-[#F5D76E]' : 'text-ink-muted hover:text-ink')}>{favorites.has(c.id) ? '★' : '☆'}</button>
              <button type="button" className="min-w-0 flex-1 text-left" aria-expanded={open === c.id} onClick={() => { setOpen(open === c.id ? null : c.id); setVs(null); }}><span className="block truncate text-[14px] font-bold text-ink">{c.name}{c.origin === 'user' && <span className="ml-1.5 text-[12px] font-semibold text-brand-soft">{tx(text('yours', 'tvoja'))}</span>}</span><span className="num block text-[12px] text-ink-muted">{tx(STYLE_NAMES[c.playstyle])} · {c.boardGold} {tx(text('gold', 'zlata'))}</span></button>
              <span className="flex flex-wrap justify-end gap-0.5">{c.late.units.map((u, n) => <Pic key={n} src={icons.unit(u.unitId)} name={set.unit(u.unitId)?.name ?? u.unitId} size={26} ring={costColor(set.unit(u.unitId)?.cost ?? 1)} />)}</span>
            </li>
          ))}
        </ul>
        {!found.length && <Empty>{tx(text('No composition matches.', 'Nijedna kompozicija ne odgovara.'))}</Empty>}
      </Panel>
      {a && <Details lab={lab} c={a} all={all} onOpen={setOpen} vs={vs} onVs={setVs} onBoards={onBoards} onDelete={a.origin === 'user' ? () => void saved.run((s) => s.removeComp(a.id)).then((ok) => { if (ok) setOpen(null); }) : null} />}
      {a && b && <Compare lab={lab} a={a} b={b} />}
      <Builder lab={lab} saved={saved} />
    </div>
  );
}

function Details({ lab, c, all, onOpen, vs, onVs, onBoards, onDelete }: { lab: Lab; c: Composition; all: Composition[]; onOpen: (id: string) => void; vs: string | null; onVs: (id: string | null) => void; onBoards: () => void; onDelete: (() => void) | null }) {
  const { set, rules } = lab, tx = useText();
  const [stage, setStage] = useState<'early' | 'mid' | 'late'>('late');
  const missing = compProblems(set, c), ids = c.late.units.map((u) => u.unitId), f = facts(set, ids), b = boardOf(c, lab, stage), next = transitions(c, all);
  const who = (t: ReturnType<typeof text>, id: string | null) => <div><p className="text-[12.5px] text-ink-muted">{tx(t)}</p>{id ? <UnitTag set={set} id={id} /> : <span className="text-[13px] text-ink-muted">–</span>}</div>;
  if (missing.length) return <Panel title={text(c.name, c.name)}><Empty>{tx(text('Some champions of this composition are not in the set any more.', 'Neki šampioni iz ove kompozicije više nijesu u setu.'))}</Empty></Panel>;
  return (
    <Panel title={text(c.name, c.name)} note={text(`Set ${c.set}, patch ${c.patch}. Difficulty: not rated.`, `Set ${c.set}, patch ${c.patch}. Težina: nije ocijenjena.`)}>
      <div className="grid gap-5 lg:grid-cols-[auto_1fr]">
        <div className="flex flex-col gap-2">
          <Chips label={tx(text('Stage of the game', 'Faza igre'))} value={stage} onPick={setStage} items={[{ id: 'early', label: tx(text(`Early (${c.early.level})`, `Rano (${c.early.level})`)) }, { id: 'mid', label: tx(text(`Middle (${c.mid.level})`, `Sredina (${c.mid.level})`)) }, { id: 'late', label: tx(text(`Late (${c.late.level})`, `Kasno (${c.late.level})`)) }]} />
          <HexGrid set={set} board={b} label={c.name} /><TraitList set={set} traits={activeTraits(set, b.units).filter((t) => t.level)} />
          <div className="flex flex-wrap gap-2"><button type="button" className={button} onClick={() => { const k = keptBoards(rules); keepBoards(set.set, [b, k[1]]); onBoards(); }}>{tx(text('Open on board A', 'Otvori na tabli A'))}</button>{onDelete && <button type="button" className={button} onClick={onDelete}>{tx(text('Delete', 'Obriši'))}</button>}</div>
        </div>
        <div className="flex flex-col gap-4 text-[13px] leading-snug text-ink-body">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{who(text('Main carry', 'Glavni carry'), c.mainCarry)}{who(text('Second carry', 'Drugi carry'), c.secondCarry)}{who(text('Main tank', 'Glavni tenk'), c.mainTank)}{who(text('Second tank', 'Drugi tenk'), c.secondTank)}</div>
          {set.data.detail === 'names' && <p className="text-ink-muted">{tx(text('Chosen by cost and range: champion roles of this set are not public.', 'Izabrano po cijeni i dometu: uloge šampiona u ovom setu nijesu javne.'))}</p>}
          {c.items.length > 0 && <div><p className="font-semibold text-ink">{tx(text("Items (Riot's list for the role)", 'Itemi (Riotova lista za ulogu)'))}</p>{c.items.map((i) => <div key={i.unitId} className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1"><UnitTag set={set} id={i.unitId} />{i.priority.map((x) => <ItemTag key={x} set={set} id={x} />)}<span className="flex items-center gap-1 text-ink-muted">{tx(text('or', 'ili'))} {i.alternatives.map((x) => <ItemTag key={x} set={set} id={x} name={false} />)}</span></div>)}</div>}
          <p><strong className="text-ink">{tx(text('Leveling', 'Levelovanje'))}</strong>: {tx(STYLE_NAMES[c.playstyle])}, {tx(text('from the cost of the main carry.', 'po cijeni glavnog carryja.'))} {tx(text(`The whole board is ${c.boardGold} gold with the carry and the tank at two stars.`, `Cijela tabla košta ${c.boardGold} zlata sa carryjem i tenkom na dvije zvjezdice.`))}</p>
          <div className="grid gap-3 md:grid-cols-2"><div><p className="font-semibold text-status-success-text">{tx(text('Strengths', 'Prednosti'))}</p><ul className="list-disc pl-5">{f.strengths.map((x) => <li key={x.en}>{tx(x)}</li>)}</ul></div><div><p className="font-semibold text-status-warning-text">{tx(text('Weaknesses', 'Mane'))}</p>{f.weaknesses.length ? <ul className="list-disc pl-5">{f.weaknesses.map((x) => <li key={x.en}>{tx(x)}</li>)}</ul> : '–'}</div></div>
          {c.alternatives.length > 0 && <details><summary className="cursor-pointer font-semibold text-ink">{tx(text('Replacements with a shared trait', 'Zamjene sa zajedničkim traitom'))}</summary><div className="mt-1.5 flex flex-col gap-1.5">{c.alternatives.map((x) => <div key={x.instead} className="flex flex-wrap items-center gap-2"><UnitTag set={set} id={x.instead} /><span aria-hidden>→</span>{x.units.map((u) => <UnitTag key={u} set={set} id={u} />)}</div>)}</div></details>}
          {next.length > 0 && <div><p className="font-semibold text-ink">{tx(text('Can turn into', 'Može preći u'))}</p>{next.map((x) => <p key={x.id}><button type="button" className="font-semibold text-brand-soft hover:underline" onClick={() => onOpen(x.id)}>{x.name}</button> · {tx(text(`${x.shared.length} champions of the early boards stay`, `ostaje šampiona sa ranih tabli: ${x.shared.length}`))}</p>)}</div>}
          {c.notes && <p className="whitespace-pre-wrap">{c.notes}</p>}
          <Field className="max-w-xs" label={text('Compare with', 'Uporedi sa')}><select className={input} value={vs ?? ''} onChange={(e) => onVs(e.target.value || null)}><option value="">–</option>{all.filter((x) => x.id !== c.id && !compProblems(set, x).length).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
        </div>
      </div>
    </Panel>
  );
}

function Compare({ lab, a, b }: { lab: Lab; a: Composition; b: Composition }) {
  const { set } = lab, tx = useText(), d = compareComps(set, a, b);
  const units = (l: string[]) => <span className="flex flex-wrap gap-x-3 gap-y-1">{l.length ? l.map((u) => <UnitTag key={u} set={set} id={u} />) : '–'}</span>;
  return (
    <Panel title={text(`${a.name} and ${b.name}`, `${a.name} i ${b.name}`)}>
      <div className="flex flex-wrap gap-6"><HexGrid set={set} board={boardOf(a, lab)} label={a.name} size={44} /><HexGrid set={set} board={boardOf(b, lab)} label={b.name} size={44} /></div>
      <div className="mt-4"><Table label={tx(text('Comparison', 'Poređenje'))} head={['', a.name, b.name]}>
        <tr><td className={cell}>{tx(text('Style', 'Stil'))}</td><td className={cell}>{tx(STYLE_NAMES[a.playstyle])}</td><td className={cell}>{tx(STYLE_NAMES[b.playstyle])}</td></tr>
        <tr><td className={cell}>{tx(text('Gold of the board', 'Zlato table'))}</td><td className={cell}>{d.gold[0]}</td><td className={cell}>{d.gold[1]}</td></tr>
        <tr><td className={cell}>{tx(text('Only here', 'Samo ovdje'))}</td><td className={cell}>{units(d.onlyA)}</td><td className={cell}>{units(d.onlyB)}</td></tr>
        <tr><td className={cell}>{tx(text('In both', 'U obje'))}</td><td className={cell} colSpan={2}>{units(d.shared)}</td></tr>
        {d.traits.map((t) => <tr key={t.id}><td className={cell}>{set.trait(t.id)?.name}</td><td className={cell}>{t.a || '–'}</td><td className={cell}>{t.b || '–'}</td></tr>)}
      </Table></div>
    </Panel>
  );
}

function Builder({ lab, saved }: { lab: Lab; saved: ReturnType<typeof useSaved> }) {
  const { set, rules } = lab, tx = useText();
  const [b, setB] = useState<Board>(() => (building?.set === set.set ? building : emptyBoard(rules, ''))), [held, setHeld] = useState<string | null>(null), [style, setStyle] = useState<StrategyKind>('standard'), [notes, setNotes] = useState(''), [done, setDone] = useState(false);
  const change = (x: Board) => { building = x; setB(x); setDone(false); };
  const f = facts(set, b.units.map((u) => u.unitId));
  const save = async () => { if (await saved.run((s) => s.saveComp(fromTeam(set, b.name.trim(), b.units.map(({ unitId, row, col }) => ({ unitId, row, col })), style, notes)))) setDone(true); };
  return (
    <Panel title={text('Team builder', 'Team builder')} note={text('Your own team. Traits are counted as you place champions.', 'Tvoj tim. Traitovi se broje dok postavljaš šampione.')}>
      <Palette set={set} held={held} onHold={setHeld} />
      <div className="mt-3 grid gap-5 lg:grid-cols-[auto_1fr]">
        <BoardEditor set={set} board={b} onChange={change} held={held} onPlaced={() => setHeld(null)} label={tx(text('Team builder', 'Team builder'))} />
        <div className="flex flex-col gap-3 text-[13px] text-ink-body">
          <p className="num">{tx(text(`${b.units.length} champions`, `Šampiona: ${b.units.length}`))}</p>
          {b.units.length > 0 && <ul className="list-disc pl-5 leading-snug">{[...f.strengths, ...f.weaknesses].map((x) => <li key={x.en}>{tx(x)}</li>)}</ul>}
          <div className="grid gap-3 md:grid-cols-2"><Field label={text('Name', 'Ime')}><input className={input} maxLength={60} value={b.name} onChange={(e) => change({ ...b, name: e.target.value })} /></Field><Field label={text('Style', 'Stil')}><select className={input} value={style} onChange={(e) => setStyle(e.target.value as StrategyKind)}>{(Object.keys(STYLE_NAMES) as StrategyKind[]).map((k) => <option key={k} value={k}>{tx(STYLE_NAMES[k])}</option>)}</select></Field></div>
          <Field label={text('Notes', 'Bilješke')}><textarea className={cx(input, 'h-20 py-2')} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} /></Field>
          <div className="flex flex-wrap items-center gap-2"><button type="button" className={primary} disabled={!b.name.trim() || !b.units.length || b.units.length > 14} onClick={() => void save()}>{tx(text('Save composition', 'Sačuvaj kompoziciju'))}</button><button type="button" className={button} disabled={!b.units.length} onClick={() => change(emptyBoard(rules, ''))}>{tx(text('Clear', 'Očisti'))}</button>{done && <span role="status">{tx(text('Saved to the library.', 'Sačuvano u biblioteku.'))}</span>}{saved.error && <span role="alert" className="text-status-danger-text">{tx(saved.error)}</span>}</div>
        </div>
      </div>
    </Panel>
  );
}
