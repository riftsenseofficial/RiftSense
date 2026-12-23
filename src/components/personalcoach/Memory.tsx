import { useMemo, useState } from 'react';
import { checkPreferences, memoryLayers, roleName, STYLE_NAMES, type Preference, type PreferenceCheck } from '../../intelligence/coach';
import { text, type Text } from '../../intelligence/lol';
import { getAllChampions, getAllItems } from '../../services/ddragon';
import { Empty, Panel, useText } from '../lolcoach/shared';
import { button, Field, input, primary } from '../theory/parts';
import { matchName } from './bits';
import type { Section } from './PersonalCoach';

const VERDICT: Record<PreferenceCheck['verdict'], { t: Text; c: string }> = {
  supported: { t: text('Your matches agree', 'Tvoji mečevi to podržavaju'), c: 'text-status-success-text' }, not_supported: { t: text('Your matches say otherwise', 'Tvoji mečevi govore drugačije'), c: 'text-status-warning-text' },
  open: { t: text('Your matches do not decide it', 'Tvoji mečevi to ne odlučuju'), c: 'text-ink-muted' }, not_enough: { t: text('Too few matches', 'Premalo mečeva'), c: 'text-ink-muted' },
};
const ROLES = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'] as const;
const KINDS = { lol: ['champion', 'build', 'role', 'style'], tft: ['composition', 'style'] } as const;
const KIND: Record<Preference['kind'], Text> = { role: text('Role', 'Pozicija'), champion: text('Champion', 'Šampion'), build: text('Build', 'Build'), style: text('Playstyle', 'Stil igre'), composition: text('Composition', 'Kompozicija') };
const STYLES = { lol: ['aggressive', 'safe', 'farming', 'teamfight'], tft: ['economy', 'fast_levels', 'reroll'] } as const;

/** Everything the coach remembers, layer by layer: what the player said next to what the matches show. */
export default function Memory({ c, lang }: Section) {
  const tx = useText(), f = c.facts, [ask, setAsk] = useState<string | null>(null), [fail, setFail] = useState(false);
  const checks = useMemo(() => new Map(f ? checkPreferences(f).map((x) => [x.preference.id, x]) : []), [f]);
  const player = f?.playerId ?? null, values = c.loaded.values.filter((v) => v.playerId === player);
  const layers = memoryLayers({ facts: f, record: c.record, memory: c.loaded.memory, players: c.loaded.players, matches: c.loaded.matches, values });
  const matches = c.loaded.matches.filter((m) => m.playerId === player && m.game.game === c.game).slice(0, 30);
  const run = async (g: () => Promise<unknown>) => { setAsk(null); setFail(false); try { await g(); await c.reload(); } catch (e) { console.warn('[coach memory]', e); setFail(true); } };
  const said = (p: Preference): string => (p.kind === 'role' ? tx(roleName(p.role)) : p.kind === 'champion' ? c.names.champion(p.championId!) : p.kind === 'build' ? `${c.names.champion(p.championId!)}: ${p.items.map(c.names.item).join(', ')}` : p.kind === 'composition' ? c.names.trait(p.traitId!) : tx(STYLE_NAMES[p.style!]));
  const save = async () => {
    const app = await import('../../intelligence/app'), whole = c.loaded.memory ? JSON.parse(await app.memory.exportJson(c.id)) as object : {};
    const url = URL.createObjectURL(new Blob([JSON.stringify({ ...whole, coach: await app.coach.read(c.id) }, null, 2)], { type: 'application/json' }));
    Object.assign(document.createElement('a'), { href: url, download: 'riftsense-memory.json' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  const sure = (key: string, label: Text, what: Text, g: () => Promise<unknown>) => (ask === key
    ? <span className="flex flex-wrap items-center gap-2 text-[13px] text-ink-body">{tx(what)}<button type="button" className={`${button} !border-status-danger`} onClick={() => void run(g)}>{tx(text('Delete', 'Obriši'))}</button><button type="button" className={button} onClick={() => setAsk(null)}>{tx(text('Keep', 'Zadrži'))}</button></span>
    : <button type="button" className={button} onClick={() => setAsk(key)}>{tx(label)}</button>);
  return (
    <div className="flex flex-col gap-4">
      {fail && <p role="alert" className="text-[13px] text-status-danger-text">{tx(text('That did not work. Nothing else was changed; try again.', 'Nije uspjelo. Ništa drugo nije promijenjeno; pokušaj ponovo.'))}</p>}
      <Panel title={text('What you like', 'Šta voliš')} note={text('Your own words. The coach keeps them apart from what it sees in your matches and tells you when the two disagree.', 'Tvoje riječi. Trener ih čuva odvojeno od onoga što vidi u mečevima i kaže ti kad se to dvoje ne slaže.')}>
        <ul className="mb-4 flex flex-col gap-3">
          {c.record.preferences.filter((p) => p.game === c.game).map((p) => {
            const k = checks.get(p.id);
            return (
              <li key={p.id} className="flex flex-col gap-1.5 rounded-lg bg-obsidian-raised px-4 py-3">
                <div className="flex flex-wrap items-center gap-x-3"><h3 className="flex-1 text-[14px] font-semibold text-ink"><span className="font-normal text-ink-muted">{tx(KIND[p.kind])}: </span>{said(p)}</h3>{k && <span className={`text-[13px] font-semibold ${VERDICT[k.verdict].c}`}>{tx(VERDICT[k.verdict].t)}</span>}
                  <button type="button" className="text-[13px] font-semibold text-ink-muted hover:text-ink" onClick={() => void c.change((s) => s.removePreference(c.id, p.id))}>{tx(text('Remove', 'Ukloni'))}</button></div>
                {p.note && <p className="text-[13px] text-ink-muted">{p.note}</p>}
                {k && <p className="text-[13.5px] leading-snug text-ink-body">{tx(k.observed)}</p>}
                {k && <p className="text-[13.5px] leading-snug text-ink">{tx(k.advice)}</p>}
              </li>
            );
          })}
        </ul>
        <Add c={c} />
      </Panel>

      <Panel title={text('What the coach remembers', 'Šta trener pamti')} note={text('Everything is on this computer. Results are worked out from your matches each time, so nothing old stays after a match is deleted.', 'Sve je na ovom računaru. Rezultati se svaki put računaju iz mečeva, pa poslije brisanja meča ništa staro ne ostaje.')}>
        <div className="grid gap-x-8 gap-y-4 min-[900px]:grid-cols-2">
          {layers.map((l) => (
            <section key={l.id} className="border-t border-line pt-2.5">
              <h3 className="text-[14px] font-semibold text-ink">{tx(l.title)}</h3>
              <p className="text-[12.5px] leading-snug text-ink-muted">{tx(l.note)}</p>
              <ul className="mt-1.5 flex flex-col gap-0.5 text-[13.5px] leading-snug text-ink-body">
                {l.said.map((e) => e.preference && <li key={e.id}><span className="text-ink-muted">{tx(text('You said', 'Rekao si'))}: </span>{said(e.preference)}</li>)}
                {l.seen.map((e) => <li key={e.id}>{e.championId !== undefined && `${c.names.champion(e.championId)}: `}{e.traitId !== undefined && `${c.names.trait(e.traitId)}: `}{tx(e.text)}</li>)}
              </ul>
            </section>
          ))}
        </div>
      </Panel>

      <Panel title={text('Manage', 'Upravljanje')}>
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className={button} onClick={() => void save().catch(() => setFail(true))}>{tx(text('Save a copy', 'Sačuvaj kopiju'))}</button>
            {sure('words', text('Delete conversations, goals and preferences', 'Obriši razgovore, ciljeve i želje'), text('This cannot be undone. Your matches stay.', 'Ovo se ne može vratiti. Mečevi ostaju.'), () => c.act((s) => s.forget(c.id)))}
            {c.loaded.memory && sure('all', text('Forget everything about me', 'Zaboravi sve o meni'), text('Also deletes your saved matches, League and TFT. Old matches are not read again. TFT round logs, boards and recordings you added stay. This cannot be undone.', 'Briše i tvoje sačuvane mečeve, League i TFT. Stari mečevi se ne čitaju ponovo. TFT zapisi rundi, table i snimci koje si dodao ostaju. Ovo se ne može vratiti.'),
              async () => { const app = await import('../../intelligence/app'); await app.memory.deleteAll(c.id); await app.coach.forget(c.id); })}
          </div>
          {matches.length > 0 && <details><summary className="cursor-pointer text-[13px] font-semibold text-ink-muted">{tx(text('Delete one match', 'Obriši jedan meč'))}</summary>
            <ul className="mt-2 flex flex-col gap-1.5">{matches.map((m) => <li key={m.identity.matchId} className="flex flex-wrap items-center gap-3 border-t border-line pt-1.5 text-[13.5px] text-ink-body"><span className="flex-1">{matchName(c, m.identity.matchId, lang)}</span>
              {sure(m.identity.matchId, text('Delete', 'Obriši'), text('It also leaves conversations and exercises.', 'Nestaje i iz razgovora i vježbi.'), async () => { const app = await import('../../intelligence/app'); await (c.loaded.memory?.profile.playerIds.includes(m.playerId) ? app.memory.deleteMatch(c.id, m.playerId, m.identity.matchId) : app.data.deleteMatch(m.playerId, m.identity.matchId)); })}</li>)}</ul></details>}
          {!matches.length && !c.loaded.memory && <Empty>{tx(text('No matches are saved.', 'Nema sačuvanih mečeva.'))}</Empty>}
        </div>
      </Panel>
    </div>
  );
}

function Add({ c }: { c: Section['c'] }) {
  const tx = useText(), [kind, setKind] = useState<Preference['kind']>(KINDS[c.game][0]), [champ, setChamp] = useState(0), [items, setItems] = useState<number[]>([]), [role, setRole] = useState<(typeof ROLES)[number]>('JUNGLE');
  const [style, setStyle] = useState<NonNullable<Preference['style']>>(STYLES[c.game][0]), [trait, setTrait] = useState(''), [note, setNote] = useState('');
  const champions = useMemo(() => [...getAllChampions()].sort((a, b) => a.name.localeCompare(b.name)), [c.names]), all = useMemo(() => getAllItems().filter((i) => i.depth >= 3 && i.gold >= 2000).sort((a, b) => a.name.localeCompare(b.name)), [c.names]);
  const traits = c.facts?.game === 'tft' ? [...new Set(c.facts.matches.flatMap((m) => (m.stats.traits ?? []).map((t) => t.traitId)))].sort() : [];
  const ok = kind === 'champion' ? champ > 0 : kind === 'build' ? champ > 0 && items.length > 0 : kind === 'composition' ? trait !== '' : true;
  const add = () => void c.change((s) => s.addPreference(c.id, {
    game: c.game, kind, note, role: kind === 'role' ? role : null, championId: kind === 'champion' || kind === 'build' ? champ : null, items: kind === 'build' ? items : [], traitId: kind === 'composition' ? trait : null, style: kind === 'style' ? style : null,
  })).then((ok) => { if (ok) { setNote(''); setItems([]); } });
  return (
    <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); if (ok) add(); }}>
      <Field label={text('I like', 'Volim')}><select className={input} value={kind} onChange={(e) => setKind(e.target.value as Preference['kind'])}>{KINDS[c.game].map((k) => <option key={k} value={k}>{tx(KIND[k])}</option>)}</select></Field>
      {(kind === 'champion' || kind === 'build') && <Field label={KIND.champion}><select className={input} value={champ} onChange={(e) => setChamp(Number(e.target.value))}><option value={0}>–</option>{champions.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}</select></Field>}
      {kind === 'build' && <Field label={text('Items', 'Itemi')}><select className={input} value={0} disabled={items.length >= 6} onChange={(e) => { const id = Number(e.target.value); if (id && !items.includes(id)) setItems([...items, id]); }}><option value={0}>{tx(text('Add an item', 'Dodaj item'))}</option>{all.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>}
      {kind === 'role' && <Field label={KIND.role}><select className={input} value={role} onChange={(e) => setRole(e.target.value as typeof role)}>{ROLES.map((r) => <option key={r} value={r}>{tx(roleName(r))}</option>)}</select></Field>}
      {kind === 'style' && <Field label={KIND.style}><select className={input} value={style} onChange={(e) => setStyle(e.target.value as typeof style)}>{STYLES[c.game].map((s) => <option key={s} value={s}>{tx(STYLE_NAMES[s])}</option>)}</select></Field>}
      {kind === 'composition' && <Field label={text('Main trait', 'Glavni trait')}><select className={input} value={trait} onChange={(e) => setTrait(e.target.value)}><option value="">–</option>{traits.map((t) => <option key={t} value={t}>{c.names.trait(t)}</option>)}</select></Field>}
      <Field label={text('Note (optional)', 'Napomena (nije obavezna)')} className="min-w-[180px] flex-1"><input className={input} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <button type="submit" className={primary} disabled={!ok}>{tx(text('Remember', 'Zapamti'))}</button>
      {kind === 'build' && items.length > 0 && <ul className="flex basis-full flex-wrap gap-2">{items.map((i) => <li key={i}><button type="button" title={tx(text('Remove', 'Ukloni'))} onClick={() => setItems(items.filter((x) => x !== i))} className="rounded-full border border-line bg-obsidian-raised px-3 py-1 text-[12.5px] text-ink-body hover:text-ink">{c.names.item(i)} ×</button></li>)}</ul>}
    </form>
  );
}
