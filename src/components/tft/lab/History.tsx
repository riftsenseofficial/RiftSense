import { useCallback, useEffect, useMemo, useState } from 'react';
import { getSession } from '../../../coach/supabase';
import { useLcu } from '../../../context/LcuContext';
import type { PlayerIdentity } from '../../../intelligence/core';
import { currentSet, exactPatch, inScope, isTft, parseRound, patchesOf, planFor, queueName, report, reviewEconomy, roundLabel, rulesOf, scopes, sets, STRATEGIES, text, type Average, type Finding, type RoundEntry, type RoundLog, type Scope, type StrategyKind, type Text, type TftMatch, type TftSet, type Usage } from '../../../intelligence/tft';
import { cx } from '../../../lib/cx';
import { Empty, Panel, useText } from '../../lolcoach/shared';
import { button, Field, fmt, input, primary } from '../../theory/parts';
import { STYLE_NAMES } from './Economy';
import { Bars, cell, ItemTag, pct, range, Stat, Table, UnitTag, useLab, useSaved } from './ui';

const ERRORS: Record<string, Text> = {
  not_found: text('Riot has no TFT matches for this account.', 'Riot nema TFT mečeva za ovaj nalog.'), rate_limited: text('Too many requests. Try again in a minute.', 'Previše zahtjeva. Pokušaj ponovo za minut.'),
  no_key: text('The server cannot read TFT matches yet. You can still log or import matches below.', 'Server još ne može čitati TFT mečeve. Mečeve i dalje možeš upisati ili uvesti ispod.'), playing: text('Finish the match first.', 'Prvo završi meč.'),
  riot_error: text('Riot is not answering right now. Your saved matches are still here.', 'Riot trenutno ne odgovara. Tvoji sačuvani mečevi su i dalje ovdje.'),
};
ERRORS.invalid_key = ERRORS.no_key!;
const keyOf = (s: Scope): string => `${s.playerId}|${s.set}|${s.queueId}`;
const plain = (id: string) => id.replace(/^(TFT\d*|DA)_?(Item_)?/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
/** Riot's ids can differ in case from the files. */
const find = (l: { id: string }[], id: string): string | null => l.find((x) => x.id.toLowerCase() === id.toLowerCase())?.id ?? null;

/** Finished matches of the user, always one player, one set and one queue at a time. */
export default function TftHistory() {
  const tx = useText(), { summoner, status } = useLcu();
  const [matches, setMatches] = useState<TftMatch[] | null>(null), [players, setPlayers] = useState<PlayerIdentity[]>([]), [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false), [note, setNote] = useState<Text | null>(null), [next, setNext] = useState(0);
  const [picked, setPicked] = useState<string | null>(null), [patch, setPatch] = useState<string | null>(null), [open, setOpen] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    try { const app = await import('../../../intelligence/app'); const [m, p] = await Promise.all([app.data.matches(undefined, 'tft'), app.data.players()]); setMatches(m.filter(isTft)); setPlayers(p); setFailed(false); }
    catch (e) { console.warn('[tft history]', e); setFailed(true); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  const me = status === 'connected' && summoner?.puuid && summoner.gameName && summoner.tagLine ? { puuid: summoner.puuid, gameName: summoner.gameName, tagLine: summoner.tagLine } : null;
  async function load(start: number) {
    if (!me) return;
    setBusy(true); setNote(null);
    try {
      const app = await import('../../../intelligence/app'), profile = (await getSession().catch(() => null))?.user.id ?? 'device';
      const r = await app.loadTftMatches(profile, me, start);
      setNext(r.more ? start + r.found : 0);
      setNote(text(`${r.added} new matches.${r.complete && !r.rejected ? '' : ' Some could not be loaded; try again.'}`, `Novih mečeva: ${r.added}.${r.complete && !r.rejected ? '' : ' Neki se nijesu učitali, pokušaj ponovo.'}`));
      await refresh();
    } catch (e) { setNote(ERRORS[typeof e === 'string' ? e : e instanceof Error ? e.message : ''] ?? text('Could not reach the server.', 'Server nije dostupan.')); }
    finally { setBusy(false); }
  }
  const all = useMemo(() => (matches ? scopes(matches) : []), [matches]);
  const scope = all.find((s) => keyOf(s) === picked) ?? all[0] ?? null, now: Scope | null = scope && { ...scope, patch };
  const sample = useMemo(() => (now && matches ? inScope(matches, now) : []), [matches, scope, patch]); // eslint-disable-line react-hooks/exhaustive-deps
  const who = (id: string) => { const p = players.find((x) => x.playerId === id); return p?.riotId ?? (p?.aliases.some((a) => a.kind === 'local') ? tx(text('My journal', 'Moj dnevnik')) : tx(text('Player', 'Igrač'))); };
  return (
    <div data-no-i18n className="flex flex-col gap-4">
      <Panel title={text('Match history', 'Istorija mečeva')} note={text('Your own finished matches from Riot. Only your row of each match is kept, and sets and queues are never mixed.', 'Tvoji završeni mečevi od Riota. Čuva se samo tvoj red iz svakog meča, a setovi i queueovi se nikad ne miješaju.')}>
        <div className="flex flex-wrap items-end gap-3">
          <button type="button" className={primary} disabled={!me || busy} onClick={() => void load(0)}>{tx(busy ? text('Loading…', 'Učitavam…') : text('Load my matches', 'Učitaj moje mečeve'))}</button>
          {next > 0 && <button type="button" className={button} disabled={busy || !me} onClick={() => void load(next)}>{tx(text('Load older', 'Učitaj starije'))}</button>}
          {all.length > 0 && <Field label={text('Player, set and queue', 'Igrač, set i queue')}><select className={input} value={scope ? keyOf(scope) : ''} onChange={(e) => { setPicked(e.target.value); setPatch(null); setOpen(null); }}>{all.map((s) => <option key={keyOf(s)} value={keyOf(s)}>{who(s.playerId)} · {s.set ? `Set ${s.set}` : tx(text('set not known', 'set nepoznat'))} · {tx(queueName(s.queueId))} ({s.matches})</option>)}</select></Field>}
          {scope && matches && patchesOf(matches, scope).length > 0 && <Field label={text('Patch', 'Patch')}><select className={input} value={patch ?? ''} onChange={(e) => setPatch(e.target.value || null)}><option value="">{tx(text('All of the set', 'Svi iz seta'))}</option>{patchesOf(matches, scope).map((p) => <option key={p}>{p}</option>)}</select></Field>}
        </div>
        {!me && <p className="mt-2 text-[13px] text-ink-muted">{tx(text('Open the League client to load matches of your account.', 'Otvori League klijent da učitaš mečeve svog naloga.'))}</p>}
        {note && <p role="status" className="mt-2 text-[13px] text-ink-body">{tx(note)}</p>}
        {failed && <p role="alert" className="mt-2 text-[13px] text-status-danger-text">{tx(text('Saved matches could not be read.', 'Sačuvani mečevi se ne mogu pročitati.'))}</p>}
        {matches && !all.length && !failed && <div className="mt-3"><Empty>{tx(text('No TFT matches yet.', 'Još nema TFT mečeva.'))}</Empty></div>}
      </Panel>
      {sample.length > 0 && <Overview sample={sample} />}
      {sample.length > 0 && <Matches sample={sample} open={open} onOpen={setOpen} />}
    </div>
  );
}

function Overview({ sample }: { sample: TftMatch[] }) {
  const tx = useText(), r = useMemo(() => report(sample), [sample]), n = sample[0]!.patch.tftSet;
  const { lab } = useLab(n !== null && sets().includes(n) ? n : currentSet()), set = lab && n === lab.set.set ? lab.set : null;
  const avg = (a: Average | null, d = 1) => (a ? a.value.toFixed(d) : '–'), from = (a: Average | null) => (a ? tx(text(`from ${a.from} matches`, `iz ${a.from} mečeva`)) : tx(text('not in the data', 'nema u podacima')));
  const use = (t: Text, l: Usage[], show: (id: string) => React.ReactNode) => <div><p className="mb-1.5 text-[13px] font-semibold text-ink">{tx(t)}</p>{l.length ? <Table label={tx(t)} head={['', tx(text('Matches', 'Mečeva')), tx(text('Your average place', 'Tvoje prosj. mjesto'))]}>{l.slice(0, 8).map((x) => <tr key={x.id}><td className={cell}>{show(x.id)}</td><td className={cell}>{x.games}</td><td className={cell}>{x.placement.toFixed(2)}</td></tr>)}</Table> : <Empty>–</Empty>}</div>;
  const name = { unit: (id: string) => { const k = set && find(set.data.units, id); return k ? <UnitTag set={set!} id={k} /> : plain(id); }, trait: (id: string) => { const k = set && find(set.data.traits, id); return (k && set!.trait(k)?.name) || plain(id); }, item: (id: string) => { const k = set && find(set.data.items, id); return k ? <ItemTag set={set!} id={k} /> : plain(id); } };
  return (
    <Panel title={text(`${r.matches} matches`, `Mečeva: ${r.matches}`)}>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label={text('Average place', 'Prosječno mjesto')} value={r.placement?.toFixed(2) ?? '–'} /><Stat label={text('Top 4', 'Top 4')} value={r.top4 ? pct(r.top4.value, 0) : '–'} note={r.top4 && `95%: ${range(r.top4, (x) => pct(x, 0))}`} />
        <Stat label={text('First place', 'Prvo mjesto')} value={r.first ? pct(r.first.value, 0) : '–'} note={r.first && `95%: ${range(r.first, (x) => pct(x, 0))}`} /><Stat label={text('Final level', 'Završni nivo')} value={avg(r.level)} note={from(r.level)} />
        <Stat label={text('Gold left', 'Preostalo zlato')} value={avg(r.goldLeft)} note={from(r.goldLeft)} /><Stat label={text('Players eliminated', 'Eliminisanih igrača')} value={avg(r.eliminations)} note={from(r.eliminations)} /><Stat label={text('Damage to players', 'Šteta igračima')} value={avg(r.damage, 0)} note={from(r.damage)} />
      </div>
      <div className="mt-4 grid gap-5 lg:grid-cols-2"><div><p className="mb-2 text-[13px] font-semibold text-ink">{tx(text('Places', 'Mjesta'))}</p><Bars label={tx(text('Places', 'Mjesta'))} rows={r.distribution.map((v, i) => ({ name: `#${i + 1}`, value: v }))} /></div>
        {use(text('Champions on the final board', 'Šampioni na završnoj tabli'), r.units, name.unit)}{use(text('Active traits', 'Aktivni traitovi'), r.traits, name.trait)}{use(text('Items', 'Itemi'), r.items, name.item)}</div>
      <p className="mt-3 text-[12.5px] leading-snug text-ink-muted">{tx(text('The average place is yours with that champion, trait or item. It does not say how strong it is, and a few matches say little.', 'Prosječno mjesto je tvoje sa tim šampionom, traitom ili itemom. Ne govori koliko je jak, a nekoliko mečeva govori malo.'))}</p>
    </Panel>
  );
}

function Matches({ sample, open, onOpen }: { sample: TftMatch[]; open: string | null; onOpen: (id: string | null) => void }) {
  const tx = useText(), [count, setCount] = useState(20);
  return (
    <Panel title={text('Matches', 'Mečevi')} note={text('Open a match for the economy review.', 'Otvori meč za pregled ekonomije.')}>
      <Table label={tx(text('Matches', 'Mečevi'))} head={[tx(text('Date', 'Datum')), tx(text('Place', 'Mjesto')), tx(text('Level', 'Nivo')), tx(text('Gold left', 'Preostalo zlato')), tx(text('Last round', 'Zadnja runda')), tx(text('Eliminated', 'Eliminisao')), tx(text('Damage', 'Šteta')), 'Patch', '']}>
        {sample.slice(0, count).map((m) => { const s = m.stats, id = m.identity.matchId, on = open === id; return [
          <tr key={id}><td className={cell}>{m.playedAt ? new Date(m.playedAt).toLocaleDateString() : '–'}</td><td className={cx(cell, 'font-bold', s.placement !== null && s.placement <= 4 ? 'text-status-success-text' : 'text-ink')}>{s.placement ? `#${s.placement}` : '–'}</td><td className={cell}>{s.level ?? '–'}</td><td className={cell}>{s.goldLeft ?? '–'}</td><td className={cell}>{roundLabel(s.lastRound) ?? '–'}</td><td className={cell}>{s.playersEliminated ?? '–'}</td><td className={cell}>{s.damageToPlayers === null ? '–' : fmt(s.damageToPlayers)}</td><td className={cell}>{m.patch.patch ?? '–'}</td><td className={cell}><button type="button" aria-expanded={on} className="font-semibold text-brand-soft hover:underline" onClick={() => onOpen(on ? null : id)}>{tx(on ? text('Close', 'Zatvori') : text('Review', 'Pregled'))}</button></td></tr>,
          on && <tr key={`${id}-r`} className="!border-t-0"><td colSpan={9} className="px-2.5 pb-4"><Review m={m} /></td></tr>,
        ]; })}
      </Table>
      {sample.length > count && <button type="button" className={cx(button, 'mt-3')} onClick={() => setCount(count + 20)}>{tx(text('Show more', 'Prikaži još'))}</button>}
    </Panel>
  );
}

const S: Record<Finding['status'], { t: Text; c: string }> = { ok: { t: text('Fine', 'U redu'), c: 'text-status-success-text' }, look: { t: text('Worth a look', 'Vrijedi pogledati'), c: 'text-status-warning-text' }, unavailable: { t: text('Needs data', 'Traži podatke'), c: 'text-ink-muted' } };
const blank = (round: string): RoundEntry => ({ round, goldAtFight: null, level: null, health: null, rerolls: null, xpBought: null, result: null });

function Review({ m }: { m: TftMatch }) {
  const tx = useText(), saved = useSaved(), n = m.patch.tftSet, rules = n === null ? null : rulesOf(n);
  const [kind, setKind] = useState<StrategyKind>('standard'), [edit, setEdit] = useState<RoundEntry[] | null>(null);
  const log: RoundLog | null = saved.file?.logs.find((l) => l.matchId === m.identity.matchId && l.playerId === m.playerId) ?? null;
  const plan = (saved.file && n !== null && m.patch.patch && planFor(saved.file, n, m.patch.patch, kind)?.strategy) || STRATEGIES[kind];
  const list = reviewEconomy(m, log, rules, plan.levels);
  const s = m.stats, { lab } = useLab(n !== null && sets().includes(n) ? n : currentSet(), m.patch.patch), set: TftSet | null = lab && lab.set.set === n ? lab.set : null;
  const valid = edit?.every((e) => parseRound(e.round)) && new Set(edit?.map((e) => e.round)).size === edit?.length;
  const num = (e: RoundEntry, i: number, k: 'goldAtFight' | 'level' | 'health' | 'rerolls' | 'xpBought', max: number) => <td className="p-1"><input type="number" min={0} max={max} aria-label={`${e.round} ${k}`} className={cx(input, 'num w-20')} value={e[k] ?? ''} onChange={(x) => { const v = x.target.value === '' ? null : Math.max(k === 'level' ? 1 : 0, Math.min(max, Math.round(Number(x.target.value)))); setEdit(edit!.map((y, j) => (j === i ? { ...y, [k]: v } : y))); }} /></td>;
  return (
    <div className="flex flex-col gap-3 rounded-lg bg-obsidian-card p-4">
      {set && n !== null && !exactPatch(n, m.patch.patch) && <p className="text-[12.5px] text-ink-muted">{tx(text(`Names are from another patch of set ${n}. The app has no data of patch ${m.patch.patch ?? '?'}.`, `Nazivi su iz drugog patcha seta ${n}. Aplikacija nema podatke patcha ${m.patch.patch ?? '?'}.`))}</p>}
      {s.units && s.units.length > 0 && <div className="flex flex-wrap gap-x-4 gap-y-1.5">{s.units.map((u, i) => { const k = set && find(set.data.units, u.unitId); return <span key={i} className="inline-flex items-center gap-1 text-[13px]">{k ? <UnitTag set={set!} id={k} /> : plain(u.unitId)}{u.stars && <span className="text-[#F5D76E]">{'★'.repeat(Math.min(4, u.stars))}</span>}{u.items.map((x, j) => { const y = set && find(set.data.items, x); return y ? <ItemTag key={j} set={set!} id={y} name={false} /> : <span key={j} className="text-ink-muted">{plain(x)}</span>; })}</span>; })}</div>}
      {s.traits && <p className="text-[13px] text-ink-body">{s.traits.filter((t) => (t.tier ?? 0) > 0).map((t) => { const k = set && find(set.data.traits, t.traitId); return `${(k && set!.trait(k)?.name) || plain(t.traitId)} ${t.units ?? ''}`.trim(); }).join(' · ')}</p>}
      <p className="text-[12.5px] text-ink-muted">{s.augments?.length ? `${tx(text('Augments', 'Augmenti'))}: ${s.augments.map(plain).join(', ')}` : tx(text('Riot does not send augments for this match.', 'Riot ne šalje augmente za ovaj meč.'))}</p>
      <Field className="max-w-xs" label={text('Compare levels with', 'Uporedi nivoe sa')}><select className={input} value={kind} onChange={(e) => setKind(e.target.value as StrategyKind)}>{(Object.keys(STYLE_NAMES) as StrategyKind[]).map((k) => <option key={k} value={k}>{tx(STYLE_NAMES[k])}</option>)}</select></Field>
      <ul className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">{list.map((f) => <li key={f.id} className="rounded-lg bg-obsidian-raised px-4 py-3 text-[13px] leading-snug"><p className="flex justify-between gap-2"><strong className="text-ink">{tx(f.title)}</strong><span className={cx('shrink-0 font-semibold', S[f.status].c)}>{tx(S[f.status].t)}</span></p><p className="mt-1 text-ink-body">{tx(f.status === 'unavailable' ? f.reason : f.detail)}</p>{f.status !== 'unavailable' && f.rounds.length > 0 && <p className="num mt-1 text-ink-muted">{f.rounds.join(', ')}</p>}</li>)}</ul>
      {!edit && <div><button type="button" className={button} onClick={() => setEdit(log?.rounds.length ? structuredClone(log.rounds) : ['2-1', '2-5', '3-1', '3-2', '3-5', '4-1', '4-2', '4-5', '5-1'].map(blank))}>{tx(log ? text('Change the round log', 'Izmijeni zapis rundi') : text('Add a round log', 'Dodaj zapis rundi'))}</button></div>}
      {edit && (
        <div className="flex flex-col gap-2"><p className="text-[13px] text-ink-muted">{tx(text('Copy what you see in your recording. Leave a field empty when you do not know it.', 'Prepiši ono što vidiš na snimku. Polje ostavi prazno kad ne znaš.'))}</p>
          <Table label={tx(text('Round log', 'Zapis rundi'))} head={[tx(text('Round', 'Runda')), tx(text('Gold at the fight', 'Zlato na borbi')), tx(text('Level', 'Nivo')), tx(text('Health', 'Health')), tx(text('Rerolls', 'Rerollovi')), tx(text('XP bought', 'Kupljen XP')), tx(text('Result', 'Rezultat')), '']}>
            {edit.map((e, i) => <tr key={i}><td className="p-1"><input aria-label={tx(text('Round', 'Runda'))} aria-invalid={!parseRound(e.round)} className={cx(input, 'num w-16')} value={e.round} onChange={(x) => setEdit(edit.map((y, j) => (j === i ? { ...y, round: x.target.value } : y)))} /></td>{num(e, i, 'goldAtFight', 500)}{num(e, i, 'level', 12)}{num(e, i, 'health', 200)}{num(e, i, 'rerolls', 200)}{num(e, i, 'xpBought', 400)}
              <td className="p-1"><select aria-label={`${e.round} ${tx(text('Result', 'Rezultat'))}`} className={input} value={e.result ?? ''} onChange={(x) => setEdit(edit.map((y, j) => (j === i ? { ...y, result: (x.target.value || null) as RoundEntry['result'] } : y)))}><option value="">–</option><option value="win">{tx(text('Win', 'Pobjeda'))}</option><option value="loss">{tx(text('Loss', 'Poraz'))}</option><option value="none">{tx(text('No fight', 'Bez borbe'))}</option></select></td><td className="p-1"><button type="button" className="text-ink-muted hover:text-ink" aria-label={`${e.round}: ${tx(text('remove', 'ukloni'))}`} onClick={() => setEdit(edit.filter((_, j) => j !== i))}>✕</button></td></tr>)}
          </Table>
          <div className="flex flex-wrap items-center gap-2"><button type="button" className={button} disabled={edit.length >= 60} onClick={() => setEdit([...edit, blank('')])}>{tx(text('Add a round', 'Dodaj rundu'))}</button><button type="button" className={primary} disabled={!valid || !edit.length} onClick={() => void saved.run((x) => x.saveLog({ matchId: m.identity.matchId, playerId: m.playerId, source: 'typed', rounds: edit })).then((ok) => { if (ok) setEdit(null); })}>{tx(text('Save', 'Sačuvaj'))}</button><button type="button" className={button} onClick={() => setEdit(null)}>{tx(text('Cancel', 'Odustani'))}</button></div></div>
      )}
      {saved.error && <p role="alert" className="text-[13px] text-status-danger-text">{tx(saved.error)}</p>}
    </div>
  );
}
