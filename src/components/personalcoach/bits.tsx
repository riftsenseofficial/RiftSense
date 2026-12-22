import { useEffect, useState } from 'react';
import type { FactRef } from '../../intelligence/coach';
import { clock, text, type Text } from '../../intelligence/lol';
import { seekOf, type VisionReport } from '../../intelligence/vision';
import { Empty, Panel, useText } from '../lolcoach/shared';
import TimelineView from '../lolcoach/TimelineView';
import { button } from '../theory/parts';
import { api, errorText, mmss } from '../vision/bridge';
import Player from '../vision/Player';
import type { Coach } from './useCoach';

export interface Spot { matchId: string; tMs: number | null; round: string | null }

/** "Nocturne, 3 Dec" or "Place 6, 3 Dec": enough to recognise the match. */
export function matchName(c: Coach, matchId: string, lang: 'en' | 'sr'): string {
  const m = c.loaded.matches.find((x) => x.identity.matchId === matchId);
  const what = m?.stats.game === 'lol' ? c.names.champion(m.stats.championId ?? 0) : m?.stats.game === 'tft' && m.stats.placement ? (lang === 'sr' ? `${m.stats.placement}. mjesto` : `Place ${m.stats.placement}`) : lang === 'sr' ? 'Meč' : 'Match';
  return m?.playedAt ? `${what}, ${new Date(m.playedAt).toLocaleDateString(lang === 'sr' ? 'sr-Latn' : 'en-GB', { day: 'numeric', month: 'short' })}` : what;
}

const pin = 'num shrink-0 rounded-md border border-line bg-obsidian-raised px-1.5 text-[12.5px] font-semibold text-brand-soft transition hover:border-brand-active focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent';
/** Where a fact comes from: the moment when there is one, otherwise the match. */
export function Source({ spot, c, lang, onOpen }: { spot: Spot; c: Coach; lang: 'en' | 'sr'; onOpen: (s: Spot) => void }) {
  const tx = useText(), when = spot.tMs !== null ? clock(spot.tMs) : spot.round;
  return <button type="button" className={pin} title={`${matchName(c, spot.matchId, lang)}. ${tx(text('Show', 'Prikaži'))}`} onClick={() => onOpen(spot)}>{when ? `${matchName(c, spot.matchId, lang)} · ${when}` : matchName(c, spot.matchId, lang)}</button>;
}
export const spotOf = (f: FactRef): Spot | null => (f.matchId === null ? null : { matchId: f.matchId, tMs: f.tMs, round: f.round });

/** One moment: the recording when there is one, and the match on its timeline. */
export function MomentPanel({ spot, c, onClose, onOpenMatch }: { spot: Spot; c: Coach; onClose: () => void; onOpenMatch?: (gameId: number) => void }) {
  const tx = useText(), f = c.facts!, full = f.game === 'lol' ? f.full.find((x) => x.record.identity.matchId === spot.matchId) : undefined;
  const rec = f.recordings.flatMap((r) => r.games.filter((g) => g.link?.matchId === spot.matchId).map((g) => ({ id: r.recording.id, game: g.index })))[0];
  const gameId = Number(spot.matchId.split('_').pop());
  return (
    <Panel title={text(`Moment: ${matchName(c, spot.matchId, 'en')}`, `Trenutak: ${matchName(c, spot.matchId, 'sr')}`)}>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-2">
          <button type="button" className={button} onClick={onClose}>{tx(text('Close', 'Zatvori'))}</button>
          {f.game === 'lol' && onOpenMatch && Number.isFinite(gameId) && <button type="button" className={button} onClick={() => onOpenMatch(gameId)}>{tx(text('Open the whole match', 'Otvori cijeli meč'))}</button>}
        </div>
        {rec && <Recording key={`${rec.id}${rec.game}`} id={rec.id} game={rec.game} spot={spot} />}
        {full ? <TimelineView key={`${spot.matchId}${spot.tMs}`} report={full.report} record={full.record} focusMs={spot.tMs} />
          : !rec && <Empty>{tx(f.game === 'tft'
            ? text('TFT matches have no timeline. Add a recording of this match in Video review to see the round here.', 'TFT mečevi nemaju timeline. Dodaj snimak ovog meča u Pregledu snimka da ovdje vidiš rundu.')
            : text('Only the newest matches are kept with their timeline. Open the whole match to load this one again.', 'Samo najnoviji mečevi se čuvaju sa timeline-om. Otvori cijeli meč da se ovaj ponovo učita.'))}</Empty>}
      </div>
    </Panel>
  );
}

export function Recording({ id, game, spot }: { id: string; game: number; spot: Spot }) {
  const tx = useText(), [report, setReport] = useState<VisionReport | null | undefined>(undefined), [fail, setFail] = useState<Text | null>(null), [n, setN] = useState(0), [busy, setBusy] = useState(false), [saved, setSaved] = useState(false);
  useEffect(() => { let live = true; api.report(id, game).then((r) => { if (live) setReport(r); }, (e: unknown) => { if (live) { setReport(null); setFail(errorText(e)); } }); return () => { live = false; }; }, [id, game]);
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setFail(null); try { await f(); return true; } catch (e) { setFail(errorText(e)); return false; } finally { setBusy(false); } };
  if (report === undefined) return <Empty>{tx(text('Loading the recording…', 'Učitavam snimak…'))}</Empty>;
  if (report === null) return <Empty>{tx(fail ?? text('This recording has not been analysed yet.', 'Ovaj snimak još nije analiziran.'))}</Empty>;
  const at = seekOf(report, spot);
  return (
    <div className="flex max-w-[760px] flex-col gap-2">
      {at ? (
        <Player id={id} width={report.video.width} height={report.video.height} fps={report.video.fps} duration={report.video.duration ?? report.range[1]} marks={[{ t: at.at, label: spot.round ?? clock(spot.tMs!), tone: 'event' }]}
          seek={{ t: at.from, until: at.to, n: 1 }} onTime={() => undefined} shapes={[]} tool={null} onDraw={() => undefined} busy={busy} onPlayable={() => void run(() => api.playable(id)).then((ok) => ok && setN((x) => x + 1))} reload={n} />
      ) : <Empty>{tx(text('The clock could not be read near this moment, so the place in the recording is not known.', 'Sat se blizu ovog trenutka nije mogao pročitati, pa mjesto u snimku nije poznato.'))}</Empty>}
      {at && <div className="flex flex-wrap items-center gap-3"><button type="button" className={button} disabled={busy} onClick={() => void run(() => api.clip(id, at.from, at.to)).then(setSaved)}>{tx(text(`Save clip ${mmss(at.from)} to ${mmss(at.to)}`, `Sačuvaj klip ${mmss(at.from)} do ${mmss(at.to)}`))}</button>
        {saved && <button type="button" className={button} onClick={() => void api.showClips()}>{tx(text('Show saved clips', 'Prikaži sačuvane klipove'))}</button>}</div>}
      {fail && <p role="alert" className="text-[13px] text-status-danger-text">{tx(fail)}</p>}
    </div>
  );
}
