import * as z from 'zod';

export type VoiceLang = 'en' | 'sr';
/** A speech program on this computer. Any other address is refused here and again in Rust. */
export function loopbackUrl(raw: string): string | null {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  const host = u.hostname.toLowerCase();
  if ((u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password || (host !== 'localhost' && host !== '127.0.0.1' && host !== '[::1]')) return null;
  return u.href;
}

const words = z.string().trim().max(120);
export const VoiceSettings = z.object({
  /** When the player agreed that a recording is sent for recognition. null = the microphone is never opened. */
  consentAt: z.number().int().positive().nullable().catch(null),
  /** null = the microphone Windows uses. */
  micId: z.string().max(300).nullable().catch(null),
  outputId: z.string().max(300).nullable().catch(null),
  lang: z.enum(['en', 'sr']).catch('sr'),
  voice: z.object({ en: words.nullable(), sr: words.nullable() }).catch({ en: null, sr: null }),
  speed: z.number().min(0.75).max(1.5).catch(1),
  volume: z.number().min(0).max(1).catch(0.8),
  /** null = no shortcut. */
  hotkey: z.string().max(40).nullable().catch('Alt+V'),
  /** Off = answers are only written on the screen. */
  spoken: z.boolean().catch(true),
  provider: z.enum(['server', 'local']).catch('server'),
  local: z.object({ sttUrl: z.string().max(300), sttModel: words, ttsUrl: z.string().max(300), ttsModel: words, ttsVoice: words })
    .catch({ sttUrl: '', sttModel: '', ttsUrl: '', ttsModel: '', ttsVoice: '' }),
});
export type VoiceSettings = z.infer<typeof VoiceSettings>;
/** A broken or old value costs only itself. */
export const readSettings = (raw: unknown): VoiceSettings => VoiceSettings.parse(typeof raw === 'object' && raw !== null ? raw : {});
