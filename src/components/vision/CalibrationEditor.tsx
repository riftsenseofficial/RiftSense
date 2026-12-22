import { useState } from 'react';
import { text } from '../../intelligence/lol';
import type { Region } from '../../intelligence/vision';
import { useText } from '../lolcoach/shared';
import { button, Field, input, NumberInput, primary } from '../theory/parts';
import { api, errorText, fileUrl, type GameKind, type Preview } from './bridge';
import Boxes from './boxes';

/** Where every part of the interface was found, drawn over the recording. A correction by hand always wins and is kept for this recording. */
export default function CalibrationEditor({ id, game, t, onSaved, wrap, busy }: { id: string; game: GameKind; t: number; onSaved: () => void; wrap: <T>(f: () => Promise<T>) => Promise<T | null>; busy: boolean }) {
  const tx = useText();
  const [p, setP] = useState<Preview | null>(null), [n, setN] = useState(0), [own, setOwn] = useState<Record<string, Region>>({}), [chosen, setChosen] = useState<string | null>(null), [hud, setHud] = useState<number | null>(null);
  const load = async (o: Parameters<typeof api.calibrate>[1]) => { const r = await wrap(() => api.calibrate(id, o)); if (r) { setP(r); setN(Date.now()); setOwn({}); } return r; };
  const edited = Object.keys(own).length > 0, st = p?.calibration.status;
  const names = p ? Object.keys(p.regions) : [];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <button type="button" className={button} disabled={busy} onClick={() => void load({ game, t, ...(hud ? { hud_scale: hud / 100 } : {}) })}>{tx(text('Find the interface', 'Nađi interfejs'))}</button>
        {game === 'lol' && <Field label={text('HUD scale, if you know it (%)', 'HUD scale, ako ga znaš (%)')} className="w-52"><NumberInput value={hud} onChange={setHud} min={50} max={150} placeholder="–" /></Field>}
        {p && <Field label={text('Region', 'Regija')}><select className={input} value={chosen ?? ''} onChange={(e) => setChosen(e.target.value || null)}><option value="">–</option>{names.map((x) => <option key={x} value={x}>{x.replace(/_/g, ' ')}{own[x] ? ' *' : ''}</option>)}</select></Field>}
        {p && <button type="button" className={primary} disabled={busy || !edited} onClick={() => void load({ game, t: p.t, manual: { base: p.calibration, overrides: own } }).then((r) => { if (r) onSaved(); })}>{tx(text('Save corrections', 'Sačuvaj ispravke'))}</button>}
      </div>
      {p && (
        <>
          <p role="status" className="text-[13px] leading-snug text-ink-body">
            {tx(st === 'ok' ? text(`Found by ${p.calibration.anchors_found.length} texts on the screen.`, `Nađeno pomoću tekstova na ekranu: ${p.calibration.anchors_found.length}.`)
              : st === 'manual' ? text('Your own correction. Analyse the recording again to use it.', 'Tvoja ispravka. Pokreni analizu ponovo da se koristi.')
              : st === 'partial' ? text('Only a part was found. Check that the frames cover the numbers.', 'Nađen je samo dio. Provjeri da li okviri pokrivaju brojeve.')
              : errorText('no_interface'))}
          </p>
          {p.preview && <Boxes src={fileUrl(p.preview, n)} alt={tx(text('Picture from the recording', 'Slika sa snimka'))} ratio={`${p.video.width} / ${p.video.height}`} chosen={chosen} onChoose={setChosen}
            boxes={names.map((x) => ({ id: x, r: own[x] ?? p.regions[x]!, label: x.replace(/_/g, ' '), faint: !p.regions[x]!.anchor }))} onChange={(x, { x: left, y, w, h }) => setOwn((o) => ({ ...o, [x]: { x: left, y, w, h } }))} />}
          <p className="text-[12.5px] leading-snug text-ink-muted">{tx(text('Click a frame to choose it. Drag it, pull its corner, or use the arrow keys. Yellow frames are the texts used to find the rest.', 'Klikni na okvir da ga izabereš. Prevuci ga, povuci mu ugao ili koristi strelice. Žuti okviri su tekstovi pomoću kojih se nalazi ostalo.'))}</p>
        </>
      )}
    </div>
  );
}
