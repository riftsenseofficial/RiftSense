import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { openPaywall } from '../coach/paywall';
import { useText } from '../components/lolcoach/shared';
import { useCoach } from '../components/personalcoach/useCoach';
import { button, input } from '../components/theory/parts';
import { text, type Text } from '../intelligence/lol';
import { PROBLEMS, SILENT, type Phase } from '../intelligence/voice';
import { cx } from '../lib/cx';
import { ask, closePanel, pipeline, setCoach, useVoice } from './controller';
import MicButton from './MicButton';
import { openConsent } from './open';
import { useAccess, useVoiceCoach } from './store';

const PHASE: Record<Phase, Text> = {
  idle: text('Ready', 'Spreman'), opening: text('Starting the microphone…', 'Pokrećem mikrofon…'), listening: text('Listening. Release to ask.', 'Slušam. Pusti taster da pitaš.'),
  transcribing: text('Recognising what you said…', 'Prepoznajem šta si rekao…'), thinking: text('Looking for the answer…', 'Tražim odgovor…'), speaking: text('Speaking', 'Govorim'),
};
const BUY = new Set(['upgrade_required', 'subscription_required']);

/** One question at a time: what was heard, the answer while it is being made, and a way to stop or type. */
export default function VoicePanel({ game }: { game: 'lol' | 'tft' }) {
  const tx = useText(), v = useVoice(), s = useVoiceCoach(), access = useAccess(), { ready, failed } = useCoach(game), [q, setQ] = useState(''), log = useRef<HTMLDivElement>(null);
  useEffect(() => { setCoach({ ready, failed }); });
  useEffect(() => () => setCoach({ ready: null, failed: false }), []);
  useEffect(() => { log.current?.scrollTo({ top: 0 }); }, [v.heard]);
  const busy = v.phase !== 'idle', noPlan = access.state === 'no' && access.code !== null && BUY.has(access.code);
  return (
    <section data-no-i18n aria-label={tx(text('Voice coach', 'Glasovni trener'))} onKeyDown={(e) => { if (e.key === 'Escape') { if (busy) pipeline.interrupt(); else closePanel(); } }}
      className="panel fixed bottom-5 left-1/2 z-40 flex w-[480px] max-w-[calc(100vw-40px)] -translate-x-1/2 flex-col gap-3 px-4 py-3 shadow-glow-accent">
      <div className="flex items-center gap-2.5">
        <span aria-hidden className={cx('h-2 w-2 shrink-0 rounded-full', v.phase === 'listening' ? 'animate-pulse bg-status-danger motion-reduce:animate-none' : busy ? 'animate-pulse bg-brand-accent motion-reduce:animate-none' : 'bg-line')} />
        <p role="status" className="flex-1 text-[13px] font-semibold text-ink">{tx(PHASE[v.phase])}</p>
        {busy && <button type="button" className={cx(button, '!h-7 !px-2.5 !text-[12.5px]')} onClick={() => pipeline.interrupt()}>{tx(text('Stop', 'Zaustavi'))}</button>}
        <button type="button" aria-label={tx(text('Close', 'Zatvori'))} onClick={closePanel} className="text-ink-muted hover:text-ink"><X size={16} /></button>
      </div>
      {(v.heard || v.answer.length > 0) && (
        <div ref={log} className="flex max-h-[24vh] flex-col gap-2 overflow-y-auto" aria-live="polite">
          {v.heard && <p className="ml-auto max-w-[85%] rounded-lg bg-brand-primary/25 px-3 py-1.5 text-[13.5px] leading-snug text-ink">{v.heard}</p>}
          {v.answer.map((p, i) => <p key={i} className="text-[14px] leading-relaxed text-ink">{p}</p>)}
        </div>
      )}
      {v.problem && <p role="alert" className="text-[13px] leading-snug text-status-warning-text">{tx(PROBLEMS[v.problem] ?? PROBLEMS.failed!)}</p>}
      {v.problem === 'no_consent' && <button type="button" className={cx(button, 'self-start')} onClick={openConsent}>{tx(text('Voice settings', 'Podešavanja glasa'))}</button>}
      {noPlan && <button type="button" className={cx(button, 'self-start')} onClick={() => void openPaywall('coach')}>{tx(text('See packages', 'Pogledaj pakete'))}</button>}
      {v.fellBack && <p className="text-[12.5px] text-ink-muted">{tx(text('The chosen microphone is not connected, so the default one is used.', 'Izabrani mikrofon nije povezan, pa se koristi podrazumijevani.'))}</p>}
      {v.mute && !noPlan && <p className="text-[12.5px] text-ink-muted">{tx(SILENT[v.mute] ?? SILENT.other!)}</p>}
      {ready?.note && !busy && v.answer.length > 0 && !noPlan && <p className="text-[12.5px] text-ink-muted">{tx(ready.note)}</p>}
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (q.trim()) { ask(q); setQ(''); } }}>
        <input className={cx(input, 'min-w-0 flex-1')} value={q} maxLength={600} onChange={(e) => setQ(e.target.value)} aria-label={tx(text('Type a question', 'Ukucaj pitanje'))} placeholder={tx(text('Or type a question', 'Ili ukucaj pitanje'))} />
        <button type="submit" className={button} disabled={!q.trim()}>{tx(text('Ask', 'Pitaj'))}</button>
        <MicButton />
      </form>
      <p className="text-[12px] text-ink-muted">{s.lang === 'sr' ? tx(text('Speaking Serbian.', 'Jezik govora: srpski.')) : tx(text('Speaking English.', 'Jezik govora: engleski.'))}{s.consentAt !== null && s.hotkey ? ` ${tx(text(`Hold ${s.hotkey} to talk.`, `Drži ${s.hotkey} da govoriš.`))}` : ''}</p>
    </section>
  );
}
