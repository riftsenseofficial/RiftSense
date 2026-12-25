import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CoachApiError, coachChat, isOffline, type WrittenAnswer } from '../../coach/api';
import { getSession } from '../../coach/supabase';
import { useLcu } from '../../context/LcuContext';
import { useDDragon } from '../../hooks/useDDragon';
import { useLang } from '../../i18n';
import {
  answerQuestion, askedIn, earlier, emptyRecord, lolFacts, mainRole, packet, tftFacts, type CoachRecord, type CoachStore, type Facts, type Intent, type LolFacts, type Message, type Names, type Packet, type Reply,
} from '../../intelligence/coach';
import { appStorage } from '../../intelligence/app/storage';
import type { MatchSummary, PlayerIdentity } from '../../intelligence/core';
import type { Known } from '../../intelligence/voice';
import { announce, onCoachChange } from '../../state/coachChange';
import { text, type LolMatchValues, type LolRecord, type Text } from '../../intelligence/lol';
import type { MemoryRecord } from '../../intelligence/memory';
import { currentSet, sets, TftStore, scopes, type RoundLog, type Scope } from '../../intelligence/tft';
import type { StoredRecording } from '../../intelligence/vision';
import { useLab } from '../tft/lab/ui';

export type Role = LolFacts['role'];
interface Loaded {
  profileId: string; players: PlayerIdentity[]; matches: MatchSummary[]; values: LolMatchValues[]; records: { playerId: string; record: LolRecord }[];
  logs: RoundLog[]; recordings: StoredRecording[]; memory: MemoryRecord | null; completed: Map<string, ReadonlySet<number> | null>; now: number;
}
export const scopeKey = (s: Scope): string => `${s.playerId}|${s.set}|${s.queueId}`;
const profileId = async (): Promise<string> => (await getSession().catch(() => null))?.user.id ?? 'device';
/** A side source that cannot be read costs its own part of the page, not the whole coach. */
const soft = <T,>(p: Promise<T>, other: T): Promise<T> => p.catch((e: unknown) => { console.warn('[coach]', e); return other; });

const WHY: Record<string, Text> = {
  subscription_required: text('Written answers need a package. This one was made on your computer.', 'Za pisane odgovore treba paket. Ovaj je napravljen na tvom računaru.'),
  missing_token: text('Sign in for written answers. This one was made on your computer.', 'Prijavi se za pisane odgovore. Ovaj je napravljen na tvom računaru.'),
  offline: text('The server did not answer, so this answer was made on your computer.', 'Server nije odgovorio, pa je ovaj odgovor napravljen na tvom računaru.'),
  player_limit: text('You used all written answers for today. This one was made on your computer.', 'Potrošio si današnje pisane odgovore. Ovaj je napravljen na tvom računaru.'),
  month_limit: text('You used all written answers of your package for this month. This one was made on your computer.', 'Potrošio si pisane odgovore iz svog paketa za ovaj mjesec. Ovaj je napravljen na tvom računaru.'),
  upgrade_required: text('Your package has no written answers. This one was made on your computer.', 'Tvoj paket nema pisane odgovore. Ovaj je napravljen na tvom računaru.'),
  too_many_requests: text('Too many questions in one minute. This answer was made on your computer.', 'Previše pitanja u jednom minutu. Ovaj odgovor je napravljen na tvom računaru.'),
  check: text('The written answer said something your matches do not show, so it was not used.', 'Pisani odgovor je tvrdio nešto što tvoji mečevi ne pokazuju, pa nije iskorišćen.'),
};
const whyNot = (reason: string): Text => (reason.startsWith('check_') ? WHY.check! : WHY[reason] ?? WHY.offline!);

/** A question asked by voice: the answer is handed over in pieces while it is being made. */
export interface Spoken {
  signal: AbortSignal; lang: 'en' | 'sr'; mic: boolean;
  onContext: () => void;
  onText: (paragraph: string, quiet?: boolean) => void;
  /** Written answer, paragraph by paragraph. */
  write: (p: Packet, signal: AbortSignal, onParagraph: (p: WrittenAnswer['paragraphs'][number]) => void) => Promise<WrittenAnswer>;
}
interface AskOptions { conversationId: string | null; matchId: string | null; intent?: Intent; known?: Known | null; spoken?: Spoken }

export type Coach = NonNullable<ReturnType<typeof useCoach>['ready']>;

/** Loads the player's own local data and builds the facts of the coach. Reads only what is on this computer. */
export function useCoach(game: 'lol' | 'tft') {
  const lang = useLang(), { status, summoner } = useLcu(), dd = useDDragon();
  const [loaded, setLoaded] = useState<Loaded | null>(null), [record, setRecord] = useState<CoachRecord>(emptyRecord), [failed, setFailed] = useState(false);
  const [player, setPlayer] = useState<string | null>(null), [role, setRole] = useState<Role | undefined>(undefined), [scope, setScope] = useState<string | null>(null);
  const [unsaved, setUnsaved] = useState(false), [asking, setAsking] = useState(false), [note, setNote] = useState<Text | null>(null), stop = useRef<AbortController | null>(null), busy = useRef(false);
  const puuid = status === 'connected' ? summoner?.puuid ?? '' : '';

  const load = useCallback(async () => {
    try {
      const [app, vision, id] = await Promise.all([import('../../intelligence/app'), import('../vision/bridge'), profileId()]), tft = new TftStore(appStorage);
      const [players, matches, records, file, rec, own, coach, me] = await Promise.all([
        app.data.players(), app.data.matches(), app.lol.records(), soft(tft.read().then((f) => f.logs), []),
        soft(vision.vision.read().then((r) => r.recordings), []), soft(app.memory.inspect(id).then((m) => m.record), null), app.coach.read(id), puuid ? app.lolPlayerId(puuid) : null,
      ]);
      const values = (await Promise.all(players.map((p) => app.lol.history(p.playerId)))).flat();
      // The newest twelve patches: enough for every saved match that still says something, without a queue of downloads.
      const seen = [...new Set([...records.map((r) => r.record), ...matches.filter((m) => m.stats.game === 'lol')].sort((a, b) => (b.playedAt ?? 0) - (a.playedAt ?? 0)).flatMap((m) => m.patch.patch ?? []))].slice(0, 12);
      const completed = new Map(await Promise.all(seen.map(async (p) => [p, await Promise.race([app.lolSource(false).completedItems(p), new Promise<null>((r) => setTimeout(r, 5000, null))])] as const)));
      setLoaded({ profileId: id, players, matches, values, records, logs: file, recordings: rec, memory: own, completed, now: Date.now() });
      setRecord(coach); setFailed(false);
      if (me) setPlayer((p) => p ?? me);
    } catch (e) { console.warn('[coach]', e); setFailed(true); }
  }, [puuid, dd.ready]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [load]);
  useEffect(() => () => stop.current?.abort(), []);
  // The voice panel and the coach page can be open together: a change in one is shown in the other.
  const profile = loaded?.profileId;
  useEffect(() => profile === undefined ? undefined : onCoachChange(() => { void import('../../intelligence/app').then((app) => app.coach.read(profile)).then(setRecord, (e: unknown) => console.warn('[coach]', e)); }), [profile]);

  const lolPlayers = useMemo(() => {
    const n = new Map<string, number>();
    for (const v of loaded?.values ?? []) n.set(v.playerId, (n.get(v.playerId) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  }, [loaded]);
  const all = useMemo(() => scopes(loaded?.matches ?? []), [loaded]);
  const nowScope = all.find((s) => scopeKey(s) === scope) ?? all[0] ?? null, set = nowScope?.set ?? null;
  const { lab } = useLab(set !== null && sets().includes(set) ? set : currentSet()), fit = lab && lab.set.set === set ? lab : null;
  const who = player && lolPlayers.includes(player) ? player : lolPlayers[0] ?? null;

  // The analysis of the full matches does not depend on settings or conversations, so it is kept apart.
  const base = useMemo<Facts | null>(() => {
    if (!loaded) return null;
    if (game === 'tft') return !nowScope ? null : tftFacts({ now: loaded.now, matches: loaded.matches, scope: nowScope, logs: loaded.logs, rules: fit?.rules ?? null, set: fit?.set ?? null, recordings: loaded.recordings });
    return !who ? null : lolFacts({
      playerId: who, now: loaded.now, values: loaded.values, records: loaded.records.filter((r) => r.playerId === who).map((r) => r.record), summaries: loaded.matches,
      role: role ?? mainRole(loaded.values.filter((v) => v.playerId === who)), recordings: loaded.recordings, completed: (p) => (p && loaded.completed.get(p)) || null,
    });
  }, [loaded, game, nowScope, fit, who, role]);
  const facts = useMemo<Facts | null>(() => base && { ...base, record }, [base, record]);

  const names = useMemo<Names>(() => ({
    champion: (id) => dd.champion(id)?.name ?? `Champion ${id}`, item: (id) => dd.item(id)?.name ?? `Item ${id}`,
    trait: (id) => fit?.set.data.traits.find((t) => t.id.toLowerCase() === id.toLowerCase())?.name ?? id.replace(/^(TFT\d*|Set\d+)_/i, '').replace(/([a-z])([A-Z])/g, '$1 $2'),
  }), [dd, fit]);

  if (!loaded) return { failed, ready: null };
  const id = loaded.profileId;
  /** Runs one change and shows the stored result. Throws when it could not be stored. */
  const act = async <T,>(f: (s: CoachStore) => Promise<T>): Promise<T> => {
    const app = await import('../../intelligence/app'), r = await f(app.coach);
    setRecord(await app.coach.read(id));
    setUnsaved(false);
    announce();
    return r;
  };
  /** The same for a button: a failure is told on the page. True when it was stored. */
  const change = (f: (s: CoachStore) => Promise<unknown>): Promise<boolean> => act(f).then(() => true, (e: unknown) => { console.warn('[coach]', e); setUnsaved(true); return false; });

  async function ask(question: string, o: AskOptions): Promise<string | null> {
    const q = question.trim().slice(0, 600);
    if (!facts || !q || busy.current) return null;
    const sp = o.spoken, say = sp?.lang ?? (o.intent ? lang : askedIn(q) ?? lang), other = say === lang ? {} : { lang: say }, mark = sp?.mic ? { spoken: true as const } : {};
    const line = { text: q, facts: [], lines: [], status: 'ok' as const, confidence: null, topic: null };
    busy.current = true; setAsking(true); setNote(null);
    try {
      const reply: Reply = o.known
        ? { intent: null, topic: o.known.topic, status: o.known.status, lines: [...o.known.lines, ...o.known.shown].slice(0, 30).map((l) => text(l.en.slice(0, 1200), l.sr.slice(0, 1200))), facts: o.known.facts.map((f) => ({ ...f, text: text(f.text.en.slice(0, 1200), f.text.sr.slice(0, 1200)) })), confidence: 'insufficient', next: [] }
        : answerQuestion(q, facts, { names, matchId: o.matchId, intent: o.intent, earlier: earlier(record.conversations.find((c) => c.id === o.conversationId)) });
      const aloud = o.known ? o.known.lines.length : reply.lines.length, shown: WrittenAnswer['paragraphs'] = [];
      sp?.onContext();
      let answer: Omit<Message, 'id' | 'at' | 'feedback'> = { by: 'coach', source: 'rules', text: '', lines: reply.lines, facts: reply.facts, status: reply.status, confidence: o.known ? null : reply.confidence, topic: reply.topic ?? reply.intent };
      if (record.settings.online) {
        const ctl = new AbortController(), late = setTimeout(() => ctl.abort(), 30_000);
        stop.current = ctl;
        const end = () => ctl.abort();
        sp?.signal.addEventListener('abort', end);
        if (sp?.signal.aborted) ctl.abort();
        try {
          const p = packet(q, reply, facts, say, record.conversations.find((c) => c.id === o.conversationId) ?? null);
          // An answer cut off after its first paragraphs is kept as far as it was shown.
          const w = await (sp ? sp.write(p, ctl.signal, (x) => { shown.push(x); sp.onText(x.text); }).catch((e: unknown): WrittenAnswer => { if (!shown.length) throw e; return { source: 'written', reason: null, paragraphs: shown, lessons: [] }; }) : coachChat(p, ctl.signal));
          if (w.source === 'written') {
            const used = new Set(w.paragraphs.flatMap((p) => p.refs));
            const general = w.lessons.length ? `\n\n${say === 'sr' ? 'Opšte znanje, ne iz tvojih mečeva' : 'General knowledge, not from your matches'}: ${w.lessons.map((l) => `${l.tema} (${l.id})`).join(', ')}.` : '';
            answer = { ...answer, source: 'written', lines: [], status: 'ok', text: (w.paragraphs.map((p) => p.text).join('\n\n') + general).slice(0, 4000), facts: reply.facts.filter((f) => used.has(f.id)) };
          } else if (w.reason && w.reason !== 'nothing_to_say') setNote(whyNot(w.reason));
        } catch (e) {
          if (e instanceof CoachApiError && e.detail === 'cancelled') setNote(text('Stopped. This answer was made on your computer.', 'Zaustavljeno. Ovaj odgovor je napravljen na tvom računaru.'));
          else setNote(whyNot(e instanceof CoachApiError && !isOffline(e) ? e.detail : 'offline'));
        } finally { clearTimeout(late); sp?.signal.removeEventListener('abort', end); stop.current = null; }
      }
      if (sp?.signal.aborted && !shown.length) return null;
      if (sp && answer.source === 'rules') reply.lines.forEach((l, i) => sp.onText(l[say], i >= aloud));
      const c = await act((s) => s.say(id, { id: o.conversationId, game, playerId: facts.playerId, matchId: o.matchId, title: q.slice(0, 120) }, [{ ...line, by: 'player', source: 'player', ...mark }, { ...answer, ...mark, ...other }]));
      return c.id;
    } catch (e) {
      console.warn('[coach]', e);
      setNote(text('The answer could not be saved. Try again.', 'Odgovor nije sačuvan. Pokušaj ponovo.'));
      return null;
    } finally { busy.current = false; setAsking(false); }
  }

  return {
    failed,
    ready: {
      game, id, loaded, record, facts, names, act, change, unsaved, ask, asking, note, cancel: () => stop.current?.abort(), reload: load,
      players: lolPlayers, player: who, setPlayer: (p: string) => { setPlayer(p); setRole(undefined); }, setRole,
      scopes: all, scope: nowScope, setScope,
    },
  };
}
