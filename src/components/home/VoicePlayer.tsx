import { Loader2, Play, Volume2, VolumeX } from 'lucide-react';
import { cx } from '../../lib/cx';
import { neuralVoiceName, setVoiceSettings, testVoice, useVoiceSettings, useVoiceStatus } from '../../overlay/voice';

/** Compact Voice Coach player: who is speaking, volume, mute, and Play = the same test as in Overlay & Voice. */
export default function VoicePlayer() {
  const s = useVoiceSettings();
  const status = useVoiceStatus();
  const busy = status.state === 'loading';
  const percent = Math.round(s.volume * 100);

  const line = !s.enabled
    ? 'Muted. Turn the sound on to hear alerts in game.'
    : status.state === 'loading' || status.state === 'error'
      ? status.message
      : 'Objectives, items and skill points, spoken during the game.';

  return (
    <section aria-label="Voice Coach" className="flex items-center gap-4 rounded-[18px] border border-line bg-obsidian-card px-4 py-3.5">
      <button
        type="button"
        aria-label="Play a test line"
        title="Play a test line"
        disabled={busy || !s.enabled}
        onClick={() => void testVoice(s)}
        className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand-primary text-obsidian transition hover:bg-brand-primary-hover disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary"
      >
        {busy ? <Loader2 size={20} className="animate-spin" /> : <Play size={20} fill="currentColor" className="ml-0.5" />}
      </button>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13.5px] font-bold text-ink" data-no-i18n>
          {neuralVoiceName(s.lang)}
        </p>
        <p role="status" aria-live="polite" title={line} className={cx('truncate text-[11.5px]', status.state === 'error' && s.enabled ? 'text-status-warning-text' : 'text-ink-muted')}>
          {line}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <button
          type="button"
          aria-pressed={!s.enabled}
          aria-label={s.enabled ? 'Mute' : 'Unmute'}
          title={s.enabled ? 'Mute' : 'Unmute'}
          onClick={() => setVoiceSettings({ enabled: !s.enabled })}
          className={cx(
            'flex h-9 w-9 items-center justify-center rounded-full transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-primary',
            s.enabled ? 'text-ink-body hover:bg-obsidian-raised hover:text-ink' : 'bg-status-danger/20 text-status-danger-text',
          )}
        >
          {s.enabled ? <Volume2 size={18} /> : <VolumeX size={18} />}
        </button>
        <input
          type="range"
          min={0}
          max={100}
          value={percent}
          disabled={!s.enabled}
          aria-label="Volume"
          onChange={(e) => setVoiceSettings({ volume: Number(e.target.value) / 100 })}
          className="w-24 accent-brand-primary disabled:opacity-40 min-[1340px]:w-36"
        />
        <span className="num w-9 text-right text-[12px] text-ink-body">{percent}%</span>
      </div>
    </section>
  );
}
