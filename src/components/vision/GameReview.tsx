import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDDragon } from '../../hooks/useDDragon';
import { text, type Text } from '../../intelligence/lol';
import { currentSet } from '../../intelligence/tft';
import {
  at, CLIP_KINDS, coverage, describe, factsAt, isSure, kindName, linkLol, linkTft, nearestBoard, officialAround, planClips, questions, roundLog, untested, warningText, WINDOWS,
  type Clip, type LinkResult, type LolCandidate, type Note, type Shape, type StoredRecording, type VisionReport, type Window,
} from '../../intelligence/vision';
import type { MatchSummary } from '../../intelligence/core';
import { cx } from '../../lib/cx';
import { Chips, Empty, Panel, useText } from '../lolcoach/shared';
import { useLab, useSaved } from '../tft/lab/ui';
import { button, Field, input, NumberInput, primary } from '../theory/parts';
import AltBoard, { movedKeys, PlacedGrid } from './AltBoard';
import { api, mmss, plainId, vision, type GameKind } from './bridge';
import Labels from './Labels';
import Player, { type Mark, type Seek } from './Player';
import type { Wrap } from './VisionReview';

interface Props { stored: StoredRecording; report: VisionReport; windows: Record<string, Window>; busy: boolean; wrap: Wrap; refresh: () => Promise<void>; say: (t: Text) => void }
const uid = () => crypto.randomUUID();
const TOOLS: { id: Shape['kind']; t: Text }[] = [{ id: 'arrow', t: text('Arrow', 'Strelica') }, { id: 'circle', t: text('Circle', 'Krug') }, { id: 'pen', t: text('Pen', 'Olovka') }];

export default function GameReview({ stored, report, windows, busy, wrap, refresh, say }: Props) {
  const tx = useText(), dd = useDDragon(), game: GameKind = report.game, { recording: rec } = stored;
  const { lab } = useLab(currentSet());
  const item = useCallback((id: string) => (game === 'tft' ? lab?.set.item(id)?.name : dd.item(Number(id))?.name) ?? plainId(id), [game, lab, dd]);
  const notes = useMemo(() => stored.notes.filter((n) => n.gameIndex === report.game_index), [stored.notes, report.game_index]);
  const clips = useMemo(() => planClips(report, windows), [report, windows]);
  const [kind, setKind] = useState('all'), [clip, setClip] = useState<Clip | null>(null), [t, setT] = useState(report.range[0]), [seek, setSeek] = useState<Seek | null>(null), [reload, setReload] = useState(0);
  const [words, setWords] = useState(''), [shapes, setShapes] = useState<Shape[]>([]), [tool, setTool] = useState<Shape['kind'] | null>(null), [open, setOpen] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);
  const duration = report.video.duration ?? rec.durationSec ?? report.range[1];
  const jump = (to: number, o: Omit<Seek, 't' | 'n'> = {}) => { setSeek({ t: to, ...o, n: Date.now() }); top.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); };

  const marks: Mark[] = useMemo(() => [
    ...clips.flatMap((c) => c.events.map((e) => ({ t: e.t, label: `${tx(kindName(e.kind))}: ${tx(describe(e, item))}`, tone: isSure(e) ? 'event' as const : 'likely' as const }))),
    ...notes.map((n) => ({ t: n.t, label: n.text || tx(text('Note', 'Bilješka')), tone: 'note' as const })),
  ], [clips, notes, item, tx]);
  // A saved drawing belongs to its picture, so it shows only there.
  const drawn = [...shapes, ...notes.filter((n) => n.shapes.length && Math.abs(n.t - t) < 0.75).flatMap((n) => n.shapes)];
  const facts = factsAt(report, t);
  const save = (n: Omit<Note, 'id' | 'createdAt' | 'gameIndex'>) => wrap(async () => { await vision.saveNote(rec.id, { ...n, id: uid(), gameIndex: report.game_index, createdAt: Date.now() }); await refresh(); return true; });
  const shown = clips.filter((c) => kind === 'all' || c.kind === kind);
  const present = CLIP_KINDS[game].filter((k) => clips.some((c) => c.kind === k));
  const board = game === 'tft' ? nearestBoard(report, clip?.kind === 'combat' ? clip.events[0]!.t - 2 : t, 'planning') : null;

  return (
    <div className="flex flex-col gap-4">
      {untested(report) && <p role="status" className="rounded-lg border border-status-warning/40 bg-obsidian-card px-4 py-2.5 text-[13px] leading-snug text-ink-body">{tx(text('Test version. Reading of League of Legends has only been checked on drawn pictures, not yet on real recordings. Compare the numbers with the video before you rely on them.', 'Test verzija. Čitanje League of Legends snimaka provjereno je samo na crtanim slikama, još ne na pravim snimcima. Uporedi brojeve sa videom prije nego što se osloniš na njih.'))}</p>}
      {report.warnings.length > 0 && <ul className="rounded-lg border border-line bg-obsidian-card px-4 py-2.5 text-[13px] leading-snug text-ink-body">{report.warnings.map((w) => <li key={w}>{tx(warningText(w))}</li>)}</ul>}

      <div ref={top} className="grid items-start gap-4 min-[1150px]:grid-cols-[68fr_32fr]">
        <Panel title={text('Recording', 'Snimak')}>
          <Player id={rec.id} width={report.video.width} height={report.video.height} fps={report.video.fps} duration={duration} marks={marks} seek={seek} onTime={setT} shapes={drawn} tool={tool} busy={busy} reload={reload}
            onDraw={(s) => setShapes((o) => (o.length < 40 ? [...o, s] : o))} onPlayable={() => void wrap(() => api.playable(rec.id)).then(() => setReload((x) => x + 1))} />
          <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1 border-t border-line pt-3 text-[13px]" aria-label={tx(text('On the screen at this moment', 'Na ekranu u ovom trenutku'))}>
            {facts.map((f) => <div key={f.label.en} className="flex gap-1.5" title={`${mmss(f.t)}, ${Math.round(f.confidence * 100)}%`}><dt className="text-ink-muted">{tx(f.label)}</dt><dd className="num font-semibold text-ink">{f.value}</dd></div>)}
            {!facts.length && <Empty>{tx(text('Nothing was readable at this moment.', 'U ovom trenutku ništa nije čitljivo.'))}</Empty>}
          </dl>
          <form className="mt-3 flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void save({ t, text: words, shapes, board: null }).then((ok) => { if (ok) { setWords(''); setShapes([]); setTool(null); } }); }}>
            <Field label={text(`Note at ${mmss(t)}`, `Bilješka u ${mmss(t)}`)}><textarea className={cx(input, '!h-auto min-h-[60px] py-1.5')} maxLength={1000} value={words} onChange={(e) => setWords(e.target.value)} /></Field>
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex overflow-hidden rounded-lg border border-line" role="group" aria-label={tx(text('Draw on the picture', 'Crtaj po slici'))}>
                {TOOLS.map((x) => <button key={x.id} type="button" aria-pressed={tool === x.id} onClick={() => setTool(tool === x.id ? null : x.id)} className={cx('h-9 px-3 text-[13px] font-semibold', tool === x.id ? 'bg-brand-primary/25 text-ink' : 'text-ink-muted hover:text-ink')}>{tx(x.t)}</button>)}
              </div>
              {shapes.length > 0 && <button type="button" className={button} onClick={() => setShapes(shapes.slice(0, -1))}>{tx(text('Undo drawing', 'Poništi crtež'))}</button>}
              <button type="submit" className={cx(primary, 'ml-auto')} disabled={busy || (!words.trim() && !shapes.length)}>{tx(text('Save the note', 'Sačuvaj bilješku'))}</button>
            </div>
          </form>
        </Panel>

        <Panel title={text('Moments to watch', 'Trenuci za gledanje')}>
          {clips.length ? (
            <>
              {present.length > 1 && <div className="mb-3"><Chips label={tx(text('Kind', 'Vrsta'))} value={kind} onPick={setKind} items={[{ id: 'all', label: tx(text('All', 'Sve')) }, ...present.map((k) => ({ id: k as string, label: tx(kindName(k)) }))]} /></div>}
              <ul className="flex max-h-[420px] flex-col gap-1.5 overflow-y-auto pr-1">
                {shown.map((c) => (
                  <li key={c.id}>
                    <button type="button" aria-pressed={clip?.id === c.id} onClick={() => { setClip(c); jump(c.start, { until: c.end, play: true }); }} className={cx('w-full rounded-lg border px-3 py-2 text-left transition', clip?.id === c.id ? 'border-brand-accent bg-brand-primary/15' : 'border-line bg-obsidian-raised hover:border-brand-active')}>
                      <span className="flex items-baseline justify-between gap-2"><strong className="text-[13px] text-ink">{tx(kindName(c.kind))}{c.events[0]!.stage ? ` ${c.events[0]!.stage}` : ''}</strong><span className="num text-[12.5px] text-ink-muted">{mmss(c.start)}–{mmss(c.end)}</span></span>
                      {(c.kind === 'combat' && isSure(c) ? [] : c.events.slice(0, 3)).map((e, i) => <span key={i} className="mt-0.5 block text-[12.5px] leading-snug text-ink-body">{tx(describe(e, item))}</span>)}
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : <Empty>{tx(text('No such moments were found. You can still watch the recording and write notes.', 'Takvi trenuci nijesu nađeni. I dalje možeš gledati snimak i pisati bilješke.'))}</Empty>}
          {clip && (
            <div className="mt-3 border-t border-line pt-3">
              <p className="text-[13px] font-semibold text-ink">{tx(text('Ask yourself', 'Zapitaj se'))}</p>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-[13px] leading-snug text-ink-body">{questions(clip).map((q) => <li key={q.en}>{tx(q)}</li>)}</ul>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className={button} onClick={() => jump(clip.start, { until: clip.end, play: true })}>{tx(text('Watch again', 'Gledaj ponovo'))}</button>
                <button type="button" className={button} disabled={busy} onClick={() => void wrap(() => api.clip(rec.id, clip.start, clip.end)).then((r) => { if (r) { say(text('The clip is saved on this computer.', 'Isječak je sačuvan na ovom računaru.')); void api.showClips().catch(() => undefined); } })}>{tx(text('Save as a file', 'Sačuvaj kao fajl'))}</button>
              </div>
            </div>
          )}
        </Panel>
      </div>

      {notes.length > 0 && (
        <Panel title={text('Your notes', 'Tvoje bilješke')}>
          <ul className="flex flex-col divide-y divide-line">
            {notes.map((n) => (
              <li key={n.id} className="py-2.5">
                <div className="flex items-baseline gap-3">
                  <button type="button" className="num shrink-0 rounded-md border border-line bg-obsidian-raised px-1.5 text-[12.5px] font-semibold text-brand-soft hover:border-brand-active" onClick={() => jump(n.t)}>{mmss(n.t)}</button>
                  <p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-[13.5px] leading-snug text-ink-body">{n.text || tx(n.board ? text('Other version of the board', 'Druga verzija table') : text('Drawing', 'Crtež'))}</p>
                  {n.board && <button type="button" aria-expanded={open === n.id} className="text-[12.5px] font-semibold text-brand-soft hover:underline" onClick={() => setOpen(open === n.id ? null : n.id)}>{tx(open === n.id ? text('Close', 'Zatvori') : text('Board', 'Tabla'))}</button>}
                  <button type="button" className="text-[12.5px] font-semibold text-ink-muted hover:text-ink" disabled={busy} onClick={() => void wrap(async () => { await vision.removeNote(rec.id, n.id); await refresh(); })}>{tx(text('Delete', 'Obriši'))}</button>
                </div>
                {n.board && open === n.id && <div className="mt-3 flex flex-wrap gap-8"><PlacedGrid units={n.board.before} item={item} label={tx(text('Board in the recording', 'Tabla sa snimka'))} /><PlacedGrid units={n.board.after} moved={movedKeys(n.board.before, n.board.after)} item={item} label={tx(text('Other version of the board', 'Druga verzija table'))} /></div>}
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {board && (
        <Panel title={text('Other positions', 'Drugi raspored')}>
          <AltBoard key={board.timestamp_seconds} board={board} item={item} onSave={(before, after) => void save({ t: board.timestamp_seconds, text: '', shapes: [], board: { t: board.timestamp_seconds, before, after } }).then((ok) => { if (ok) say(text('Saved in your notes.', 'Sačuvano u bilješkama.')); })} />
        </Panel>
      )}

      <Official game={game} stored={stored} report={report} clip={clip} refresh={refresh} wrap={wrap} busy={busy} say={say} />

      <Panel title={text('Details', 'Detalji')}>
        <div className="flex flex-col gap-3">
          <Fold title={text(`Everything that was found (${report.events.length})`, `Sve što je nađeno (${report.events.length})`)}>
            <ul className="flex max-h-[360px] flex-col gap-1 overflow-y-auto">{report.events.map((e, i) => <li key={i} className="flex items-baseline gap-2 text-[13px] leading-snug text-ink-body"><button type="button" className="num shrink-0 rounded-md border border-line bg-obsidian-raised px-1.5 text-[12.5px] font-semibold text-brand-soft hover:border-brand-active" onClick={() => { setClip(null); jump(e.t); }}>{mmss(e.t)}</button><span><strong className="text-ink">{tx(kindName(e.kind))}</strong> {tx(describe(e, item))}</span></li>)}</ul>
          </Fold>
          <Fold title={text('Length of the clips', 'Dužina isječaka')}><Lengths game={game} windows={windows} busy={busy} onChange={(k, w) => void wrap(async () => { await vision.setWindow(k, w); await refresh(); })} /></Fold>
          {game === 'tft' && <Fold title={text('Teach unit names', 'Nauči imena jedinica')}><Labels id={rec.id} game={game} t={t} report={report} ratio={`${report.video.width} / ${report.video.height}`} names={lab ? [...new Set(lab.set.data.units.map((u) => u.name))] : []} wrap={wrap} busy={busy} /></Fold>}
          <Fold title={text('How well each part is checked', 'Koliko je šta provjereno')}><Checked report={report} /></Fold>
        </div>
      </Panel>
    </div>
  );
}

function Fold({ title, children }: { title: Text; children: React.ReactNode }) {
  const tx = useText(), [open, setOpen] = useState(false);
  return <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}><summary className="cursor-pointer text-[13px] font-semibold text-ink-body">{tx(title)}</summary>{open && <div className="mt-3">{children}</div>}</details>;
}

function Lengths({ game, windows, busy, onChange }: { game: GameKind; windows: Record<string, Window>; busy: boolean; onChange: (kind: string, w: Window | null) => void }) {
  const tx = useText();
  return (
    <div className="flex flex-col gap-2">
      {CLIP_KINDS[game].map((k) => { const w = windows[k] ?? WINDOWS[k]!; return (
        <div key={k} className="flex flex-wrap items-center gap-2 text-[13px] text-ink-body">
          <span className="w-44">{tx(kindName(k))}</span>
          {(['before', 'after'] as const).map((s) => <label key={s} className="flex items-center gap-1.5 text-ink-muted">{tx(s === 'before' ? text('seconds before', 'sekundi prije') : text('after', 'poslije'))}<NumberInput className="!w-20" min={0} max={120} value={w[s]} onChange={(v) => { if (v !== null && v !== w[s]) onChange(k, { ...w, [s]: v }); }} /></label>)}
          {windows[k] && <button type="button" className="text-[12.5px] font-semibold text-brand-soft hover:underline" disabled={busy} onClick={() => onChange(k, null)}>{tx(text('Default', 'Početno'))}</button>}
        </div>
      ); })}
    </div>
  );
}

const LEVEL: Record<ReturnType<typeof coverage>, Text> = { real: text('Checked on real recordings', 'Provjereno na pravim snimcima'), synthetic: text('Checked only on drawn pictures', 'Provjereno samo na crtanim slikama'), experimental: text('Experiment, not used in the review', 'Eksperiment, ne koristi se u pregledu'), not_implemented: text('Not read', 'Ne čita se') };
function Checked({ report }: { report: VisionReport }) {
  const tx = useText(), names = Object.keys(report.fields._coverage ?? {});
  return <div className="grid gap-3 md:grid-cols-2">{(Object.keys(LEVEL) as (keyof typeof LEVEL)[]).map((l) => { const x = names.filter((n) => coverage(report, n) === l); return x.length ? <div key={l}><p className="text-[13px] font-semibold text-ink">{tx(LEVEL[l])}</p><p className="mt-0.5 text-[13px] leading-snug text-ink-muted">{x.map((n) => n.replace(/_/g, ' ')).join(', ')}</p></div> : null; })}</div>;
}

const WHY: Record<Exclude<LinkResult['why'], 'found'>, Text> = {
  none: text('None of your saved matches fits this recording without doubt.', 'Nijedan tvoj sačuvani meč ne odgovara snimku bez sumnje.'), several: text('More than one saved match fits.', 'Odgovara više sačuvanih mečeva.'),
  too_little: text('The recording does not show enough to find the match by itself.', 'Na snimku se ne vidi dovoljno da se meč sam nađe.'), edited: text('An edited video is not connected by itself.', 'Montiran video se ne povezuje sam.'),
};
type Match = { matchId: string; playerId: string; label: string; lol?: LolCandidate; tft?: MatchSummary };

/** The official data of the same match, when it is certain or the user says which one it is. */
function Official({ game, stored, report, clip, refresh, wrap, busy, say }: { game: GameKind; stored: StoredRecording; report: VisionReport; clip: Clip | null; refresh: () => Promise<void>; wrap: Wrap; busy: boolean; say: (t: Text) => void }) {
  const tx = useText(), dd = useDDragon(), saved = useSaved();
  const [all, setAll] = useState<Match[] | null>(null), [pick, setPick] = useState('');
  const link = stored.games.find((g) => g.index === report.game_index)?.link ?? null;
  useEffect(() => {
    let live = true;
    void (async () => {
      const app = await import('../../intelligence/app');
      const date = (x: number | null) => (x ? new Date(x).toLocaleString() : '?');
      const list: Match[] = game === 'lol'
        ? (await app.lol.records()).map((r) => { const c: LolCandidate = { matchId: r.record.identity.matchId, playerId: r.playerId, playedAt: r.record.playedAt, record: r.record, championKey: dd.champion(r.championId)?.id ?? null }, me = r.record.participants.find((p) => p.id === r.record.me); return { matchId: c.matchId, playerId: c.playerId, lol: c, label: `${date(c.playedAt)} · ${dd.championName(r.championId)} ${me?.kills ?? '?'}/${me?.deaths ?? '?'}/${me?.assists ?? '?'}` }; })
        : (await app.data.matches(undefined, 'tft')).map((m) => ({ matchId: m.identity.matchId, playerId: m.playerId, tft: m, label: `${date(m.playedAt)} · ${m.stats.game === 'tft' && m.stats.placement ? `#${m.stats.placement}` : '?'}` }));
      if (live) setAll(list);
    })().catch((e) => { console.warn('[vision]', e); if (live) setAll([]); });
    return () => { live = false; };
  }, [game, dd]);
  const found = useMemo<LinkResult | null>(() => (all ? (game === 'lol' ? linkLol(report, all.flatMap((m) => m.lol ?? [])) : linkTft(report, all.flatMap((m) => m.tft ?? []))) : null), [all, game, report]);
  const set = (l: { matchId: string; playerId: string } | null, by: 'data' | 'user') => void wrap(async () => { await vision.link(stored.recording.id, report.game_index, l && { matchId: l.matchId, playerId: l.playerId, by }); await refresh(); });
  if (!all || !found) return null;
  const now = link ? all.find((m) => m.matchId === link.matchId && m.playerId === link.playerId) ?? null : null;
  const from = clip && at(report, 'clock', clip.start, 20), clock = from && typeof from.value === 'number' ? from.value + (clip.start - from.t) : null;
  const official = now?.lol && clip && clock !== null ? officialAround(now.lol.record, clock, clock + clip.end - clip.start) : null;
  const log = now?.tft ? roundLog(report, { matchId: now.matchId, playerId: now.playerId, playedAt: null }) : null;
  const old = now?.tft ? saved.file?.logs.find((l) => l.matchId === now.matchId && l.playerId === now.playerId) : undefined;
  const fresh = log?.rounds.filter((r) => !old?.rounds.some((o) => o.round === r.round)) ?? [];
  return (
    <Panel title={text('Official match', 'Zvanični meč')}>
      {link ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-[13.5px] text-ink-body">{now ? now.label : tx(text('The connected match is no longer saved.', 'Povezani meč više nije sačuvan.'))} <span className="text-ink-muted">({tx(link.by === 'data' ? text('found by the data', 'nađen po podacima') : text('chosen by you', 'izabrao si ga ti'))})</span></p>
          <button type="button" className={button} disabled={busy} onClick={() => set(null, 'user')}>{tx(text('Disconnect', 'Prekini vezu'))}</button>
          {now?.tft && fresh.length > 0 && !untested(report) && <button type="button" className={button} disabled={busy} onClick={() => void saved.run((x) => x.saveLog({ ...log!, source: old?.source ?? 'recording', rounds: [...(old?.rounds ?? []), ...fresh].sort((a, b) => a.round.localeCompare(b.round)) })).then((ok) => { if (ok) say(text(`${fresh.length} rounds are in the economy review of this match (Post-game Coach). What you typed yourself is unchanged.`, `Rundi dodato u pregled ekonomije ovog meča (Post-game Coach): ${fresh.length}. Ono što si sam upisao nije mijenjano.`)); })}>{tx(text(`Use ${fresh.length} rounds in the economy review`, `Iskoristi runde u pregledu ekonomije (${fresh.length})`))}</button>}
        </div>
      ) : found.match ? (
        <div className="flex flex-col gap-2">
          <p className="text-[13.5px] text-ink-body">{tx(text('This looks like', 'Ovo izgleda kao'))} <strong className="text-ink">{all.find((m) => m.matchId === found.match!.matchId && m.playerId === found.match!.playerId)?.label}</strong>. {found.reasons.map((r) => tx(r)).join(' ')}</p>
          <div><button type="button" className={primary} disabled={busy} onClick={() => set(found.match, 'data')}>{tx(text('Connect', 'Poveži'))}</button></div>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <Empty>{tx(all.length ? WHY[found.why as keyof typeof WHY] : text('There are no saved matches to compare with yet.', 'Još nema sačuvanih mečeva za poređenje.'))}</Empty>
          {all.length > 0 && <div className="flex flex-wrap items-end gap-2"><Field label={text('Choose it yourself', 'Izaberi sam')}><select className={input} value={pick} onChange={(e) => setPick(e.target.value)}><option value="">–</option>{all.map((m) => <option key={`${m.playerId}|${m.matchId}`} value={`${m.playerId}|${m.matchId}`}>{m.label}</option>)}</select></Field><button type="button" className={button} disabled={busy || !pick} onClick={() => set(all.find((m) => `${m.playerId}|${m.matchId}` === pick) ?? null, 'user')}>{tx(text('Connect', 'Poveži'))}</button></div>}
        </div>
      )}
      {saved.error && <p role="alert" className="mt-2 text-[13px] text-status-danger-text">{tx(saved.error)}</p>}
      {official && official.length > 0 && (
        <div className="mt-3 border-t border-line pt-3">
          <p className="text-[13px] font-semibold text-ink">{tx(text('Written down by Riot during this clip', 'Riot je zabilježio tokom ovog isječka'))}</p>
          <ul className="mt-1 space-y-1 text-[13px] leading-snug text-ink-body">{official.map((o, i) => <li key={i} className="flex gap-2"><span className="num text-ink-muted">{mmss(o.tMs / 1000)}</span><span>{tx(o.text)}{o.knowledge === 'not_known' && <span className="text-ink-muted"> {tx(text('You may not have known this at the time.', 'Možda to tada nijesi znao.'))}</span>}</span></li>)}</ul>
          <p className="mt-1.5 text-[12.5px] leading-snug text-ink-muted">{tx(text('This was written after the game. Judge the play by what you could see in the video.', 'Ovo je zapisano poslije partije. Potez ocjenjuj po onome što se moglo vidjeti na videu.'))}</p>
        </div>
      )}
    </Panel>
  );
}
