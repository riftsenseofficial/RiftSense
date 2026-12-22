import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLcu } from '../../context/LcuContext';
import { useDDragon } from '../../hooks/useDDragon';
import { text, type Text } from '../../intelligence/lol';
import type { StoredRecording, VisionReport, Window } from '../../intelligence/vision';
import { isTauri } from '../../lib/tauri';
import { cx } from '../../lib/cx';
import { Empty, Panel, useText } from '../lolcoach/shared';
import { PLAYING } from '../tft/lab/TftLab';
import { button, Field, input, primary, Toggle } from '../theory/parts';
import { api, errorText, mmss, onProgress, vision, type GameKind, type Info, type Progress, type Status } from './bridge';
import CalibrationEditor from './CalibrationEditor';
import GameReview from './GameReview';

const STAGES: Record<string, Text> = {
  calibrating: text('Looking for the interface', 'Tražim interfejs'), reading: text('Reading the recording', 'Čitam snimak'), checking: text('Checking the values', 'Provjeravam vrijednosti'),
  downloading: text('Downloading pictures', 'Preuzimam slike'), thumbnails: text('Making pictures', 'Pravim slike'),
};
const TITLE = text('Video review', 'Pregled snimka');

/** Review of finished games from the user's own recordings. All of it runs on this computer, and all of it is closed during a match. */
export default function VisionReview({ game }: { game: GameKind }) {
  const tx = useText(), lcu = useLcu();
  const shut = (t: Text) => <div data-no-i18n><Panel title={TITLE}><Empty>{tx(t)}</Empty></Panel></div>;
  if (!isTauri()) return shut(text('Video review works in the RiftSense app for Windows.', 'Pregled snimka radi u RiftSense aplikaciji za Windows.'));
  if (PLAYING.has(lcu.gameflow)) return shut(text('Video review is closed during a match. It opens again when the match is over.', 'Pregled snimka je zatvoren tokom meča. Otvara se ponovo kad se meč završi.'));
  return <Open game={game} />;
}

function Open({ game }: { game: GameKind }) {
  const tx = useText(), dd = useDDragon();
  const [status, setStatus] = useState<Status | null>(null), [info, setInfo] = useState<Info | null>(null), [list, setList] = useState<StoredRecording[] | null>(null), [windows, setWindows] = useState<Record<string, Window>>({});
  const [chosen, setChosen] = useState<string | null>(null), [done, setDone] = useState(false), [error, setError] = useState<Text | null>(null), [note, setNote] = useState<Text | null>(null);
  const [busy, setBusy] = useState(false), [progress, setProgress] = useState<Progress | null>(null);
  const refresh = useCallback(async () => { const f = await vision.read(); setList(f.recordings.filter((r) => r.recording.game === game)); setWindows(f.windows); }, [game]);
  useEffect(() => {
    refresh().catch((e) => { console.warn('[vision]', e); setError(text('Your saved recordings could not be read. Nothing was changed.', 'Sačuvani snimci se ne mogu pročitati. Ništa nije promijenjeno.')); });
    api.status().then((s) => { setStatus(s); if (s.installed) return api.info().then(setInfo); }).catch((e) => setError(errorText(e)));
    return onProgress(setProgress);
  }, [refresh]);
  /** One job at a time, and every failure is said. */
  const wrap = useCallback(async <T,>(f: () => Promise<T>): Promise<T | null> => {
    setBusy(true); setError(null); setNote(null); setProgress(null);
    try { return await f(); } catch (e) { setError(errorText(e)); return null; } finally { setBusy(false); setProgress(null); }
  }, []);
  const add = () => wrap(async () => {
    const p = await api.pick();
    if (!p) return;
    const v = await api.probe(p.id);
    await vision.add({ id: p.id, game, playerId: null, matchId: null, fileName: p.fileName, sizeBytes: p.sizeBytes, durationSec: v.duration, addedAt: Date.now(), completedGame: true });
    await refresh(); setChosen(p.id); setDone(false);
  });
  const current = list?.find((r) => r.recording.id === chosen) ?? null;

  if (status && !status.installed) {
    return (
      <div data-no-i18n><Panel title={TITLE}>
        <p className="max-w-[70ch] text-[13.5px] leading-snug text-ink-body">{tx(text('Reading recordings needs the RiftSense video module, and it is not on this computer. It is a separate part because it is large. Without it nothing else in the app changes.', 'Za čitanje snimaka treba RiftSense video modul, a nema ga na ovom računaru. Odvojen je jer je velik. Bez njega ostatak aplikacije radi isto.'))}</p>
      </Panel></div>
    );
  }
  const pictures = info && dd.version ? info.icons.includes(dd.version) : true;
  return (
    <div data-no-i18n className="flex flex-col gap-4">
      <Panel title={TITLE} note={text('Recordings of finished games. The video and everything read from it stay on this computer.', 'Snimci završenih partija. Video i sve što se iz njega pročita ostaje na ovom računaru.')}>
        <div className="flex flex-wrap items-center gap-3">
          <Toggle on={done} onChange={setDone} label={text('The game in the recording is over', 'Partija na snimku je završena')} />
          <button type="button" className={primary} disabled={!done || busy || !status?.installed} onClick={() => void add()}>{tx(text('Add a recording', 'Dodaj snimak'))}</button>
          {info && !pictures && <button type="button" className={button} disabled={busy} title={tx(text('Official pictures from Riot (Data Dragon), about 50 MB', 'Zvanične slike od Riota (Data Dragon), oko 50 MB'))} onClick={() => void wrap(async () => { const r = await api.assets(dd.version!); setInfo(await api.info()); setNote(text(`${r.pictures} of ${r.wanted} pictures are ready.`, `Spremno slika: ${r.pictures} od ${r.wanted}.`)); })}>{tx(text('Download item pictures (50 MB)', 'Preuzmi slike itema (50 MB)'))}</button>}
        </div>
        {info && !pictures && <p className="mt-2 text-[12.5px] text-ink-muted">{tx(text('Without the pictures of this patch, items are not recognised. Everything else works.', 'Bez slika ovog patcha itemi se ne prepoznaju. Sve ostalo radi.'))}</p>}
        {list && list.length > 0 && (
          <ul className="mt-3 flex flex-col divide-y divide-line">
            {list.map(({ recording: r, games, notes }) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 py-2">
                <button type="button" aria-pressed={chosen === r.id} onClick={() => setChosen(chosen === r.id ? null : r.id)} className={cx('min-w-0 flex-1 truncate text-left text-[13.5px] font-semibold hover:underline', chosen === r.id ? 'text-ink' : 'text-ink-body')}>{r.fileName}</button>
                <span className="num text-[12.5px] text-ink-muted">{[r.durationSec && mmss(r.durationSec), new Date(r.addedAt).toLocaleDateString(), games.length ? null : tx(text('not analysed', 'nije analiziran')), notes.length ? tx(text(`${notes.length} notes`, `bilješki: ${notes.length}`)) : null].filter(Boolean).join(' · ')}</span>
                <Remove busy={busy} notes={notes.length} onRemove={() => void wrap(async () => { await api.forget(r.id).catch(() => undefined); await vision.remove(r.id); if (chosen === r.id) setChosen(null); await refresh(); })} />
              </li>
            ))}
          </ul>
        )}
        {list && !list.length && <div className="mt-3"><Empty>{tx(text('No recordings yet. MP4, MKV, MOV and AVI work, for example from OBS or Xbox Game Bar.', 'Još nema snimaka. Mogu MP4, MKV, MOV i AVI, na primjer iz OBS-a ili Xbox Game Bara.'))}</Empty></div>}
        {busy && (
          <div className="mt-3 flex flex-wrap items-center gap-3" role="status">
            <span className="h-1.5 w-56 overflow-hidden rounded-full bg-obsidian-raised" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress ? Math.round(progress.value * 100) : undefined}><span className="block h-full rounded-full bg-brand-primary transition-[width]" style={{ width: `${(progress?.value ?? 0) * 100}%` }} /></span>
            <span className="num text-[13px] text-ink-body">{progress ? `${tx(STAGES[progress.stage] ?? text('Working', 'Radim'))} ${Math.round(progress.value * 100)}%` : tx(text('Working…', 'Radim…'))}</span>
            <button type="button" className={button} onClick={() => void api.cancel()}>{tx(text('Stop', 'Zaustavi'))}</button>
          </div>
        )}
        {error && <p role="alert" className="mt-3 text-[13px] leading-snug text-status-danger-text">{tx(error)}</p>}
        {note && <p role="status" className="mt-3 text-[13px] leading-snug text-ink-body">{tx(note)}</p>}
      </Panel>
      {current && <RecordingView key={current.recording.id} game={game} stored={current} windows={windows} busy={busy} wrap={wrap} refresh={refresh} say={setNote} />}
    </div>
  );
}

function Remove({ busy, notes, onRemove }: { busy: boolean; notes: number; onRemove: () => void }) {
  const tx = useText(), [ask, setAsk] = useState(false);
  const small = 'text-[12.5px] font-semibold text-ink-muted hover:text-ink disabled:opacity-50';
  if (!ask) return <button type="button" className={small} disabled={busy} onClick={() => setAsk(true)}>{tx(text('Remove', 'Ukloni'))}</button>;
  return (
    <span className="flex items-center gap-2 text-[12.5px] text-ink-body">{tx(notes ? text(`Also your ${notes} notes? The video file stays.`, `I tvoje bilješke (${notes})? Video fajl ostaje.`) : text('The video file stays.', 'Video fajl ostaje.'))}
      <button type="button" className={cx(small, '!text-status-danger-text')} onClick={onRemove}>{tx(text('Remove', 'Ukloni'))}</button><button type="button" className={small} onClick={() => setAsk(false)}>{tx(text('Cancel', 'Odustani'))}</button></span>
  );
}

export type Wrap = <T>(f: () => Promise<T>) => Promise<T | null>;
function RecordingView({ game, stored, windows, busy, wrap, refresh, say }: { game: GameKind; stored: StoredRecording; windows: Record<string, Window>; busy: boolean; wrap: Wrap; refresh: () => Promise<void>; say: (t: Text) => void }) {
  const tx = useText(), { recording: rec, games } = stored;
  const [index, setIndex] = useState(games[0]?.index ?? 0), [report, setReport] = useState<VisionReport | null>(null), [step, setStep] = useState('1'), [tune, setTune] = useState(false), [n, setN] = useState(0);
  const has = games.length > 0;
  useEffect(() => {
    if (!has) return;
    let live = true;
    api.report(rec.id, index).then((r) => { if (live) setReport(r); }, (e) => { console.warn('[vision]', e); if (live) { setReport(null); say(text('The saved analysis could not be read. Analyse the recording again.', 'Sačuvana analiza se ne može pročitati. Pokreni analizu ponovo.')); } });
    return () => { live = false; };
  }, [rec.id, index, has, n, say]);
  const analyze = () => wrap(async () => {
    const r = await api.analyze(rec.id, { game, interval: Number(step) });
    const old = new Map(games.map((g) => [g.index, g.link]));
    await vision.setGames(rec.id, rec.durationSec, r.reports.map((x) => ({ index: x.game_index, from: x.range[0], to: x.range[1], link: old.get(x.game_index) ?? null })));
    setIndex(r.reports[0]?.game_index ?? 0); setN((x) => x + 1);
    await refresh();
  });
  const middle = useMemo(() => (rec.durationSec ?? 60) / 2, [rec.durationSec]);
  return (
    <>
      <Panel title={text(rec.fileName, rec.fileName)}>
        <div className="flex flex-wrap items-end gap-3">
          <button type="button" className={has ? button : primary} disabled={busy} onClick={() => void analyze()}>{tx(has ? text('Analyse again', 'Analiziraj ponovo') : text('Analyse', 'Analiziraj'))}</button>
          <Field label={text('Look at the picture', 'Gledaj sliku')}><select className={input} value={step} onChange={(e) => setStep(e.target.value)}><option value="1">{tx(text('every second', 'svake sekunde'))}</option><option value="2">{tx(text('every 2 seconds (faster)', 'svake 2 sekunde (brže)'))}</option><option value="0.5">{tx(text('twice a second (slower)', 'dvaput u sekundi (sporije)'))}</option></select></Field>
          <button type="button" className={button} aria-expanded={tune} onClick={() => setTune(!tune)}>{tx(text('Screen regions', 'Regije ekrana'))}</button>
          {games.length > 1 && <Field label={text('Game in the recording', 'Partija na snimku')}><select className={input} value={index} onChange={(e) => { setReport(null); setIndex(Number(e.target.value)); }}>{games.map((g) => <option key={g.index} value={g.index}>{g.index + 1} ({mmss(g.from)}–{mmss(g.to)})</option>)}</select></Field>}
        </div>
        {!has && <p className="mt-2 text-[12.5px] leading-snug text-ink-muted">{tx(text('It works in the background and stops by itself when a match starts.', 'Radi u pozadini i samo se zaustavlja kad počne meč.'))}</p>}
        {tune && <div className="mt-4 border-t border-line pt-4"><CalibrationEditor id={rec.id} game={game} t={middle} busy={busy} wrap={wrap} onSaved={() => say(text('Saved for this recording. Analyse it again to use the corrections.', 'Sačuvano za ovaj snimak. Pokreni analizu ponovo da se ispravke koriste.'))} /></div>}
      </Panel>
      {report && report.game_index === index && <GameReview key={`${rec.id}-${index}-${n}`} stored={stored} report={report} windows={windows} busy={busy} wrap={wrap} refresh={refresh} say={say} />}
    </>
  );
}
