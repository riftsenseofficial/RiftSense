import { ChevronDown, Keyboard, MonitorPlay, Square } from 'lucide-react';
import { useCallback, useState, type ReactNode } from 'react';
import { cx } from '../../lib/cx';
import { overlayActions, type Anchor, type ModuleDef, type ModuleId } from '../../overlay/settings';
import { SceneArt, splashUrl } from '../brand/SceneArt';
import { ANCHORS, HotkeyButton } from './OverlayModuleRow';

/** Champion behind each LoL preview; modules without one (TFT) show the game's own key art. */
const MODULE_ART: Partial<Record<ModuleId, string>> = {
  'dynamic-build': 'Garen', 'tactical-loading': 'Darius', 'minimap-objectives': 'Irelia', 'skill-order': 'Lux',
  'jungle-pathing': 'LeeSin', 'jungle-timers': 'LeeSin', 'inhib-timers': 'Sett', 'live-stats': 'Vayne',
  'gold-diff': 'Darius', 'heal-tracker': 'Akali', 'aram-relics': 'Lux', 'trinket-alert': 'Zed', 'shop-overlay': 'Yasuo',
  'tactical-advisor': 'Irelia', 'objective-strip': 'Zed', 'augment-tiers': 'Sett', 'relic-timer': 'Garen',
  'control-wards': 'Akali', 'matchup-cards': 'Yasuo', 'ai-coach': 'Vayne',
};

/** What each module draws in game over a splash (no data, no timers). */
function ModulePreview({ id, game }: { id: ModuleId; game: ModuleDef['game'] }) {
  const chip = 'rounded bg-black/70 px-1 text-[10px] font-bold leading-[14px] text-white';
  const bar = (w: string, c: string) => <div className={cx('h-1.5 rounded-full', c)} style={{ width: w }} />;
  const minimap = (children: ReactNode) => (
    <div className="absolute bottom-1.5 right-1.5 h-[52px] w-[52px] rounded-sm border border-white/20 bg-[#13321f]">{children}</div>
  );
  const dot = (x: number, y: number, t: string, c = 'border-white/40 bg-black/70 text-white') => (
    <span className={cx('absolute -translate-x-1/2 -translate-y-1/2 rounded-full border px-0.5 text-[9px] font-bold leading-[9px]', c)} style={{ left: `${x}%`, top: `${y}%` }}>{t}</span>
  );
  let body: ReactNode;
  switch (id) {
    case 'tactical-loading':
      body = (
        <div className="absolute inset-x-2 top-2 flex flex-col gap-1">
          <div className="flex gap-1">{[0, 1, 2, 3, 4].map((i) => <div key={i} className="h-5 flex-1 rounded bg-status-danger/30" />)}</div>
          <div className="flex gap-1">{[0, 1, 2, 3, 4].map((i) => <div key={i} className={cx('h-5 flex-1 rounded', i === 1 ? 'bg-[#A78BFA]/40' : 'bg-status-success/25')} />)}</div>
          <div className="flex h-1.5 overflow-hidden rounded-full"><div className="w-3/5 bg-[#F97316]" /><div className="flex-1 bg-[#60A5FA]" /></div>
        </div>
      );
      break;
    case 'skill-order':
      body = (
        <div className="absolute inset-x-0 bottom-1.5 flex justify-center gap-1">
          {['Q', 'W', 'E', 'R'].map((k) => (
            <div key={k} className="flex flex-col items-center">
              <span className={cx('text-[10px] leading-none', k === 'W' ? 'text-[#F5C451]' : 'text-transparent')}>▼</span>
              <span className={cx('mb-0.5 h-1.5 w-3 rounded-full border', k === 'W' ? 'border-[#F5C451]' : 'border-white/20')} />
              <span className={cx('flex h-5 w-5 items-center justify-center rounded-[3px] border text-[10px] font-bold', k === 'W' ? 'border-[#F5C451] text-[#F5C451]' : 'border-white/25 text-white/80')}>{k}</span>
            </div>
          ))}
        </div>
      );
      break;
    case 'jungle-timers':
    case 'jungle-pathing':
      body = minimap(
        <>
          {dot(25, 47, id === 'jungle-timers' ? '1:12' : '1')}
          {dot(52, 64, id === 'jungle-timers' ? 'R' : '2', 'border-status-success/70 bg-status-success/30 text-status-success-text')}
          {dot(30, 35, id === 'jungle-timers' ? '42' : '3', 'border-[#60A5FA]/80 bg-black/70 text-white')}
          {dot(72, 52, id === 'jungle-timers' ? '2:05' : '4')}
        </>,
      );
      break;
    case 'inhib-timers':
      body = (
        <div className="absolute right-2 top-3 flex w-[86px] flex-col gap-1">
          <div className="flex justify-between rounded bg-black/75 px-1 text-[10px]"><span className="text-status-danger-text">Enemy Mid</span><span className="font-bold text-white">3:32</span></div>
          <div className="flex justify-between rounded bg-black/75 px-1 text-[10px]"><span className="text-status-success-text">Your Bot</span><span className="font-bold text-white">0:47</span></div>
        </div>
      );
      break;
    case 'live-stats':
      body = (
        <div className="absolute left-2 top-3 flex w-[110px] flex-col gap-1 text-[10px]">
          <div className="flex justify-between rounded bg-black/75 px-1"><span className="text-white/80">CS/min</span><span className="font-bold text-white">7.4</span><span className="text-status-success-text">+0.6</span></div>
          <div className="flex justify-between rounded bg-black/75 px-1"><span className="text-white/80">Gold/min</span><span className="font-bold text-white">371</span><span className="text-status-danger-text">−17</span></div>
        </div>
      );
      break;
    case 'gold-diff':
      body = (
        <div className="absolute inset-x-6 top-3 flex flex-col gap-1">
          <div className="flex justify-between text-[10px] font-bold"><span className="text-status-success-text">24.1k</span><span className="text-status-success-text">+1,850g</span><span className="text-status-danger-text">22.3k</span></div>
          <div className="flex h-1.5 overflow-hidden rounded-full bg-status-danger/60"><div className="w-[52%] bg-status-success" /></div>
        </div>
      );
      break;
    case 'heal-tracker':
      body = (
        <div className="absolute right-2 top-3 flex w-[100px] flex-col gap-1 text-[10px]">
          <div className="flex justify-between rounded bg-black/75 px-1"><span className="text-white/80">Healers</span><span className="font-bold text-status-danger-text">2 · 3 items</span></div>
          <div className="rounded bg-black/75 px-1 text-status-warning-text">No anti-heal yet</div>
        </div>
      );
      break;
    case 'aram-relics':
      body = (
        <div className="absolute inset-x-8 bottom-2 flex flex-col gap-0.5 text-[10px]">
          {['0:23', 'UP', '0:31', 'UP'].map((t, i) => (
            <div key={i} className="flex justify-between rounded bg-black/75 px-1"><span className="text-white/80">Relic {i + 1}</span><span className={cx('font-bold', t === 'UP' ? 'text-status-success-text' : 'text-white')}>{t}</span></div>
          ))}
        </div>
      );
      break;
    case 'ai-coach':
      body = <div className="absolute left-2 top-2 w-[110px] rounded bg-black/75 p-1 text-[10px] text-white/80"><b className="text-status-danger-text">Baron in 0:45</b><div className="mt-0.5">{bar('80%', 'bg-white/20')}</div></div>;
      break;
    default:
      body = (
        <div className="absolute right-2 top-2 flex items-center gap-1">
          <span className={chip}>Pop-up</span>
          <span className={chip}>4-5 s</span>
        </div>
      );
  }
  return (
    <div className="relative isolate h-[112px] overflow-hidden rounded-lg border border-line bg-[#101827]">
      <SceneArt wide game={game} src={MODULE_ART[id] && splashUrl(MODULE_ART[id])} className="-z-10" />
      <div className="absolute inset-0 -z-10 bg-[#0b0a16]/35" />
      {/* Bottom HUD silhouette for orientation. */}
      <div className="absolute inset-x-[30%] bottom-0 h-2 rounded-t bg-white/5" />
      {body}
    </div>
  );
}

const MODE_LABEL = { ranked: 'Ranked', aram: 'ARAM' } as const;

interface Props {
  module: ModuleDef;
  icon: ReactNode;
  enabled: boolean;
  anchor: Anchor;
  opacity: number;
  hotkey: string;
  hotkeyError?: string;
  testing: boolean;
  onTest: () => void;
  guardEnable?: (go: () => void) => void;
  hidePosition?: boolean;
  /** Module calibration / extra settings, shown when the card is expanded. */
  children?: ReactNode;
}

/** One overlay module as a card: live picture, Ranked / ARAM tags, ON / OFF, test and settings. */
export default function OverlayModuleTile({ module: m, icon, enabled, anchor, opacity, hotkey, hotkeyError, testing, onTest, guardEnable, hidePosition, children }: Props) {
  const [open, setOpen] = useState(false);
  const setHotkey = useCallback((accel: string) => overlayActions.setHotkey(m.id, accel), [m.id]);
  const toggle = () => {
    const go = () => overlayActions.setEnabled(m.id, !enabled);
    if (!enabled && guardEnable) guardEnable(go);
    else go();
  };

  return (
    <div className={cx('flex flex-col gap-2.5 rounded-xl border bg-obsidian-card p-3 transition', enabled ? 'border-brand-active/60 shadow-glow-accent' : 'border-line')}>
      <ModulePreview id={m.id} game={m.game} />
      <div className="flex items-start gap-2.5">
        <div className={cx('flex h-8 w-8 shrink-0 items-center justify-center rounded-lg', enabled ? 'bg-brand-primary/20 text-brand-accent' : 'bg-obsidian-raised text-ink-muted')}>{icon}</div>
        <div className="min-w-0 flex-1">
          <h3 className="text-[14px] font-bold leading-tight text-ink">{m.title}</h3>
          <div className="mt-1 flex flex-wrap gap-1">
            {(m.modes ?? []).map((md) => (
              <span key={md} className={cx('rounded-full border px-1.5 text-[11px] font-semibold', md === 'aram' ? 'border-[#60A5FA]/40 text-[#93C5FD]' : 'border-[#F5C451]/40 text-[#F5C451]')}>
                {MODE_LABEL[md]}
              </span>
            ))}
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label={`${m.title}: ${enabled ? 'On' : 'Off'}`}
          onClick={toggle}
          className={cx('shrink-0 rounded-lg px-3 py-1.5 text-[13px] font-bold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent', enabled ? 'bg-[#7B5CFA] text-white' : 'bg-[#1E293B] text-ink-muted')}
        >
          {enabled ? 'ON' : 'OFF'}
        </button>
      </div>
      <p className="text-[12.5px] leading-snug text-ink-muted">{m.blurb}</p>

      <div className="mt-auto flex items-center gap-2">
        <button
          type="button"
          onClick={onTest}
          className={cx('flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-semibold transition', testing ? 'border border-brand-accent bg-brand-primary/20 text-ink' : 'bg-brand-primary text-white hover:brightness-110')}
        >
          {testing ? <><Square size={12} /> Stop test</> : <><MonitorPlay size={13} /> Test on screen</>}
        </button>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="flex items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-[13px] font-semibold text-ink-body transition hover:text-ink"
        >
          Settings <ChevronDown size={13} className={cx('transition', open && 'rotate-180')} />
        </button>
      </div>

      {open && (
        <div className="flex flex-col gap-2.5">
          <div className="grid grid-cols-1 gap-y-2.5 rounded-lg border border-line bg-obsidian-raised p-3 text-[13px] text-ink-muted">
            {!hidePosition && (
              <label className="flex items-center justify-between gap-2">
                Position
                <select value={anchor} onChange={(e) => overlayActions.setAnchor(m.id, e.target.value as Anchor)} className="h-8 rounded-md border border-line bg-obsidian px-2 text-[13px] text-ink">
                  {ANCHORS.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                </select>
              </label>
            )}
            <label className="flex items-center justify-between gap-2">
              Opacity
              <span className="flex items-center gap-2">
                <input type="range" min={20} max={100} value={Math.round(opacity * 100)} onChange={(e) => overlayActions.setModuleOpacity(m.id, Number(e.target.value) / 100)} className="w-24 accent-brand-active" />
                <span className="num w-9 text-right text-ink-body">{Math.round(opacity * 100)}%</span>
              </span>
            </label>
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5"><Keyboard size={13} /> On / off hotkey</span>
              <HotkeyButton value={hotkey} onChange={setHotkey} />
            </div>
            {hotkeyError && <p className="text-[12px] text-status-danger-text">{hotkeyError}</p>}
          </div>
          {children}
        </div>
      )}
    </div>
  );
}
