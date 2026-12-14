import { RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cx } from '../../lib/cx';
import { isTauri } from '../../lib/tauri';
import { readHudConfig, type HudConfig } from '../../overlay/hudConfig';
import { DEFAULT_HUD, overlayActions, useOverlaySettings, type HudSettings } from '../../overlay/settings';
import { skillSlotRects } from '../../overlay/skillHud';
import { Slider } from './JungleSettings';

const box = 'rounded-lg border border-line bg-obsidian-raised p-3 text-[12px] text-ink-muted';

/** Small live preview of the bottom HUD: where the frames land with the current values. */
function HudPreview({ hud, w, h }: { hud: HudSettings; w: number; h: number }) {
  const rects = skillSlotRects(hud, w, h);
  // Show the bottom-centre strip of the screen, 2.4x larger than the screen-to-preview scale.
  const cropW = Math.round(w * 0.36);
  const cropH = Math.round(h * 0.16);
  const left = w / 2 - cropW / 2;
  const top = h - cropH;
  const scale = 360 / cropW;
  return (
    <div className="relative mx-auto overflow-hidden rounded-md border border-line bg-[#0b1220]" style={{ width: 360, height: cropH * scale }}>
      {/* The HUD bar itself, for orientation. */}
      <div className="absolute inset-x-[18%] bottom-0 h-[62%] rounded-t-lg bg-[#1b2436]" />
      {rects.map((r) => (
        <div key={r.key}>
          <div
            className={cx('absolute flex items-center justify-center rounded-[3px] border-2 text-[10px] font-bold', r.key === 'Q' ? 'border-[#F5C451] text-[#F5C451]' : 'border-[#F5C451]/50 text-ink-muted')}
            style={{ left: (r.cx - r.size / 2 - left) * scale, top: (r.cy - r.size / 2 - top) * scale, width: r.size * scale, height: r.size * scale }}
          >
            {r.key}
          </div>
          <div
            className="absolute rounded-full border border-[#F5C451]/80"
            style={{ left: (r.cx - r.size * 0.31 - left) * scale, top: (r.levelUpY - r.size * 0.21 - top) * scale, width: r.size * 0.62 * scale, height: r.size * 0.42 * scale }}
          />
        </div>
      ))}
    </div>
  );
}

/** Skill Recommendations: where the Q / W / E / R level-up buttons sit on your screen. */
export default function SkillHudSettings() {
  const h = useOverlaySettings().hud;
  const set = (patch: Partial<HudSettings>) => overlayActions.setHud(patch);
  const [cfg, setCfg] = useState<HudConfig | null>(null);
  useEffect(() => {
    if (!isTauri()) return;
    void readHudConfig().then(setCfg).catch(() => setCfg(null));
  }, [h.auto]);
  const screenW = cfg?.width ?? (typeof window !== 'undefined' ? window.screen.width * window.devicePixelRatio : 1920);
  const screenH = cfg?.height ?? (typeof window !== 'undefined' ? window.screen.height * window.devicePixelRatio : 1080);

  return (
    <div className={cx(box, 'flex flex-col gap-2.5')}>
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-ink-body">Level-up buttons position</span>
        <button type="button" onClick={() => set({ ...DEFAULT_HUD })} className="flex items-center gap-1 text-[11px] font-semibold text-ink-body hover:text-ink">
          <RotateCcw size={11} /> Defaults
        </button>
      </div>
      <label className="flex items-center justify-between gap-2">
        <span>HUD Scale from League’s game.cfg</span>
        <button
          type="button"
          role="switch"
          aria-checked={h.auto}
          onClick={() => set({ auto: !h.auto })}
          className={cx('rounded-lg px-3 py-1 text-[11px] font-bold transition', h.auto ? 'bg-[#10B981] text-obsidian' : 'bg-[#1E293B] text-ink-muted')}
        >
          {h.auto ? 'ON' : 'OFF'}
        </button>
      </label>
      {h.auto && (
        <p className="text-[11px]">
          {cfg?.hudScale != null ? <>Read from game.cfg: HUD Scale <b className="num text-ink-body">{cfg.hudScale}</b>{cfg.width && cfg.height ? <> · {cfg.width}×{cfg.height}</> : null}</> : 'game.cfg not found yet: start League once, or set the HUD Scale yourself.'}
        </p>
      )}
      {!h.auto && <Slider label="HUD Scale (same as in League)" value={h.scale} min={0} max={100} onChange={(v) => set({ scale: v })} />}
      <Slider label="X offset" value={h.offsetX} min={-300} max={300} unit="px" onChange={(v) => set({ offsetX: v })} />
      <Slider label="Y offset" value={h.offsetY} min={-200} max={200} unit="px" onChange={(v) => set({ offsetY: v })} />
      <Slider label="Fine size" value={h.sizeAdjust} min={-30} max={30} unit="%" onChange={(v) => set({ sizeAdjust: v })} />
      <HudPreview hud={h} w={screenW} h={screenH} />
      <p className="text-[11px] leading-snug">
        The emerald ring and arrow appear over the level-up button of Q / W / E / R only while you have a skill point to spend. Press Test with League
        open in Borderless: the frames stay on all four buttons while you move the X / Y sliders, so they line up in two seconds.
      </p>
    </div>
  );
}
