import { useEffect, useRef, useState } from 'react';
import { useLcu } from '../../context/LcuContext';
import { useRight } from '../../coach/entitlements';
import { useLang } from '../../i18n';
import { roleName } from '../../intelligence/coach';
import { text } from '../../intelligence/lol';
import { queueName } from '../../intelligence/tft';
import { Chips, Empty, Panel, useText } from '../lolcoach/shared';
import { PLAYING } from '../tft/lab/TftLab';
import { button, Field, input } from '../theory/parts';
import { useDeepView } from '../../state/deepView';
import { MomentPanel, type Spot } from './bits';
import Chat from './Chat';
import Exercises from './Exercises';
import Goals from './Goals';
import Locked from './Locked';
import Memory from './Memory';
import Progress, { showDays } from './Progress';
import Voice from './Voice';
import { scopeKey, useCoach, type Coach, type Role } from './useCoach';

export interface Section { c: Coach; lang: 'en' | 'sr'; onSpot: (s: Spot) => void; go: (s: SectionId) => void }
export type SectionId = 'chat' | 'progress' | 'goals' | 'exercises' | 'memory' | 'voice';
const SECTIONS = [
  { id: 'chat', t: text('Conversation', 'Razgovor') }, { id: 'progress', t: text('Progress', 'Napredak') }, { id: 'goals', t: text('Training', 'Trening') },
  { id: 'exercises', t: text('Exercises', 'Vježbe') }, { id: 'memory', t: text('Memory', 'Pamćenje') }, { id: 'voice', t: text('Voice', 'Glas') },
] as const;
const VIEW = { chat: Chat, progress: Progress, goals: Goals, exercises: Exercises, memory: Memory, voice: Voice };
const ROLES = ['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'] as const;
let kept: SectionId = 'chat';

/** The player's own coach: works only on finished matches and is closed while one is played. */
export default function PersonalCoach({ game, onOpenMatch }: { game: 'lol' | 'tft'; onOpenMatch?: (gameId: number) => void }) {
  const tx = useText(), lcu = useLcu();
  if (PLAYING.has(lcu.gameflow)) return <div data-no-i18n><Panel title={text('Personal coach', 'Lični trener')}><Empty>{tx(text('The coach is closed during a match. It opens again when the match is over.', 'Trener je zatvoren tokom meča. Otvara se ponovo kad se meč završi.'))}</Empty></Panel></div>;
  return <Open game={game} onOpenMatch={onOpenMatch} />;
}

function Open({ game, onOpenMatch }: { game: 'lol' | 'tft'; onOpenMatch?: (gameId: number) => void }) {
  const tx = useText(), lang = useLang(), { ready: c, failed } = useCoach(game), training = useRight('training_plans');
  const [section, setSection] = useState<SectionId>(kept), [spot, setSpot] = useState<Spot | null>(null), top = useRef<HTMLDivElement>(null);
  const go = (s: SectionId) => { kept = s; setSection(s); };
  const [visit, setVisit] = useState(0);
  useDeepView('coach', (v) => {
    if (v.days) showDays(v.days);
    if (v.section) go(v.section);
    setSpot(v.spot ?? null);
    setVisit((n) => n + 1);
  });
  useEffect(() => { if (spot) top.current?.scrollIntoView({ block: 'start' }); }, [spot]);
  if (!c) return <div data-no-i18n className="panel px-5 py-5"><Empty>{tx(failed ? text('Your saved data could not be read. Restart the app and try again.', 'Tvoji sačuvani podaci se ne mogu pročitati. Pokreni aplikaciju ponovo i probaj opet.') : text('Reading your matches…', 'Čitam tvoje mečeve…'))}</Empty></div>;
  const f = c.facts, View = VIEW[section];
  return (
    <div data-no-i18n className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[320px] flex-1"><Chips label={tx(text('Part of the coach', 'Dio trenera'))} items={SECTIONS.map((s) => ({ id: s.id, label: tx(s.t) }))} value={section} onPick={go} /></div>
        {f?.game === 'lol' && c.players.length > 1 && <Field label={text('Account', 'Nalog')}><select className={input} value={c.player ?? ''} onChange={(e) => c.setPlayer(e.target.value)}>{c.players.map((p, i) => <option key={p} value={p}>{c.loaded.players.find((x) => x.playerId === p)?.riotId ?? `${tx(text('Account', 'Nalog'))} ${i + 1}`}</option>)}</select></Field>}
        {f?.game === 'lol' && <Field label={text('Role', 'Pozicija')}><select className={input} value={f.role ?? ''} onChange={(e) => c.setRole((e.target.value || undefined) as Role | undefined)}>{!f.role && <option value="">–</option>}{ROLES.map((r) => <option key={r} value={r}>{tx(roleName(r))}</option>)}</select></Field>}
        {f?.game === 'tft' && c.scopes.length > 1 && <Field label={text('Set and queue', 'Set i queue')}><select className={input} value={c.scope ? scopeKey(c.scope) : ''} onChange={(e) => c.setScope(e.target.value)}>{c.scopes.map((s) => <option key={scopeKey(s)} value={scopeKey(s)}>Set {s.set}, {tx(queueName(s.queueId))}</option>)}</select></Field>}
        <button type="button" className={button} onClick={() => void c.reload()}>{tx(text('Refresh', 'Osvježi'))}</button>
      </div>
      {c.unsaved && <p role="alert" className="text-[13px] text-status-danger-text">{tx(text('The last change could not be saved. Try again.', 'Posljednja promjena nije sačuvana. Pokušaj ponovo.'))}</p>}
      <div ref={top} className="scroll-mt-4">{spot && f && <MomentPanel spot={spot} c={c} onClose={() => setSpot(null)} onOpenMatch={onOpenMatch} />}</div>
      {!f && section !== 'memory' && section !== 'voice' ? (
        <Panel title={text('No matches yet', 'Još nema mečeva')}><Empty>{tx(game === 'lol'
          ? text('The coach learns from your finished matches. Start the League client while RiftSense is open: your matches are read and analysed on their own.', 'Trener uči iz tvojih završenih mečeva. Pokreni League klijent dok je RiftSense otvoren: mečevi se čitaju i analiziraju sami.')
          : text('The coach learns from your finished TFT matches. Load them in Post-game Coach first.', 'Trener uči iz tvojih završenih TFT mečeva. Prvo ih učitaj u Post-game Coachu.'))}</Empty></Panel>
      ) : training.state === 'no' && (section === 'goals' || section === 'exercises') ? (
        <Panel title={section === 'goals' ? text('Training', 'Trening') : text('Exercises', 'Vježbe')}><Locked right={training} what={text('A training plan and exercises made from your own matches.', 'Plan treninga i vježbe napravljene iz tvojih mečeva.')} /></Panel>
      ) : <View key={`${section}${c.player}${c.scope ? scopeKey(c.scope) : ''}${visit}`} c={c} lang={lang} onSpot={setSpot} go={go} />}
    </div>
  );
}
