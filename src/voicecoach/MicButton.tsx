import { useRef } from 'react';
import { RsIcon } from '../components/brand/RsIcons';
import { useText } from '../components/lolcoach/shared';
import { text } from '../intelligence/lol';
import { cx } from '../lib/cx';
import { pipeline, press, release, useVoice } from './controller';

/** Hold to talk, or one short click to start and one to finish. `before` runs first and can refuse. */
export default function MicButton({ before, className }: { before?: () => boolean; className?: string }) {
  const tx = useText(), v = useVoice(), on = v.phase === 'listening' || v.phase === 'opening', since = useRef(0), toggled = useRef(false);
  const down = () => {
    if (toggled.current && on) { toggled.current = false; release(); since.current = 0; return; }
    if (before && !before()) { since.current = 0; return; }
    since.current = performance.now(); toggled.current = false;
    press();
  };
  const up = () => {
    if (!since.current) return;
    if (performance.now() - since.current < 350) toggled.current = true; else release();
    since.current = 0;
  };
  const label = tx(on ? text('Finish the question', 'Završi pitanje') : text('Ask by voice: hold and speak, or click to start and click to finish', 'Pitaj glasom: drži i govori, ili klikni za početak i klikni za kraj'));
  return (
    <button type="button" aria-pressed={on} aria-label={label} title={label}
      onPointerDown={(e) => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); down(); }} onPointerUp={up} onPointerCancel={() => { since.current = 0; pipeline.interrupt(); }}
      onKeyDown={(e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); down(); } }} onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); up(); } }}
      className={cx('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent', on ? 'border-brand-accent bg-brand-primary text-white' : 'border-line bg-obsidian-slate text-ink hover:border-brand-accent', className)}>
      <RsIcon.mic size={17} />
    </button>
  );
}
