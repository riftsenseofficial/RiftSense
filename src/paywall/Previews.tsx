import { Brain, Eye, Flag, Mic, Skull, Sparkles, Swords, Timer, Volume2 } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { cx } from '../lib/cx';
import { VOICE_TWO_WAY_READY } from './plans';

/** Small mock previews (JSX only, no images) for the plan cards and the detailed comparison. */

export function SoonBadge({ className, size = 'sm' }: { className?: string; size?: 'sm' | 'md' }) {
  return (
    <span
      className={cx(
        'inline-flex shrink-0 items-center rounded-full border border-status-warning/45 bg-status-warning/10 font-bold uppercase tracking-wide text-status-warning-text',
        size === 'md' ? 'px-2 py-0.5 text-[10.5px]' : 'px-1.5 py-px text-[9.5px]',
        className,
      )}
    >
      Uskoro
    </span>
  );
}

function Frame({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx('relative overflow-hidden rounded-xl border border-line bg-obsidian/70 p-3', className)}>
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(80%_60%_at_80%_0%,rgba(56,189,248,0.10),transparent_70%)]" />
      <div className="relative">{children}</div>
    </div>
  );
}

/** In-game AI text card, as the overlay draws it. */
export function LiveCardMini({ text = 'Zmaj za 45 s, protivnički jungler je mrtav: idi sa timom.', compact }: { text?: string; compact?: boolean }) {
  return (
    <div className={cx('glass-hud flex items-start gap-2 rounded-lg border-status-warning/60', compact ? 'px-2.5 py-1.5' : 'px-3 py-2')}>
      <Sparkles size={compact ? 13 : 15} className="mt-0.5 shrink-0 text-brand-accent" />
      <div className="min-w-0">
        <p className={cx('flex items-center gap-1.5 font-bold text-ink', compact ? 'text-[11px]' : 'text-[12px]')}>
          RiftSense Coach <span className="pw-live-dot h-1.5 w-1.5 rounded-full bg-status-danger" />
          <span className="font-semibold text-status-danger-text">LIVE</span>
        </p>
        <p className={cx('pw-typing text-ink-muted', compact ? 'text-[10.5px]' : 'text-[11.5px]')}>{text}</p>
      </div>
    </div>
  );
}

const ENEMIES = [
  { c: 'Zed', role: 'MID', rank: 'Diamond II', note: 'OTP · 71% WR', tone: 'bg-brand-primary/20 text-brand-soft' },
  { c: 'Lee Sin', role: 'JGL', rank: 'Emerald I', note: '5 pobjeda zaredom', tone: 'bg-status-success/15 text-status-success-text' },
];

/** Pre-game scouting panel. */
export function ScoutingMini({ rows = 2, narrow }: { rows?: number; narrow?: boolean }) {
  return (
    <div className="flex flex-col gap-1.5">
      <p className="flex items-center gap-1 text-[10.5px] font-bold uppercase tracking-wide text-brand-soft"><Eye size={11} /> Scouting protivnika</p>
      {ENEMIES.slice(0, rows).map((e) => (
        <div key={e.c} className="flex items-center gap-1.5 rounded-md bg-obsidian-raised px-2 py-1">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-status-danger/25 text-[9px] font-bold text-status-danger-text">{e.c[0]}</span>
          <span className="whitespace-nowrap text-[11px] font-semibold text-ink">{e.c}</span>
          <span className="text-[10px] text-ink-muted">{e.role}</span>
          {!narrow && <span className="ml-auto whitespace-nowrap text-[10px] text-ink-body">{e.rank}</span>}
          <span className={cx('whitespace-nowrap rounded px-1.5 text-[9.5px] font-semibold', e.tone, narrow && 'ml-auto')}>{e.note}</span>
        </div>
      ))}
    </div>
  );
}

const BARS = [0.5, 0.9, 0.6, 1, 0.7, 0.4, 0.85, 0.55, 0.95, 0.5, 0.75, 0.45, 0.9, 0.6, 0.8, 0.5, 0.7, 0.95];

/** Voice coach waveform (coach speaking) + the push-to-talk chip. */
export function WaveformMini({ tall }: { tall?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-brand-primary to-brand-accent text-white shadow-glow-accent">
        <Volume2 size={17} />
      </span>
      <div className={cx('pw-wave flex flex-1 items-center gap-[3px]', tall ? 'h-11' : 'h-9')}>
        {BARS.map((h, i) => (
          <span key={i} style={{ height: `${h * 100}%`, '--pw-bar-delay': `${i * 70}ms` } as CSSProperties} />
        ))}
      </div>
      <span className="flex shrink-0 items-center gap-1 rounded-full border border-line bg-obsidian-raised px-2 py-0.5 text-[10.5px] font-semibold text-ink-body">
        <Mic size={11} className="text-brand-accent" /> Alt+V
        {!VOICE_TWO_WAY_READY && <SoonBadge className="ml-0.5" />}
      </span>
    </div>
  );
}

/** Post-game timeline with exact moments. */
export function TimelineMini() {
  const marks = [
    { at: 18, icon: <Skull size={10} />, tone: 'bg-status-danger' },
    { at: 46, icon: <Flag size={10} />, tone: 'bg-status-warning' },
    { at: 74, icon: <Swords size={10} />, tone: 'bg-status-danger' },
  ];
  return (
    <div className="flex flex-col gap-2">
      <div className="relative h-2 rounded-full bg-obsidian-slate">
        <div className="absolute inset-y-0 left-0 w-[62%] rounded-full bg-gradient-to-r from-brand-primary to-brand-accent" />
        {marks.map((m) => (
          <span key={m.at} className={cx('absolute top-1/2 flex h-4 w-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full text-white ring-2 ring-obsidian', m.tone)} style={{ left: `${m.at}%` }}>
            {m.icon}
          </span>
        ))}
      </div>
      <div className="flex flex-wrap gap-1.5">
        <span className="num rounded-md border border-brand-accent/40 bg-brand-primary/15 px-1.5 py-px text-[10.5px] font-bold text-brand-soft">CS @ 10:00 · 62</span>
        <span className="num rounded-md border border-status-danger/40 bg-status-danger/10 px-1.5 py-px text-[10.5px] font-bold text-status-danger-text">Smrt 45 s prije Barona</span>
      </div>
    </div>
  );
}

/** Post-game "3 biggest mistakes" list. */
export function MistakesMini({ rows = 3 }: { rows?: number }) {
  const list = [
    { n: 1, t: 'Umro si 40 s prije Zmaja, tim ga je izgubio.', c: 'Objektivi' },
    { n: 2, t: 'CS/min 5,1, a prosjek pobjednika na Ahri je 7,4.', c: 'Farma' },
    { n: 3, t: 'Samo 2 kontrolna warda za 30 min.', c: 'Vizija' },
  ];
  return (
    <div className="flex flex-col gap-1.5">
      {list.slice(0, rows).map((r) => (
        <div key={r.n} className="flex items-center gap-1.5 rounded-md bg-obsidian-raised px-2 py-1">
          <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-brand-primary text-[10px] font-bold text-obsidian">{r.n}</span>
          <span className="min-w-0 flex-1 truncate text-[11px] text-ink-body">{r.t}</span>
          <span className="rounded bg-obsidian-slate px-1.5 text-[9.5px] font-semibold text-ink-muted">{r.c}</span>
        </div>
      ))}
    </div>
  );
}

/** "Coach remembers": personal mistake memory. */
export function MemoryMini() {
  return (
    <div className="flex items-center gap-2 rounded-md border border-brand-accent/30 bg-brand-primary/10 px-2 py-1.5">
      <Brain size={14} className="shrink-0 text-brand-accent" />
      <p className="text-[11px] text-ink-body">Ponavljaš: <b className="text-ink">smrt prije objektiva</b> u 3 od zadnjih 5 mečeva.</p>
    </div>
  );
}

/** Objective timers as the overlay shows them. */
export function TimersMini() {
  const t = [
    { k: 'Zmaj', v: '0:45', hot: true },
    { k: 'Baron', v: '3:12' },
    { k: 'Herald', v: '1:30' },
  ];
  return (
    <div className="flex gap-1.5">
      {t.map((x) => (
        <span key={x.k} className={cx('glass-hud flex items-center gap-1 rounded-md px-2 py-1 text-[11px]', x.hot && 'border-status-warning/70')}>
          <Timer size={11} className={x.hot ? 'text-status-warning-text' : 'text-brand-accent'} />
          <span className="text-ink-muted">{x.k}</span>
          <span className="num font-bold text-ink">{x.v}</span>
        </span>
      ))}
    </div>
  );
}

/** The illustration on each plan card (fixed height so the three cards line up). */
export function PlanIllustration({ tier }: { tier: 'basic' | 'standard' | 'premium' }) {
  return (
    <Frame className="h-[112px]">
      {tier === 'basic' && (
        <div className="flex flex-col gap-1.5">
          <MistakesMini rows={2} />
          <MemoryMini />
        </div>
      )}
      {tier === 'standard' && (
        <div className="flex flex-col gap-2">
          <ScoutingMini rows={1} />
          <LiveCardMini compact text="Zmaj za 45 s: pripremi vision na rijeci." />
        </div>
      )}
      {tier === 'premium' && (
        <div className="flex flex-col gap-2.5">
          <WaveformMini />
          <TimelineMini />
        </div>
      )}
    </Frame>
  );
}

/** Larger previews above the comparison table. */
export function FeatureShowcase() {
  const items: { title: string; sub: string; tier: string; node: ReactNode; premium?: boolean }[] = [
    { title: 'Post-Game izvještaj', sub: '3 glavne greške iz meča i savjet za sljedeći.', tier: 'Basic+', node: <MistakesMini /> },
    { title: 'Lična Coach memorija', sub: 'Coach pamti greške koje ponavljaš.', tier: 'Basic+', node: <MemoryMini /> },
    { title: 'Pre-Game Scouting', sub: 'OTP igrači i niz pobjeda na loading ekranu.', tier: 'Standard+', node: <ScoutingMini /> },
    { title: 'Live kartice (Alt+O)', sub: 'Tajmeri objektiva i savjeti u pravom trenutku.', tier: 'Standard+', node: <div className="flex flex-col gap-2"><TimersMini /><LiveCardMini compact /></div> },
    { title: 'Voice Coach', sub: VOICE_TWO_WAY_READY ? 'Trener ti priča uživo, a ti ga pitaš glasom (drži Alt+V).' : 'Trener ti priča uživo. Glasovna pitanja stižu uskoro.', tier: 'Premium', node: <WaveformMini tall />, premium: true },
    { title: 'Timeline analitika', sub: 'CS @ 10:00 i smrti prije Zmaja/Barona.', tier: 'Premium', node: <TimelineMini />, premium: true },
  ];
  return (
    <div className="grid grid-cols-3 gap-4">
      {items.map((it) => (
        <div key={it.title} className={cx('flex flex-col gap-2.5 rounded-2xl border bg-obsidian-card p-4', it.premium ? 'border-brand-accent/40' : 'border-line')}>
          <div className="flex items-center gap-2">
            <p className="text-[15px] font-bold text-ink">{it.title}</p>
            <span className={cx('ml-auto rounded-full px-2 py-0.5 text-[10.5px] font-bold', it.premium ? 'bg-brand-accent/15 text-brand-accent' : 'bg-obsidian-raised text-ink-muted')}>{it.tier}</span>
          </div>
          <Frame className="min-h-[104px]">{it.node}</Frame>
          <p className="text-[13px] leading-snug text-ink-muted">{it.sub}</p>
        </div>
      ))}
    </div>
  );
}
