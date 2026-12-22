import { invoke } from '@tauri-apps/api/core';
import { RATE, VoiceProblem, deviceProblem, openMic, silent, wav, type Clip, type Take } from '../intelligence/voice';
import { isTauri } from '../lib/tauri';

const open = (deviceId: string | null): Promise<MediaStream> =>
  navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) } });
const close = (s: MediaStream): void => s.getTracks().forEach((t) => t.stop());

/** Lets the main window use the microphone without a second question, or takes that back. */
export const allowMicrophone = async (on: boolean): Promise<void> => { if (isTauri()) await invoke('voice_set_consent', { on }).catch((e: unknown) => console.warn('[voice]', e)); };

async function clipOf(parts: Blob[], type: string): Promise<Clip> {
  const data = await new Blob(parts, { type }).arrayBuffer();
  if (!data.byteLength) return { wav: new ArrayBuffer(0), ms: 0, silent: true };
  const ctx = new AudioContext();
  try {
    const sound = await ctx.decodeAudioData(data), off = new OfflineAudioContext(1, Math.max(1, Math.ceil(sound.duration * RATE)), RATE), src = off.createBufferSource();
    src.buffer = sound; src.connect(off.destination); src.start();
    const s = (await off.startRendering()).getChannelData(0);
    return { wav: wav(s), ms: sound.duration * 1000, silent: silent(s) };
  } finally { void ctx.close(); }
}

/** Opens the microphone, and only until `stop` or `cancel`. The recording stays in memory. */
export async function record(chosen: string | null, o: { maxMs: number; onMax: () => void }): Promise<Take> {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  if (!navigator.mediaDevices?.getUserMedia) throw new VoiceProblem('unavailable');
  let got: { stream: MediaStream; fellBack: boolean };
  try { got = await openMic(open, chosen); } catch (e) {
    const p = deviceProblem(e);
    throw new VoiceProblem(p === 'gone' ? 'missing' : p);
  }
  const { stream, fellBack } = got;
  let rec: MediaRecorder;
  const parts: Blob[] = [];
  try {
    const type = ['audio/webm;codecs=opus', 'audio/webm'].find((t) => MediaRecorder.isTypeSupported(t));
    rec = new MediaRecorder(stream, type ? { mimeType: type } : {});
    rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    rec.start();
  } catch (e) { close(stream); console.warn('[voice]', e); throw new VoiceProblem('unavailable'); }
  const timer = setTimeout(o.onMax, o.maxMs);
  // The microphone was pulled out: what was said so far is used.
  stream.getAudioTracks()[0]?.addEventListener('ended', o.onMax);
  const end = () => new Promise<void>((done) => {
    clearTimeout(timer);
    if (rec.state === 'inactive') { close(stream); done(); return; }
    rec.onstop = () => { close(stream); done(); };
    rec.stop();
  });
  return {
    fellBack,
    stop: async () => { await end(); try { return await clipOf(parts, rec.mimeType); } catch (e) { console.warn('[voice]', e); throw new VoiceProblem('unavailable'); } },
    cancel: () => { parts.length = 0; void end(); },
  };
}

export interface Devices { mics: MediaDeviceInfo[]; outputs: MediaDeviceInfo[] }
/** Names are empty until the microphone was allowed once; "default" and "communications" are doubles of a real device. */
export async function devices(): Promise<Devices> {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
  const all = (await navigator.mediaDevices?.enumerateDevices().catch(() => [])) ?? [], real = all.filter((d) => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');
  return { mics: real.filter((d) => d.kind === 'audioinput'), outputs: real.filter((d) => d.kind === 'audiooutput') };
}
/** Opens the chosen microphone for a moment, to find a problem before the first question. Nothing is recorded. */
export async function testMic(chosen: string | null): Promise<{ fellBack: boolean }> {
  try { const g = await openMic(open, chosen); close(g.stream); return { fellBack: g.fellBack }; }
  catch (e) { const p = deviceProblem(e); throw new VoiceProblem(p === 'gone' ? 'missing' : p); }
}

let now: HTMLAudioElement | null = null;
export const setLoudness = (v: number): void => { if (now) now.volume = v; };
export async function play(sound: ArrayBuffer, o: { volume: number; speed: number; outputId: string | null }, signal: AbortSignal, onStart: () => void): Promise<void> {
  const url = URL.createObjectURL(new Blob([sound])), a = new Audio(url);
  a.volume = o.volume; a.playbackRate = o.speed; a.preservesPitch = true;
  const end = () => a.pause();
  try {
    // A headset that is not there any more must not silence the answer: the default output is used.
    if (o.outputId && 'setSinkId' in a) await (a as HTMLAudioElement & { setSinkId: (id: string) => Promise<void> }).setSinkId(o.outputId).catch(() => undefined);
    if (signal.aborted) return;
    now = a;
    await new Promise<void>((done, fail) => {
      a.onplaying = onStart; a.onended = () => done(); a.onpause = () => { if (signal.aborted) done(); }; a.onerror = () => fail(new Error('sound'));
      signal.addEventListener('abort', () => { end(); done(); }, { once: true });
      a.play().catch((e: unknown) => { if (signal.aborted) done(); else fail(e instanceof Error ? e : new Error('sound')); });
    });
  } finally { if (now === a) now = null; end(); URL.revokeObjectURL(url); }
}
