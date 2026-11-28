import { RotateCcw } from 'lucide-react';
import { cx } from '../../lib/cx';
import { DEFAULT_HUD, overlayActions, useOverlaySettings, type HudSettings } from '../../overlay/settings';
import { Slider } from './JungleSettings';

const box = 'rounded-lg border border-line bg-obsidian-raised p-3 text-[12px] text-ink-muted';

/** Skill Level-Up highlight: where the Q / W / E / R icons sit on your screen. */
export default function SkillHudSettings() {
  const h = useOverlaySettings().hud;
  const set = (patch: Partial<HudSettings>) => overlayActions.setHud(patch);
  return (
    <div className={cx(box, 'flex flex-col gap-2.5')}>
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-ink-body">Skill icons position</span>
        <button type="button" onClick={() => set({ ...DEFAULT_HUD })} className="flex items-center gap-1 text-[11px] font-semibold text-ink-body hover:text-ink">
          <RotateCcw size={11} /> Defaults
        </button>
      </div>
      <Slider label="HUD Scale (same as in League)" value={h.scale} min={0} max={100} onChange={(v) => set({ scale: v })} />
      <Slider label="Fine size" value={h.sizeAdjust} min={-30} max={30} unit="%" onChange={(v) => set({ sizeAdjust: v })} />
      <Slider label="Fine X" value={h.offsetX} min={-400} max={400} unit="px" onChange={(v) => set({ offsetX: v })} />
      <Slider label="Fine Y" value={h.offsetY} min={-300} max={300} unit="px" onChange={(v) => set({ offsetY: v })} />
      <p className="text-[11px] leading-snug">
        The gold frame and arrow appear over Q / W / E / R only while you have a skill point to spend. Press Test with League open in
        Borderless and nudge the sliders until the four frames sit on your ability icons.
      </p>
    </div>
  );
}
