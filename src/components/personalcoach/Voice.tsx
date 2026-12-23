import { useEffect, useState } from 'react';
import { openPaywall } from '../../coach/paywall';
import { text, type Text } from '../../intelligence/lol';
import { PROBLEMS, VoiceProblem, loopbackUrl, spread, type TurnTimes, type VoiceSettings } from '../../intelligence/voice';
import { accelFromEvent } from '../../overlay/hotkeys';
import { forget, pipeline, useVoice } from '../../voicecoach/controller';
import { devices, setLoudness, testMic, type Devices } from '../../voicecoach/devices';
import { checkAccess, clearTimes, setTalk, setVoiceCoach, useAccess, useHotkeyError, useTimes, useVoiceCoach } from '../../voicecoach/store';
import { Empty, Panel, useText } from '../lolcoach/shared';
import { cell, Table } from '../tft/lab/ui';
import { button, Field, input, primary, Toggle } from '../theory/parts';
import type { Section } from './PersonalCoach';

const HOTKEY: Record<string, Text> = {
  invalid: text('This shortcut cannot be used.', 'Ova prečica se ne može koristiti.'), reserved: text('Another part of RiftSense uses this shortcut.', 'Ovu prečicu koristi drugi dio RiftSense-a.'), taken: text('Another program uses this shortcut.', 'Ovu prečicu koristi drugi program.'),
};
const STEPS: [keyof TurnTimes, Text][] = [
  ['stt', text('Speech recognised', 'Govor prepoznat')], ['context', text('Facts found', 'Podaci nađeni')], ['firstText', text('First text', 'Prvi tekst')], ['firstAudio', text('First sound', 'Prvi zvuk')], ['total', text('Whole answer', 'Cijeli odgovor')],
];
const TRY = { en: 'This is how I sound when we go through your matches.', sr: 'Ovako zvučim kad prolazimo kroz tvoje mečeve.' };
const sec = (ms: number, lang: 'en' | 'sr') => `${(ms / 1000).toLocaleString(lang === 'sr' ? 'sr-Latn' : 'en-GB', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;

export default function Voice({ c, lang }: Section) {
  const tx = useText(), s = useVoiceCoach(), access = useAccess(), v = useVoice(), [list, setList] = useState<Devices>({ mics: [], outputs: [] }), [mic, setMic] = useState<Text | null>(null), [asking, setAsking] = useState(false), [gone, setGone] = useState<Text | null>(null);
  const consent = s.consentAt !== null, st = access.status, set = setVoiceCoach;
  useEffect(() => { void checkAccess(true); }, []);
  useEffect(() => {
    const load = () => { void devices().then(setList); };
    load();
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    navigator.mediaDevices?.addEventListener('devicechange', load);
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    return () => navigator.mediaDevices?.removeEventListener('devicechange', load);
  }, [consent]);
  const check = async (id: string | null) => {
    try { const r = await testMic(id); setMic(r.fellBack ? text('The chosen microphone is not connected, so the default one is used.', 'Izabrani mikrofon nije povezan, pa se koristi podrazumijevani.') : text('The microphone works.', 'Mikrofon radi.')); }
    catch (e) { setMic(PROBLEMS[e instanceof VoiceProblem ? e.code : 'unavailable']!); }
    setList(await devices());
  };
  const erase = async () => {
    forget(); clearTimes(); setTalk(null); setAsking(false);
    let n = 0;
    if (!await c.change(async (x) => { n = await x.removeSpoken(c.id); })) return;
    setGone(n ? text(`Deleted. Questions asked by voice: ${n}.`, `Obrisano. Pitanja postavljenih glasom: ${n}.`) : text('Deleted. No conversation had a question asked by voice.', 'Obrisano. Nijedan razgovor nije imao pitanje postavljeno glasom.'));
  };
  const voices = st?.voices.filter((x) => x.lang === s.lang) ?? [], buy = access.state === 'no' && (access.code === 'upgrade_required' || access.code === 'subscription_required');
  return (
    <div className="flex flex-col gap-4">
      <Panel title={text('Voice coach', 'Glasovni trener')} note={text('Ask by voice about your finished matches, champions, items, runes, TFT rules and saved simulations, or say which page to open.', 'Pitaj glasom o svojim završenim mečevima, šampionima, itemima, runama, TFT pravilima i sačuvanim simulacijama, ili reci koju stranicu da otvorim.')}>
        <div className="flex flex-col gap-3 text-[13.5px] leading-snug text-ink-body">
          {buy && <div className="flex flex-wrap items-center gap-3"><p className="text-ink">{tx(PROBLEMS.upgrade_required!)}</p><button type="button" className={primary} onClick={() => void openPaywall('coach')}>{tx(text('See packages', 'Pogledaj pakete'))}</button></div>}
          {access.state === 'no' && !buy && <div className="flex flex-wrap items-center gap-3"><p role="alert" className="text-status-warning-text">{tx(PROBLEMS[access.code ?? ''] ?? PROBLEMS.offline!)}</p><button type="button" className={button} onClick={() => void checkAccess(true)}>{tx(text('Try again', 'Pokušaj ponovo'))}</button></div>}
          <p className="max-w-[80ch]">{tx(s.provider === 'local'
            ? text('The microphone is open only while you hold the key or the button. The recording goes to the speech program on this computer. If written answers are on, your question as text and the facts it needs go to the RiftSense server.', 'Mikrofon je otvoren samo dok držiš taster ili dugme. Snimak ide programu za govor na ovom računaru. Ako su uključeni pisani odgovori, tvoje pitanje kao tekst i činjenice koje mu trebaju idu na RiftSense server.')
            : text('The microphone is open only while you hold the key or the button. That recording goes to the RiftSense server and its speech service, is turned into text, and is not stored by RiftSense. The text of the answer, which can contain facts from your matches, goes to a speech service to be spoken.', 'Mikrofon je otvoren samo dok držiš taster ili dugme. Taj snimak ide na RiftSense server i njegov servis za govor, pretvara se u tekst i RiftSense ga ne čuva. Tekst odgovora, u kojem mogu biti činjenice iz tvojih mečeva, ide servisu za govor da bi se izgovorio.'))}</p>
          <div className="flex flex-wrap items-center gap-3">
            {consent ? <button type="button" className={button} onClick={() => { pipeline.interrupt(); set({ consentAt: null }); setMic(null); }}>{tx(text('Turn the microphone off', 'Isključi mikrofon'))}</button>
              : <button type="button" className={primary} disabled={buy} onClick={() => { set({ consentAt: Date.now() }); void check(s.micId); }}>{tx(text('I agree, allow the microphone', 'Slažem se, dozvoli mikrofon'))}</button>}
            {mic && <p role="status" className="text-ink-body">{tx(mic)}</p>}
          </div>
        </div>
      </Panel>

      <Panel title={text('Settings', 'Podešavanja')}>
        <div className="grid gap-x-6 gap-y-4 min-[900px]:grid-cols-3">
          <Field label={text('Language you speak', 'Jezik na kojem govoriš')}><select className={input} value={s.lang} onChange={(e) => set({ lang: e.target.value as VoiceSettings['lang'] })}><option value="sr">{tx(text('Serbian', 'Srpski'))}</option><option value="en">{tx(text('English', 'Engleski'))}</option></select></Field>
          <Field label={text('Microphone', 'Mikrofon')}><Pick value={s.micId} list={list.mics} disabled={!consent} onPick={(micId) => { set({ micId }); void check(micId); }} /></Field>
          <Field label={text('Speaker', 'Zvučnik')}><Pick value={s.outputId} list={list.outputs} onPick={(outputId) => set({ outputId })} /></Field>
          <Field label={text('Voice', 'Glas')}><select className={input} disabled={s.provider === 'local' || !voices.length} value={s.voice[s.lang] ?? ''} onChange={(e) => set({ voice: { ...s.voice, [s.lang]: e.target.value || null } })}><option value="">{tx(text('Standard', 'Standardni'))}</option>{voices.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
          <Field label={text(`Speed: ${s.speed.toFixed(2)}×`, `Brzina: ${s.speed.toFixed(2)}×`)}><input type="range" min={0.75} max={1.5} step={0.05} value={s.speed} onChange={(e) => set({ speed: Number(e.target.value) })} className="h-9 accent-[#7B5CFA]" /></Field>
          <Field label={text(`Volume: ${Math.round(s.volume * 100)}%`, `Jačina: ${Math.round(s.volume * 100)}%`)}><input type="range" min={0} max={1} step={0.05} value={s.volume} onChange={(e) => { const volume = Number(e.target.value); set({ volume }); setLoudness(volume); }} className="h-9 accent-[#7B5CFA]" /></Field>
          <Hotkey value={s.hotkey} onSet={(hotkey) => set({ hotkey })} />
          <div className="flex items-end pb-2"><Toggle on={s.spoken} onChange={(spoken) => set({ spoken })} label={text('Speak the answers', 'Izgovaraj odgovore')} /></div>
          <div className="flex items-end"><button type="button" className={button} disabled={!s.spoken || access.state !== 'ok' || v.phase !== 'idle'} onClick={() => void pipeline.sample(TRY[s.lang])}>{tx(text('Hear the voice', 'Poslušaj glas'))}</button></div>
        </div>
        {v.mute && <p className="mt-3 text-[13px] text-status-warning-text">{tx(text('The voice could not be played.', 'Glas nije mogao da se pusti.'))}</p>}
      </Panel>

      <Panel title={text('Speech on this computer', 'Govor na ovom računaru')} note={text('Optional. If you run a speech program such as whisper.cpp or LocalAI, recordings can stay on this computer.', 'Neobavezno. Ako imaš pokrenut program za govor, kao što su whisper.cpp ili LocalAI, snimci mogu ostati na ovom računaru.')}>
        <div className="flex flex-col gap-4">
          <Toggle on={s.provider === 'local'} onChange={(on) => set({ provider: on ? 'local' : 'server' })} label={text('Use my own speech program', 'Koristi moj program za govor')} />
          {s.provider === 'local' && (
            <div className="grid gap-x-6 gap-y-3 min-[900px]:grid-cols-3">
              <Local label={text('Address for recognition', 'Adresa za prepoznavanje')} url value={s.local.sttUrl} hint="http://127.0.0.1:8080/v1/audio/transcriptions" onSet={(sttUrl) => set({ local: { ...s.local, sttUrl } })} />
              <Local label={text('Recognition model (optional)', 'Model za prepoznavanje (neobavezno)')} value={s.local.sttModel} onSet={(sttModel) => set({ local: { ...s.local, sttModel } })} /><span />
              <Local label={text('Address for speech (empty: answers are only written)', 'Adresa za govor (prazno: odgovori su samo napisani)')} url value={s.local.ttsUrl} hint="http://127.0.0.1:8880/v1/audio/speech" onSet={(ttsUrl) => set({ local: { ...s.local, ttsUrl } })} />
              <Local label={text('Speech model', 'Model za govor')} value={s.local.ttsModel} onSet={(ttsModel) => set({ local: { ...s.local, ttsModel } })} />
              <Local label={text('Voice name', 'Ime glasa')} value={s.local.ttsVoice} onSet={(ttsVoice) => set({ local: { ...s.local, ttsVoice } })} />
            </div>
          )}
        </div>
      </Panel>

      <div className="grid items-start gap-4 min-[1000px]:grid-cols-2">
        <Panel title={text('This month', 'Ovaj mjesec')} note={st ? text(`Starts again on ${new Date(st.resets_at).toLocaleDateString('en-GB')}.`, `Počinje ispočetka ${new Date(st.resets_at).toLocaleDateString('sr-Latn')}`) : undefined}>
          {!st ? <Empty>{tx(access.state === 'loading' ? text('Loading…', 'Učitavam…') : text('Your usage is shown when the voice coach is available.', 'Potrošnja se prikazuje kad je glasovni trener dostupan.'))}</Empty> : (
            <ul className="flex flex-col gap-3">
              <Quota label={text('Speaking time', 'Vrijeme govora')} used={st.used.input_seconds} of={st.limits.input_seconds} minutes />
              <Quota label={text('Spoken answers', 'Izgovoreni odgovori')} used={st.used.output_seconds} of={st.limits.output_seconds} minutes />
              <Quota label={text('Written answers in voice', 'Pisani odgovori u glasu')} used={st.used.answers} of={st.limits.answers} />
            </ul>
          )}
        </Panel>
        <Speed lang={lang} />
      </div>

      <Panel title={text('Voice history', 'Istorija glasa')} note={text('RiftSense does not keep recordings. What was recognised is saved as text in your conversations on this computer.', 'RiftSense ne čuva snimke. Ono što je prepoznato čuva se kao tekst u tvojim razgovorima na ovom računaru.')}>
        <div className="flex flex-wrap items-center gap-3">
          {asking ? <><p className="text-[13.5px] text-ink-body">{tx(text('Delete all questions asked by voice, their answers and the measured times?', 'Obrisati sva pitanja postavljena glasom, njihove odgovore i izmjerena vremena?'))}</p>
            <button type="button" className={`${button} !border-status-danger`} onClick={() => void erase()}>{tx(text('Delete', 'Obriši'))}</button><button type="button" className={button} onClick={() => setAsking(false)}>{tx(text('Keep', 'Zadrži'))}</button></>
            : <button type="button" className={button} onClick={() => { setGone(null); setAsking(true); }}>{tx(text('Delete voice history', 'Obriši istoriju glasa'))}</button>}
          {gone && <p role="status" className="text-[13px] text-ink-body">{tx(gone)}</p>}
        </div>
      </Panel>
    </div>
  );
}

function Pick({ value, list, onPick, disabled }: { value: string | null; list: MediaDeviceInfo[]; onPick: (id: string | null) => void; disabled?: boolean }) {
  const tx = useText(), there = value === null || list.some((d) => d.deviceId === value);
  return (
    <select className={input} disabled={disabled} value={value ?? ''} onChange={(e) => onPick(e.target.value || null)}>
      <option value="">{tx(text('Default in Windows', 'Podrazumijevani u Windowsu'))}</option>
      {!there && <option value={value ?? ''}>{tx(text('Not connected', 'Nije povezan'))}</option>}
      {list.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `${tx(text('Device', 'Uređaj'))} ${i + 1}`}</option>)}
    </select>
  );
}
function Hotkey({ value, onSet }: { value: string | null; onSet: (v: string | null) => void }) {
  const tx = useText(), error = useHotkeyError(), [wait, setWait] = useState(false);
  return (
    <div className="flex flex-col gap-1 text-[12.5px] text-ink-muted">{tx(text('Hold to talk', 'Drži da govoriš'))}
      <div className="flex gap-2">
        <button type="button" className={`${button} flex-1`} onClick={() => setWait(true)} onBlur={() => setWait(false)}
          onKeyDown={(e) => {
            if (!wait) return;
            e.preventDefault();
            if (e.key === 'Escape') { setWait(false); return; }
            const a = accelFromEvent(e.nativeEvent);
            if (a) { onSet(a); setWait(false); }
          }}>{wait ? tx(text('Press the keys', 'Pritisni tastere')) : value ?? tx(text('No shortcut', 'Bez prečice'))}</button>
        {value && <button type="button" className={button} onClick={() => onSet(null)}>{tx(text('Remove', 'Ukloni'))}</button>}
      </div>
      {error && <span role="alert" className="text-status-warning-text">{tx(HOTKEY[error] ?? HOTKEY.taken!)}</span>}
    </div>
  );
}
/** Kept while typing; stored when the field is left. An address that is not on this computer is not stored. */
function Local({ label, value, onSet, url, hint }: { label: Text; value: string; onSet: (v: string) => void; url?: boolean; hint?: string }) {
  const tx = useText(), [raw, setRaw] = useState(value), bad = !!url && raw.trim() !== '' && !loopbackUrl(raw);
  return (
    <Field label={label}>
      <input className={`${input} ${bad ? 'border-status-danger' : ''}`} value={raw} maxLength={url ? 300 : 120} placeholder={hint} aria-invalid={bad} onChange={(e) => setRaw(e.target.value)} onBlur={() => { if (!bad) onSet(raw.trim()); }} />
      {bad && <span role="alert" className="text-status-warning-text">{tx(PROBLEMS.local_url!)}</span>}
    </Field>
  );
}
function Quota({ label, used, of, minutes }: { label: Text; used: number; of: number; minutes?: boolean }) {
  const tx = useText(), n = (x: number) => (minutes ? `${Math.round(x / 60)}` : `${x}`), unit = minutes ? ' min' : '';
  return (
    <li className="flex flex-col gap-1 text-[13px] text-ink-body">
      <span className="flex justify-between gap-3"><span>{tx(label)}</span><span className="num">{n(used)} / {n(of)}{unit}</span></span>
      <span aria-hidden className="h-1.5 overflow-hidden rounded-full bg-obsidian-raised"><span className="block h-full rounded-full bg-brand-active" style={{ width: `${of ? Math.min(100, (used / of) * 100) : 0}%` }} /></span>
    </li>
  );
}
function Speed({ lang }: { lang: 'en' | 'sr' }) {
  const tx = useText(), times = useTimes(), rows = STEPS.map(([k, t]) => ({ k, t, s: spread(times, k) })).filter((r) => r.s !== null);
  return (
    <Panel title={text('Measured speed', 'Izmjerena brzina')} note={text('Your last 50 questions on this computer, from the moment you finish asking. "Facts found" is the length of that step alone.', 'Tvojih posljednjih 50 pitanja na ovom računaru, od trenutka kad završiš pitanje. "Podaci nađeni" je trajanje samo tog koraka.')}>
      {!rows.length ? <Empty>{tx(text('Nothing measured yet.', 'Još ništa nije izmjereno.'))}</Empty> : (
        <Table label={tx(text('Measured speed', 'Izmjerena brzina'))} head={[text('Step', 'Korak'), text('Usual', 'Obično'), text('9 of 10 are faster', '9 od 10 je brže')].map(tx)}>
          {rows.map((r) => <tr key={r.k} className="border-t border-line"><td className={`${cell} text-[13.5px] text-ink`}>{tx(r.t)}</td><td className={`${cell} num text-[13.5px] text-ink`}>{sec(r.s!.median, lang)}</td><td className={`${cell} num text-[13.5px] text-ink-muted`}>{sec(r.s!.p90, lang)}</td></tr>)}
        </Table>
      )}
    </Panel>
  );
}
