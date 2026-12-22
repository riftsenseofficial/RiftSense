import { text, type Text } from '../lol/model.ts';

export const RATE = 16_000;
/** Shorter than this is a slip on the key, not a question. */
export const MIN_CLIP_MS = 300;

/** 16-bit mono WAV of samples between -1 and 1. */
export function wav(samples: Float32Array, rate = RATE): ArrayBuffer {
  const out = new ArrayBuffer(44 + samples.length * 2), v = new DataView(out);
  const word = (at: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(at + i, s.charCodeAt(i)); };
  word(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); word(8, 'WAVEfmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  word(36, 'data'); v.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) v.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, samples[i]!)) * 32767), true);
  return out;
}
/** True when no 50 ms stretch is louder than a quiet room: such a recording is not sent anywhere. */
export function silent(samples: Float32Array, rate = RATE, level = 0.004): boolean {
  const n = Math.max(1, Math.round(rate / 20));
  for (let i = 0; i < samples.length; i += n) {
    let sum = 0;
    const end = Math.min(samples.length, i + n);
    for (let k = i; k < end; k++) sum += samples[k]! ** 2;
    if (Math.sqrt(sum / (end - i)) > level) return false;
  }
  return true;
}

export type DeviceProblem = 'denied' | 'missing' | 'busy' | 'gone' | 'unavailable';
/** What a failed getUserMedia means for the player. */
export function deviceProblem(e: unknown): DeviceProblem {
  switch ((e as { name?: string } | null)?.name) {
    case 'NotAllowedError': case 'SecurityError': return 'denied';
    case 'NotFoundError': return 'missing';
    case 'OverconstrainedError': return 'gone';
    case 'NotReadableError': case 'AbortError': return 'busy';
    default: return 'unavailable';
  }
}
/** Opens the chosen microphone; when it is unplugged, the default one, and says so. Any other problem is thrown as it is. */
export async function openMic<S>(open: (deviceId: string | null) => Promise<S>, chosen: string | null): Promise<{ stream: S; fellBack: boolean }> {
  if (chosen === null) return { stream: await open(null), fellBack: false };
  try { return { stream: await open(chosen), fellBack: false }; }
  catch (e) {
    if (!['gone', 'missing'].includes(deviceProblem(e))) throw e;
    return { stream: await open(null), fellBack: true };
  }
}

const TYPE = text(' You can type your question below.', ' Pitanje možeš ukucati ispod.');
const with_ = (en: string, sr: string): Text => text(en + TYPE.en, sr + TYPE.sr);
/** Every problem the player can meet, in plain words with the next step. */
export const PROBLEMS: Record<string, Text> = {
  denied: with_('Windows does not let RiftSense use the microphone. Allow it in Windows Settings, Privacy, Microphone.', 'Windows ne dozvoljava RiftSense-u da koristi mikrofon. Dozvoli ga u Windows podešavanjima, Privatnost, Mikrofon.'),
  missing: with_('No microphone was found.', 'Mikrofon nije nađen.'),
  busy: with_('Another program is using the microphone.', 'Drugi program koristi mikrofon.'),
  unavailable: with_('The microphone did not start.', 'Mikrofon se nije pokrenuo.'),
  no_consent: with_('The microphone is off until you allow it in the voice settings.', 'Mikrofon je isključen dok ga ne dozvoliš u podešavanjima glasa.'),
  too_short: text('Hold the key while you speak.', 'Drži taster dok govoriš.'),
  too_long: text('The recording was too long. Ask in shorter sentences.', 'Snimak je predugačak. Pitaj kraćim rečenicama.'),
  nothing_heard: text('No speech was heard. Check the microphone or try again.', 'Govor se nije čuo. Provjeri mikrofon ili pokušaj ponovo.'),
  stt_off: with_('Speech recognition is not available on the server right now.', 'Prepoznavanje govora trenutno nije dostupno na serveru.'),
  stt_failed: with_('The recording could not be recognised. Try again.', 'Snimak nije prepoznat. Pokušaj ponovo.'),
  limit_input_seconds: with_('You used all the speaking time of this month.', 'Potrošeno je vrijeme za govor ovog mjeseca.'),
  busy_day: with_('Speech recognition reached its limit for today.', 'Prepoznavanje govora je dostiglo današnju granicu.'),
  too_fast: text('Too many requests in a short time. Wait a minute.', 'Previše zahtjeva u kratkom vremenu. Sačekaj minut.'),
  upgrade_required: text('The voice coach is part of the Premium package.', 'Glasovni trener je dio Premium paketa.'),
  subscription_required: text('The voice coach is part of the Premium package.', 'Glasovni trener je dio Premium paketa.'),
  missing_token: text('Sign in to use the voice coach.', 'Prijavi se da koristiš glasovnog trenera.'),
  offline: with_('The server did not answer. Check the connection and try again.', 'Server nije odgovorio. Provjeri internet i pokušaj ponovo.'),
  local_url: text('The local speech program needs an address on this computer, such as http://127.0.0.1:8080/v1/audio/transcriptions.', 'Lokalnom programu za govor treba adresa na ovom računaru, na primjer http://127.0.0.1:8080/v1/audio/transcriptions.'),
  local_failed: with_('The local speech program did not answer. Check that it is running.', 'Lokalni program za govor nije odgovorio. Provjeri da li je pokrenut.'),
  match_running: text('The voice coach is closed during a match.', 'Glasovni trener je zatvoren tokom meča.'),
  failed: text('Something went wrong. Try again.', 'Nešto nije uspjelo. Pokušaj ponovo.'),
};
/** The answer is on the screen; only the sound is missing. */
export const SILENT: Record<string, Text> = {
  limit_output_seconds: text('The spoken time of this month is used up, so answers are only written.', 'Vrijeme za izgovorene odgovore ovog mjeseca je potrošeno, pa su odgovori samo napisani.'),
  other: text('The answer could not be spoken, so it is only written.', 'Odgovor nije mogao da se izgovori, pa je samo napisan.'),
};
