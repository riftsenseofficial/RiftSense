import { Volume2 } from 'lucide-react';
import { cx } from '../../lib/cx';
import { neuralVoiceName, setVoiceSettings, testVoice, useVoiceSettings, useVoiceStatus, type VoiceLang } from '../../overlay/voice';

function Switch({ on, onChange, label }: { on: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      onClick={() => onChange(!on)}
      className={cx('rounded-lg px-3 py-1 text-[11px] font-bold transition', on ? 'bg-[#10B981] text-obsidian' : 'bg-[#1E293B] text-ink-muted')}
    >
      {on ? 'ON' : 'OFF'}
    </button>
  );
}

/**
 * Overlay Settings > Voice Alerts (v2.2.0): on / off, EN / SR, volume, what to announce and a Test
 * Voice button. Since v2.3.1 the lines are spoken by Microsoft neural voices from the RiftSense server
 * (free); since v2.3.3 only those (never the Windows voice), with the voice's status shown below.
 */
export default function VoiceSettings() {
  const s = useVoiceSettings();
  const status = useVoiceStatus();
  const busy = status.state === 'loading';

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
              className={cx('rounded-md px-3 py-1 text-[12px] font-semibold transition', s.lang === l ? 'bg-brand-primary text-obsidian' : 'text-ink-muted hover:text-ink')}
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
          onClick={() => void testVoice(s)}
          disabled={busy}
          className="ml-auto rounded-lg disabled:opacity-60 border border-[#10B981]/50 px-3 py-1.5 text-[12px] font-semibold text-[#6EE7B7] transition hover:bg-[#10B981]/10"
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
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={s.skills} onChange={(e) => setVoiceSettings({ skills: e.target.checked })} className="accent-brand-active" />
          Skill level-up ({s.lang === 'sr' ? 'Pojačaj' : 'Level up'} Q / W / E / R)
        </label>
      </div>

      <p className="text-[11px] leading-snug" role="status" aria-live="polite">
        {status.state === 'ok' && status.lang === s.lang ? (
          <span className="font-semibold text-[#6EE7B7]">Glas: {neuralVoiceName(status.lang)}</span>
        ) : status.state === 'error' ? (
          <span className="font-semibold text-status-warning-text">Glas nije dostupan: {status.message}</span>
        ) : status.state === 'loading' ? (
          <span className="font-semibold text-ink-body">{status.message}</span>
        ) : (
          <span>Glas: {neuralVoiceName(s.lang)}, Microsoft neural glas sa RiftSense servera (besplatno). Pritisni Test Voice za proveru.</span>
        )}{' '}
        Only the game’s own objective timers, your own item advice and your own skill points are announced, never enemy cooldowns.
      </p>
    </section>
  );
}
