import { useCallback, useEffect, useState } from 'react';
import { text, type Text } from '../../intelligence/lol';
import type { Region, VisionReport } from '../../intelligence/vision';
import { useText } from '../lolcoach/shared';
import { button, Field, input, primary, Toggle } from '../theory/parts';
import { api, errorText, fileUrl, mmss, type GameKind, type Manifest } from './bridge';
import Boxes from './boxes';

type Frame = { frame: string; source: string; t: number; image: string; n: number };
/** Names given by the user to what is on the screen. They stay on this computer and teach the module to recognise units. */
export default function Labels({ id, game, t, report, ratio, names, wrap, busy }: { id: string; game: GameKind; t: number; report: VisionReport; ratio: string; names: string[]; wrap: <T>(f: () => Promise<T>) => Promise<T | null>; busy: boolean }) {
  const tx = useText(), [m, setM] = useState<{ manifest: Manifest; splits: Record<string, string> } | null>(null), [f, setF] = useState<Frame | null>(null), [mine, setMine] = useState(false);
  const [drafts, setDrafts] = useState<{ id: string; r: Region }[]>([]), [chosen, setChosen] = useState<string | null>(null), [name, setName] = useState(''), [say, setSay] = useState<Text | null>(null);
  const refresh = useCallback(async () => { try { setM(await api.data.show()); } catch (e) { setSay(errorText(e)); } }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  const labels = m && f ? Object.values(m.manifest.labels).filter((l) => l.frame === f.frame && l.box) : [];
  const take = () => wrap(async () => {
    // The module did not look at every picture. The nearest one it did look at already has frames, so only names are missing.
    const near = report.boards.reduce<VisionReport['boards'][number] | null>((x, y) => { const d = Math.abs(y.timestamp_seconds - t); return d <= 2.5 && y.units.length && (!x || d < Math.abs(x.timestamp_seconds - t)) ? y : x; }, null), when = near?.timestamp_seconds ?? t;
    const source = await api.data.source(id, game, mine ? 'own_recording' : 'unknown'), [frame] = await api.data.frame(id, source, when);
    if (!frame) throw new Error('unreadable');
    const img = await api.frame(id, when, 9);
    setF({ frame, source, t: when, image: img.image, n: Date.now() }); setDrafts([...(near?.units ?? []), ...(near?.bench ?? []), ...(near?.opponent_units ?? [])].map((u, i) => ({ id: `d${i}`, r: u.region }))); setChosen(null); setSay(null);
    await refresh();
  });
  const save = () => wrap(async () => {
    const d = drafts.find((x) => x.id === chosen);
    if (!d || !f || !name.trim()) return;
    await api.data.label(f.frame, 'champion', name.trim(), d.r);
    const rest = drafts.filter((x) => x !== d);
    setDrafts(rest); setChosen(rest[0]?.id ?? null); setName('');
    await refresh();
  });
  const all = m ? Object.values(m.manifest.labels).length : 0, sources = m ? new Set(Object.values(m.manifest.frames).map((x) => x.source)).size : 0;
  const train = () => wrap(async () => {
    const v = `v${Object.keys(m!.manifest.versions).length + 1}`;
    await api.data.publish(v);
    const r = await api.data.train(v), p = r.test.precision === null ? '–' : `${Math.round(r.test.precision * 100)}%`;
    setSay(text(`Version ${v}: ${r.test.answered} of ${r.test.pictures} test pictures named, ${p} of them right. ${r.used_in_analysis ? 'It is used in the next analysis.' : 'That is not good enough yet (95% of at least 30 is needed), so names stay unknown.'}`,
      `Verzija ${v}: imenovano ${r.test.answered} od ${r.test.pictures} testnih slika, tačno ${p}. ${r.used_in_analysis ? 'Koristi se u sljedećoj analizi.' : 'To još nije dovoljno dobro (treba 95% od bar 30), pa imena ostaju nepoznata.'}`));
    await refresh();
  });
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[13px] leading-snug text-ink-body">{tx(text('RiftSense does not recognise units on the board by itself yet. Name some here: names are learned from at least three recordings, and one recording is always kept only for checking.', 'RiftSense još ne prepoznaje sam jedinice na tabli. Ovdje im daj imena: uči se iz najmanje tri snimka, a jedan snimak uvijek služi samo za provjeru.'))}</p>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={button} disabled={busy} onClick={() => void take()}>{tx(text(`Take the picture at ${mmss(t)}`, `Uzmi sliku u ${mmss(t)}`))}</button>
        <Toggle on={mine} onChange={setMine} label={text('This is my own recording', 'Ovo je moj snimak')} />
        <span className="num text-[13px] text-ink-muted">{tx(text(`${all} names from ${sources} recordings`, `Imena: ${all}, iz snimaka: ${sources}`))}</span>
        <button type="button" className={button} disabled={busy || sources < 3} onClick={() => void train()}>{tx(text('Learn and check', 'Nauči i provjeri'))}</button>
      </div>
      {say && <p role="status" className="text-[13px] leading-snug text-ink-body">{tx(say)}</p>}
      {f && (
        <>
          <Boxes src={fileUrl(f.image, f.n)} alt={tx(text('Picture for naming', 'Slika za imenovanje'))} ratio={ratio} chosen={chosen} onChoose={setChosen}
            boxes={[...drafts.map((d) => ({ id: d.id, r: d.r, label: tx(text('no name yet', 'još bez imena')) })), ...labels.map((l) => ({ id: l.id, r: l.box!, label: l.value, faint: true }))]}
            onChange={(x, r) => setDrafts((o) => o.map((d) => (d.id === x ? { ...d, r } : d)))} onNew={(r) => { const x = `n${Date.now()}`; setDrafts((o) => [...o, { id: x, r }]); setChosen(x); }} />
          <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <Field label={text('Champion in the chosen frame', 'Šampion u izabranom okviru')}><input list="vision-names" className={input} value={name} disabled={!drafts.some((d) => d.id === chosen)} onChange={(e) => setName(e.target.value)} /></Field>
            <datalist id="vision-names">{names.map((x) => <option key={x} value={x} />)}</datalist>
            <button type="submit" className={primary} disabled={busy || !name.trim() || !drafts.some((d) => d.id === chosen)}>{tx(text('Save the name', 'Sačuvaj ime'))}</button>
            {chosen && <button type="button" className={button} disabled={busy} onClick={() => { if (drafts.some((d) => d.id === chosen)) { setDrafts(drafts.filter((d) => d.id !== chosen)); setChosen(null); } else void wrap(async () => { await api.data.remove('label', chosen); setChosen(null); await refresh(); }); }}>{tx(text('Remove the frame', 'Ukloni okvir'))}</button>}
          </form>
          <p className="text-[12.5px] text-ink-muted">{tx(text('Drag on an empty place to draw a new frame. Pull a corner to fit it around the unit.', 'Prevuci po praznom mjestu da nacrtaš novi okvir. Povuci ugao da obuhvati jedinicu.'))}</p>
        </>
      )}
    </div>
  );
}
