import { Volume2 } from 'lucide-react';
import { cx } from '../../lib/cx';
import { pickVoice, setVoiceSettings, speak, testPhrase, useVoiceSettings, useVoices, type VoiceLang } from '../../overlay/voice';

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={cx('rounded-lg px-3 py-1 text-[11px] font-bold transition', on ? 'bg-[#10B981] text-white' : 'bg-[#1E293B] text-ink-muted')}
    >
      {on ? 'ON' : 'OFF'}
    </button>
  );
}

/**
 * Overlay Settings > Voice Alerts (v2.2.0): on / off, EN / SR, volume, what to announce and a Test
 * Voice button. Speech is the local Windows voice (SpeechSynthesis), free and offline.
 */
export default function VoiceSettings() {
  const s = useVoiceSettings();
  const voices = useVoices();
  const voice = voices.length ? pickVoice(s.lang) : null;

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-line bg-obsidian-card px-4 py-3 text-[12px] text-ink-muted">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex items-center gap-2 text-[13px] font-semibold text-ink">
          <Volume2 size={15} className="text-brand-accent" /> Voice Alerts
        </span>
        <Switch on={s.enabled} onChange={(v) => setVoiceSettings({ enabled: v })} label="Voice alerts" />

        <div className="flex rounded-lg border border-line bg-obsidian-bar p-0.5" role="group" aria-label="Voice language">
          {(['en', 'sr'] as VoiceLang[]).map((l) => (
            <button
              key={l}
              type="button"
              onClick={() => setVoiceSettings({ lang: l })}
              className={cx('rounded-md px-3 py-1 text-[12px] font-semibold transition', s.lang === l ? 'bg-brand-primary text-white' : 'text-ink-muted hover:text-ink')}
            >
              {l.toUpperCase()}
            </button>
          ))}
        </div>

        <label className="flex items-center gap-2">
          Volume
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(s.volume * 100)}
            onChange={(e) => setVoiceSettings({ volume: Number(e.target.value) / 100 })}
            className="w-28 accent-brand-active"
          />
          <span className="num w-8 text-ink-body">{Math.round(s.volume * 100)}%</span>
        </label>

        <button
          type="button"
          onClick={() => speak(testPhrase(s.lang), s)}
          className="ml-auto rounded-lg border border-[#10B981]/50 px-3 py-1.5 text-[12px] font-semibold text-[#6EE7B7] transition hover:bg-[#10B981]/10"
        >
          Test Voice
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={s.objectives} onChange={(e) => setVoiceSettings({ objectives: e.target.checked })} className="accent-brand-active" />
          Dragon / Baron spawning in 30 s
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={s.items} onChange={(e) => setVoiceSettings({ items: e.target.checked })} className="accent-brand-active" />
          Urgent item changes (Live Dynamic Build)
        </label>
      </div>

      <p className="text-[11px] leading-snug">
        Uses the voice installed in Windows, free and offline.{' '}
        {voices.length === 0
          ? 'No Windows voice found yet.'
          : voice
            ? `Voice: ${voice.name}.`
            : s.lang === 'sr'
              ? 'No Serbian / Croatian voice is installed, so the default voice reads the Serbian text. Add one in Windows Settings > Time & language > Speech.'
              : 'No English voice found; the default voice is used.'}{' '}
        Only the game’s own objective timers and your own item advice are announced, never enemy cooldowns.
      </p>
    </section>
  );
}
