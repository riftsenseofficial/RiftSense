import { ThumbsDown, ThumbsUp, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { openPaywall } from '../../coach/paywall';
import { INTENTS, PERSONALITIES, PERSONALITY_NAMES, suggested, type Intent, type Message, type Personality } from '../../intelligence/coach';
import { text, type Text } from '../../intelligence/lol';
import MicButton from '../../voicecoach/MicButton';
import { setTalk, useTalk, useVoiceCoach } from '../../voicecoach/store';
import { cx } from '../../lib/cx';
import { useText } from '../lolcoach/shared';
import { button, Field, input, primary, Toggle } from '../theory/parts';
import { matchName, Source, spotOf } from './bits';
import type { Section } from './PersonalCoach';

const LEVEL: Record<'low' | 'medium' | 'high', Text> = { low: text('Few matches: a hint', 'Malo mečeva: samo nagovještaj'), medium: text('Fairly sure', 'Prilično sigurno'), high: text('Many matches: sure', 'Mnogo mečeva: sigurno') };
const icon = 'flex h-7 w-7 items-center justify-center rounded-md text-ink-muted transition hover:bg-brand-primary/15 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent';

export default function Chat({ c, lang, onSpot, go }: Section) {
  const tx = useText(), f = c.facts!, list = c.record.conversations.filter((x) => x.game === c.game && x.playerId === f.playerId);
  const [open, setOpen] = useState<string | null>(list[0]?.id ?? null), [match, setMatch] = useState<string | null>(list[0]?.matchId ?? null), [q, setQ] = useState(''), end = useRef<HTMLDivElement>(null);
  const now = list.find((x) => x.id === open) ?? null, busy = c.asking;
  const matches = useMemo(() => (f.game === 'lol' ? f.all.map((v) => v.matchId) : f.matches.map((m) => m.identity.matchId)).slice(0, 25), [f]);
  const next = useMemo<Intent[]>(() => suggested(c.game, match !== null), [c.game, match]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'nearest' }); }, [now?.messages.length, busy]);
  // A question by voice goes into the conversation on the screen, and a new one it started is opened here.
  const talk = useTalk(), consent = useVoiceCoach().consentAt !== null, spokenId = talk?.game === c.game ? talk.conversationId : null;
  useEffect(() => { if (spokenId) setOpen(spokenId); }, [spokenId]);
  const byVoice = () => { if (!consent) { go('voice'); return false; } setTalk({ game: c.game, conversationId: now?.id ?? null, matchId: match }); return true; };
  const send = async (question: string, intent?: Intent) => {
    if (busy || !question.trim()) return;
    setQ('');
    const id = await c.ask(question, { conversationId: now?.id ?? null, matchId: match, intent });
    if (id) setOpen(id);
  };
  const start = (matchId: string | null) => { setOpen(null); setMatch(matchId); };
  const set = c.record.settings;
  return (
    <div className="grid items-start gap-4 min-[1000px]:grid-cols-[240px_minmax(0,1fr)]">
      <aside className="panel flex flex-col gap-3 px-3 py-3" aria-label={tx(text('Conversations', 'Razgovori'))}>
        <button type="button" className={button} onClick={() => start(null)}>{tx(text('New conversation', 'Novi razgovor'))}</button>
        {!list.length && <p className="px-1 text-[13px] leading-snug text-ink-muted">{tx(text('Your conversations stay here, on this computer.', 'Tvoji razgovori ostaju ovdje, na ovom računaru.'))}</p>}
        <ul className="flex max-h-[420px] flex-col gap-0.5 overflow-y-auto">
          {list.map((x) => (
            <li key={x.id} className="flex items-center">
              <button type="button" aria-current={open === x.id} onClick={() => { setOpen(x.id); setMatch(x.matchId); }} className={cx('min-w-0 flex-1 rounded-md px-2 py-1.5 text-left transition', open === x.id ? 'bg-brand-primary/20 text-ink' : 'text-ink-body hover:bg-obsidian-raised')}>
                <span className="block truncate text-[13px] font-semibold">{x.title}</span>
                <span className="num block truncate text-[12px] text-ink-muted">{x.matchId ? matchName(c, x.matchId, lang) : new Date(x.updatedAt).toLocaleDateString(lang === 'sr' ? 'sr-Latn' : 'en-GB')}</span>
              </button>
              <button type="button" className={icon} aria-label={`${tx(text('Delete conversation', 'Obriši razgovor'))}: ${x.title}`} onClick={() => { if (open === x.id) start(null); void c.change((s) => s.removeConversation(c.id, x.id)); }}><Trash2 size={14} /></button>
            </li>
          ))}
        </ul>
        <div className="flex flex-col gap-2.5 border-t border-line pt-3">
          <Field label={text('How the coach talks', 'Kako trener govori')}>
            <select className={input} value={set.personality} title={tx(PERSONALITY_NAMES[set.personality].note)} onChange={(e) => void c.change((s) => s.setSettings(c.id, { personality: e.target.value as Personality }))}>{PERSONALITIES.map((p) => <option key={p} value={p}>{tx(PERSONALITY_NAMES[p].name)}</option>)}</select>
          </Field>
          <Toggle on={set.online} onChange={(online) => void c.change((s) => s.setSettings(c.id, { online }))} label={text('Written answers', 'Pisani odgovori')} />
          <p className="text-[12px] leading-snug text-ink-muted">{tx(set.online
            ? text('Your question and the few facts it needs go to the RiftSense server and its language service. Your name, match list and match ids do not.', 'Tvoje pitanje i nekoliko činjenica koje su mu potrebne idu na RiftSense server i njegov jezički servis. Ime, lista mečeva i oznake mečeva ne idu.')
            : text('Off: answers are made on this computer and nothing is sent.', 'Isključeno: odgovori se prave na ovom računaru i ništa se ne šalje.'))}</p>
        </div>
      </aside>

      <section className="panel flex min-h-[460px] flex-col px-5 py-4" aria-label={tx(text('Conversation', 'Razgovor'))}>
        <div className="flex flex-wrap items-center gap-2 border-b border-line pb-3 text-[13px] text-ink-muted">
          <label className="flex items-center gap-2">{tx(text('About', 'O čemu'))}
            <select className={input} value={match ?? ''} onChange={(e) => start(e.target.value || null)}><option value="">{tx(text('All my matches', 'Svi moji mečevi'))}</option>{match && !matches.includes(match) && <option value={match}>{matchName(c, match, lang)}</option>}{matches.map((m) => <option key={m} value={m}>{matchName(c, m, lang)}</option>)}</select>
          </label>
        </div>
        <div className="flex flex-1 flex-col gap-4 py-4" role="log" aria-live="polite">
          {!now?.messages.length && !busy && (
            <div className="flex flex-col gap-3">
              <p className="max-w-[60ch] text-[14px] leading-relaxed text-ink-body">{tx(text('Ask about your finished matches. Every answer shows the matches and moments it comes from, and says so when there is not enough data.', 'Pitaj o svojim završenim mečevima. Svaki odgovor pokazuje mečeve i trenutke iz kojih je nastao, a kad podataka nema dovoljno, to i kaže.'))}</p>
              <div className="flex flex-wrap gap-2">{next.map((i) => <Ask key={i} t={INTENTS[i]} onAsk={(t) => void send(t, i)} />)}</div>
            </div>
          )}
          {now?.messages.map((m) => (m.by === 'player'
            ? <p key={m.id} className="ml-auto max-w-[75%] whitespace-pre-wrap rounded-lg bg-brand-primary/25 px-3.5 py-2 text-[14px] leading-snug text-ink">{m.text}</p>
            : answer(m)))}
          {busy && <div className="flex items-center gap-3 text-[13.5px] text-ink-muted" role="status">{tx(text('Looking through your matches…', 'Gledam tvoje mečeve…'))}{set.online && <button type="button" className={button} onClick={c.cancel}>{tx(text('Stop', 'Zaustavi'))}</button>}</div>}
          {c.note && !busy && <p role="status" className="text-[13px] text-ink-muted">{tx(c.note)} {c.note.en.includes('package') && <button type="button" className="font-semibold text-brand-soft hover:text-ink" onClick={() => void openPaywall('coach')}>{tx(text('See packages', 'Pogledaj pakete'))}</button>}</p>}
          <div ref={end} />
        </div>
        {!!now?.messages.length && !busy && <div className="mb-3 flex flex-wrap gap-2">{(now.messages[now.messages.length - 1]!.facts.length ? (['evidence', 'moment', ...next] as Intent[]) : next).filter((i) => !now.messages.some((m) => m.topic === i)).slice(0, 4).map((i) => <Ask key={i} t={INTENTS[i]} onAsk={(t) => void send(t, i)} />)}</div>}
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void send(q); }}>
          <input className={cx(input, 'min-w-0 flex-1')} value={q} maxLength={600} onChange={(e) => setQ(e.target.value)} aria-label={tx(text('Your question', 'Tvoje pitanje'))} placeholder={tx(text('Ask about your matches', 'Pitaj o svojim mečevima'))} />
          <button type="submit" className={primary} disabled={busy || !q.trim()}>{tx(text('Ask', 'Pitaj'))}</button>
          <MicButton before={byVoice} />
        </form>
      </section>
    </div>
  );

  function answer(m: Message) {
    // Two matches can give the same sentence, so each line takes the next unused fact with its text.
    const say = m.lang ?? lang, left = [...m.facts], next = (en: string) => { const i = left.findIndex((x) => x.text.en === en); return i < 0 ? null : left.splice(i, 1)[0]!; };
    const rate = (r: 'helpful' | 'not_helpful') => void c.change((s) => s.rate(c.id, now!.id, m.id, m.feedback === r ? null : r));
    return (
      <article key={m.id} className="flex max-w-[82ch] flex-col gap-2 border-l-2 border-brand-accent pl-4">
        {m.source === 'written' && m.text.split('\n\n').map((p, i) => <p key={i} className="text-[14px] leading-relaxed text-ink">{p}</p>)}
        {m.lines.map((l, i) => { const s = next(l.en), at = s && spotOf(s); return <p key={i} className="text-[14px] leading-relaxed text-ink">{l[say]}{at && <> <Source spot={at} c={c} lang={say} onOpen={onSpot} /></>}</p>; })}
        {m.source === 'written' && m.facts.length > 0 && (
          <details className="text-[13px] text-ink-muted" open><summary className="cursor-pointer font-semibold">{tx(text(`Based on ${m.facts.length} facts`, `Na osnovu činjenica: ${m.facts.length}`))}</summary>
            <ul className="mt-1.5 flex flex-col gap-1">{m.facts.map((x) => { const at = spotOf(x); return <li key={x.id} className="leading-snug">{x.text[say]} {at && <Source spot={at} c={c} lang={say} onOpen={onSpot} />}</li>; })}</ul></details>
        )}
        <div className="flex items-center gap-1 text-[12px] text-ink-muted">
          {m.confidence && m.confidence !== 'insufficient' && <span className="mr-2">{tx(LEVEL[m.confidence])}</span>}
          <button type="button" className={cx(icon, m.feedback === 'helpful' && '!text-status-success-text')} aria-pressed={m.feedback === 'helpful'} aria-label={tx(text('Helpful', 'Korisno'))} onClick={() => rate('helpful')}><ThumbsUp size={14} /></button>
          <button type="button" className={cx(icon, m.feedback === 'not_helpful' && '!text-status-danger-text')} aria-pressed={m.feedback === 'not_helpful'} aria-label={tx(text('Not helpful', 'Nije korisno'))} onClick={() => rate('not_helpful')}><ThumbsDown size={14} /></button>
        </div>
      </article>
    );
  }
}
function Ask({ t, onAsk }: { t: Text; onAsk: (t: string) => void }) {
  const tx = useText();
  return <button type="button" onClick={() => onAsk(tx(t))} className="rounded-lg border border-line bg-obsidian-raised px-3 py-1.5 text-left text-[13px] text-ink-body transition hover:border-brand-accent hover:text-ink">{tx(t)}</button>;
}
