import { useState } from 'react';
import { text, type Text } from '../../intelligence/lol';
import { cx } from '../../lib/cx';
import { Empty, useText } from '../lolcoach/shared';
import { button, Field, input, primary, Toggle } from '../theory/parts';
import { api, fileUrl, mmss, type Diagnosis, type Evaluation, type GameKind, type Tally } from './bridge';

const NOT_SHOWN = 'none';
const STATUS: Record<string, Text> = { ok: text('read', 'pročitano'), empty: text('nothing there', 'nema ničega'), rejected: text('refused', 'odbijeno'), inconsistent: text('does not add up', 'ne slaže se') };
const KIND: Record<string, Text> = {
  champion: text('Champion', 'Šampion'), item: text('Item', 'Item'), minimap_marker: text('Minimap marker', 'Oznaka na mapi'),
  unit: text('Unit', 'Jedinica'), bench_unit: text('Unit on the bench', 'Jedinica na klupi'), opponent_unit: text('Opposing unit', 'Protivnička jedinica'),
};
const pct = (x: number | null) => (x === null ? '–' : `${Math.round(x * 1000) / 10}%`);
const mb = (x: number | null) => (x === null ? '–' : `${Math.round(x / 1048576)} MB`);

/** For checking the video module itself: one picture, everything it saw there, what that cost, and how it compares with values a person confirmed. */
export default function Diagnostics({ id, fileName, duration, game: own, busy, wrap }: { id: string; fileName: string; duration: number | null; game: GameKind; busy: boolean; wrap: <T>(f: () => Promise<T>) => Promise<T | null> }) {
  const tx = useText(), end = Math.max(0, Math.floor(duration ?? 0));
  const [game, setGame] = useState<GameKind>(own), [t, setT] = useState(Math.floor(end / 2)), [d, setD] = useState<Diagnosis | null>(null), [n, setN] = useState(0), [marked, setMarked] = useState(true);
  const [mine, setMine] = useState(false), [drawn, setDrawn] = useState(false), [typed, setTyped] = useState<Record<string, string>>({}), [saved, setSaved] = useState<Record<string, string>>({}), [score, setScore] = useState<Evaluation | null>(null);
  const look = (at: number) => { const when = Math.min(Math.max(0, at), Math.max(0, end - 1)); setT(when); void wrap(async () => { setD(await api.diagnose(id, { game, t: when })); setN(Date.now()); setTyped({}); setSaved({}); }); };
  const confirm = (field: string, value: string) => wrap(async () => {
    const f = d!.fields.find((x) => x.field === field)!, source = await api.data.source(id, game, mine ? 'own_recording' : 'unknown', drawn), [frame] = await api.data.frame(id, source, d!.t);
    if (!frame) throw new Error('unreadable');
    await api.data.confirm(frame, field, value, f.region, f.value ?? NOT_SHOWN);
    setSaved((o) => ({ ...o, [field]: value })); setScore(null);
  });
  const save = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify({ created: new Date().toISOString(), recording: fileName, picture: d && { ...d, original: undefined, annotated: undefined, confirmed: saved }, comparison: score }, null, 2)], { type: 'application/json' }));
    const a = document.createElement('a');
    a.href = url; a.download = `riftsense-vision-report-${new Date().toISOString().slice(0, 10)}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  const u = d?.usage;
  const cost: [Text, string][] = d && u ? [
    [text('Video', 'Video'), `${d.video.width}×${d.video.height}${d.video.fps ? `, ${Math.round(d.video.fps)} fps` : ''}`],
    [text('Interface found', 'Interfejs nađen'), `${d.calibration.status}, ${pct(d.calibration.confidence)}`],
    [text('One picture', 'Jedna slika'), `${Math.round(u.total_ms)} ms (${Object.entries(u.steps_ms).map(([k, v]) => `${k} ${Math.round(v)}`).join(', ')})`],
    [text('Processor', 'Procesor'), u.cpu_percent === null ? '–' : `${u.cpu_percent}%`],
    [text('Memory, highest', 'Memorija, najviše'), mb(u.memory_peak_bytes)],
    [text('Graphics card (whole computer)', 'Grafička (cijeli računar)'), u.gpu ? `${u.gpu.name}, ${u.gpu.percent}%, ${Math.round(u.gpu.memory_mb)} MB` : tx(text('no data', 'nema podataka'))],
  ] : [];
  return (
    <div className="flex flex-col gap-4">
      <p className="max-w-[75ch] text-[13px] leading-snug text-ink-body">{tx(text('Shows everything the video module sees in one picture. Confirm or correct the values: they are kept on this computer and every later version of the module is measured against them.', 'Pokazuje sve što video modul vidi na jednoj slici. Potvrdi ili ispravi vrijednosti: one ostaju na ovom računaru i svaka naredna verzija modula mjeri se prema njima.'))}</p>
      <div className="flex flex-wrap items-end gap-3">
        <Field label={text('Game', 'Igra')}><select className={input} value={game} disabled={busy} onChange={(e) => { setGame(e.target.value as GameKind); setD(null); }}><option value="lol">League of Legends</option><option value="tft">Teamfight Tactics</option></select></Field>
        <Field label={text(`Moment: ${mmss(t)}`, `Trenutak: ${mmss(t)}`)} className="w-64"><input type="range" min={0} max={Math.max(0, end - 1)} step={1} value={t} disabled={busy} onChange={(e) => setT(Number(e.target.value))} className="h-9 accent-[#7B5CFA]" /></Field>
        <button type="button" className={primary} disabled={busy} onClick={() => look(t)}>{tx(text('Check this picture', 'Provjeri ovu sliku'))}</button>
        {([-10, -1, 1, 10] as const).map((s) => <button key={s} type="button" className={button} disabled={busy || !d} onClick={() => look(t + s)}>{s > 0 ? `+${s}` : s} s</button>)}
      </div>
      {d && (
        <>
          <Toggle on={marked} onChange={setMarked} label={text('Show what was found on the picture', 'Prikaži na slici šta je nađeno')} />
          <img src={fileUrl(marked ? d.annotated : d.original, n)} alt={tx(marked ? text('Picture with the found parts marked', 'Slika sa označenim nađenim dijelovima') : text('Original picture', 'Originalna slika'))} className="w-full rounded-lg bg-black" />
          <dl className="grid grid-cols-2 gap-x-6 gap-y-2 md:grid-cols-3">{cost.map(([k, v]) => <div key={k.en}><dt className="text-[12.5px] text-ink-muted">{tx(k)}</dt><dd className="num text-[13.5px] text-ink">{v}</dd></div>)}</dl>
          <div className="flex flex-wrap gap-4"><Toggle on={mine} onChange={setMine} label={text('This is my own recording', 'Ovo je moj snimak')} /><Toggle on={drawn} onChange={setDrawn} label={text('This is a drawn test video, not a real game', 'Ovo je nacrtan probni video, a ne prava partija')} /></div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-[13px]">
              <thead className="text-[12.5px] text-ink-muted"><tr>{[text('Field', 'Polje'), text('Text on the picture', 'Tekst na slici'), text('Value', 'Vrijednost'), text('Confidence', 'Sigurnost'), text('Confirmed by you', 'Potvrđuješ ti')].map((h) => <th key={h.en} className="py-1.5 pr-3 font-medium">{tx(h)}</th>)}</tr></thead>
              <tbody className="divide-y divide-line">{d.fields.map((f) => {
                const name = f.field.replace(/_/g, ' '), own = (typed[f.field] ?? '').trim();
                return (
                  <tr key={f.field}>
                    <td className="py-1.5 pr-3 font-semibold text-ink">{name}</td><td className="num pr-3 text-ink-muted">{f.raw ?? '–'}</td>
                    <td className={cx('num pr-3', f.value === null ? 'text-ink-muted' : 'text-ink')}>{f.value ?? tx(STATUS[f.status] ?? text(f.status, f.status))}</td><td className="num pr-3 text-ink-body">{f.value === null ? '–' : pct(f.confidence)}</td>
                    <td className="py-1.5">{!f.checkable ? '–' : saved[f.field] !== undefined ? <span className="num text-status-success-text">{saved[f.field] === NOT_SHOWN ? tx(text('not on the screen', 'nema na ekranu')) : saved[f.field]}</span> : (
                      <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); if (own) void confirm(f.field, own); }}>
                        {f.value !== null && <button type="button" className={button} disabled={busy} aria-label={`${name}: ${tx(text('Right', 'Tačno'))}`} onClick={() => void confirm(f.field, f.value!)}>{tx(text('Right', 'Tačno'))}</button>}
                        <input className={cx(input, 'num w-28')} aria-label={`${name}: ${tx(text('real value', 'prava vrijednost'))}`} placeholder={tx(text('real value', 'prava vrijednost'))} value={typed[f.field] ?? ''} onChange={(e) => setTyped((o) => ({ ...o, [f.field]: e.target.value }))} />
                        {own ? <button type="submit" className={button} disabled={busy}>{tx(text('Save', 'Sačuvaj'))}</button> : <button type="button" className={button} disabled={busy} aria-label={`${name}: ${tx(text('Not on the screen', 'Nema na ekranu'))}`} onClick={() => void confirm(f.field, NOT_SHOWN)}>{tx(text('Not on the screen', 'Nema na ekranu'))}</button>}
                      </form>)}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
          <div>
            <h4 className="mb-1.5 text-[13.5px] font-semibold text-ink">{tx(text('Objects found', 'Nađeni objekti'))}</h4>
            {d.objects.length ? <ul className="grid gap-x-6 gap-y-1 text-[13px] text-ink-body md:grid-cols-2">{d.objects.map((o, i) => <li key={i} className="num flex justify-between gap-3"><span>{tx(KIND[o.kind] ?? text(o.kind, o.kind))}{o.note ? ` (${o.note})` : ''}: {o.name ?? tx(text('name not known', 'ime nije poznato'))}</span><span className="text-ink-muted">{pct(o.confidence)}</span></li>)}</ul> : <Empty>{tx(text('Nothing was found on this picture.', 'Na ovoj slici ništa nije nađeno.'))}</Empty>}
          </div>
        </>
      )}
      <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4">
        <button type="button" className={button} disabled={busy} onClick={() => void wrap(async () => setScore(await api.evaluate()))}>{tx(text('Compare with all confirmed values', 'Uporedi sa svim potvrđenim vrijednostima'))}</button>
        <button type="button" className={button} disabled={!d && !score} onClick={save}>{tx(text('Export the report', 'Izvezi izvještaj'))}</button>
      </div>
      {score && <div className="grid gap-4 md:grid-cols-2"><Result title={text('Real recordings', 'Pravi snimci')} r={score.real} none={text('No value from a real recording is confirmed yet, so the accuracy is not known.', 'Još nije potvrđena nijedna vrijednost sa pravog snimka, pa tačnost nije poznata.')} /><Result title={text('Drawn test videos (not accuracy)', 'Nacrtani probni video (nije tačnost)')} r={score.drawn} none={text('None.', 'Nema.')} /></div>}
    </div>
  );
}

function Result({ title, r, none }: { title: Text; r: Tally; none: Text }) {
  const tx = useText();
  return (
    <section>
      <h4 className="mb-1.5 text-[13.5px] font-semibold text-ink">{tx(title)}</h4>
      {!r.confirmed ? <Empty>{tx(none)}</Empty> : (
        <>
          <p className="num text-[13px] leading-snug text-ink-body">{tx(text(`${r.right} of ${r.confirmed} right (${pct(r.share_right)}), ${r.wrong} wrong, ${r.missed} not read, ${r.invented} read where there was nothing. From ${r.pictures} pictures and ${r.recordings} recordings.`,
            `Tačno ${r.right} od ${r.confirmed} (${pct(r.share_right)}), pogrešno ${r.wrong}, nepročitano ${r.missed}, pročitano gdje nema ničega ${r.invented}. Slika: ${r.pictures}, snimaka: ${r.recordings}.`))}</p>
          <ul className="mt-2 text-[13px] text-ink-body">{Object.entries(r.fields).map(([f, x]) => <li key={f} className="num flex justify-between gap-3"><span>{f.replace(/_/g, ' ')}</span><span>{x.right}/{x.confirmed}</span></li>)}</ul>
        </>
      )}
    </section>
  );
}
