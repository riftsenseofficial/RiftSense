import { useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { getMe } from '../coach/api';
import { COACH_WS_URL, coachConfigured } from '../coach/config';
import { getAccessToken } from '../coach/supabase';
import { onSystemResume } from '../lib/resume';
import { isTauri } from '../lib/tauri';
import { gameStarted, getVoiceSettings, speak as speakNeural } from './voice';
import type { LiveGame, LivePlayer } from '../types/live';

/**
 * One card for the CoachCards widget: a backend card (`{"type":"card"}`), a voice-coach answer
 * (`kind: 'answer'`, with the player's `question`), or the push-to-talk state
 * (`kind: 'ptt-listening' | 'ptt-thinking'`).
 */
export interface CoachCard {
  kind: string;
  severity: 'info' | 'warning' | 'critical' | (string & {});
  title: string;
  text: string;
  question?: string;
}

interface Shown extends CoachCard {
  id: number;
  until: number;
}

type PttState = 'idle' | 'listening' | 'thinking';

const SEND_EVERY_MS = 5000;
const CARD_MS = 25_000;
const ANSWER_MS = 30_000;
const MAX_CARDS = 3;
/** Not logged in / no package / not registered: stop for this game, never pop anything in game. */
const FINAL_CLOSE = new Set([4401, 4402, 4403]);
/** Basic package: live cards are Standard+ (server closes with 4409 "upgrade_required"). */
const UPGRADE_CLOSE = 4409;
const MAX_RECORD_MS = 15_000;
const MIN_RECORD_MS = 300;
const THINKING_TIMEOUT_MS = 20_000;

/** Backend error codes for questions -> short Serbian text (shown as a small card). */
const QUESTION_ERRORS: Record<string, string> = {
  question_too_fast: 'Sačekaj par sekundi prije sljedećeg pitanja.',
  question_limit: 'Dostignut je limit pitanja za ovaj meč.',
  voice_requires_premium: 'Glasovna pitanja su dio Premium paketa.',
  unsupported_audio: 'Snimak nije uspio, probaj ponovo.',
  audio_too_large: 'Snimak je predug, pitaj kraće.',
  invalid_audio: 'Snimak nije uspio, probaj ponovo.',
  empty_question: 'Nisam te čuo, pokušaj ponovo.',
};

const player = (p: LivePlayer) => ({ champion: p.championName, is_dead: p.isDead, respawn_timer: p.respawnTimer, level: p.level || 1 });

/** LiveGame (Rust Live Client poller) -> backend LiveSnapshot. null when we don't know who we are. */
export function toSnapshot(g: LiveGame) {
  const a = g.active;
  if (!a || !a.championName) return null;
  const me = g.players.find((p) => p.isActive);
  const hp = a.maxHealth && a.maxHealth > 0 ? Math.min(1, Math.max(0, (a.currentHealth ?? a.maxHealth) / a.maxHealth)) : 1;
  return {
    game_time: Math.max(0, g.gameTime),
    game_mode: g.gameMode || undefined,
    map_id: g.mapNumber || undefined,
    champion: a.championName,
    level: a.level || 1,
    current_gold: a.currentGold,
    health_pct: hp,
    is_dead: me?.isDead ?? false,
    allies: g.players.filter((p) => !p.isActive && p.team === a.team).map(player),
    enemies: g.players.filter((p) => p.team !== a.team).map(player),
    events: (g.events ?? []).map((e) => ({ name: e.name, time: e.time })),
  };
}

const PREVIEW_CARD: Shown = {
  id: -1, until: Number.MAX_SAFE_INTEGER, kind: 'preview', severity: 'warning',
  title: 'RiftSense Coach', text: 'Zmaj za 45 s i protivnički jungler je mrtav: pripremi vision i idi sa timom.',
};

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** v2.9.1: server voice lines that the local Voice Alerts (engine/coach/macro.ts) already say. */
export function duplicateOfLocalVoice(kind: string | undefined, v = getVoiceSettings()): boolean {
  return Boolean(kind && v.enabled && v.objectives && kind.startsWith('numbers_'));
}

/** At most this much text per line for the neural voice (the server's limit is 300 characters). */
const COACH_LINE_MAX = 290;

/** Cuts a long coach answer into short lines at sentence (or word) boundaries. */
export function coachLines(text: string): string[] {
  const out: string[] = [];
  let rest = text.replace(/\s+/g, ' ').trim();
  while (rest.length > COACH_LINE_MAX) {
    const head = rest.slice(0, COACH_LINE_MAX);
    const cut = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '));
    const at = cut > 80 ? cut + 1 : head.lastIndexOf(' ') > 80 ? head.lastIndexOf(' ') : COACH_LINE_MAX;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/**
 * Coach answer without server audio: the Microsoft neural voice Srećko (the coach answers in
 * Serbian), never the robotic Windows voice (v2.3.3). Volume follows the Voice Alerts setting.
 */
function speak(text: string) {
  if (!text) return;
  const s = { ...getVoiceSettings(), lang: 'sr' as const };
  for (const line of coachLines(text)) speakNeural(line, s);
}

function play(audioB64: string | null | undefined, mime: string | undefined, fallbackText: string) {
  if (audioB64) {
    try {
      void new Audio(`data:${mime || 'audio/mpeg'};base64,${audioB64}`).play().catch(() => speak(fallbackText));
      return;
    } catch {
      /* fall through to the system voice */
    }
  }
  speak(fallbackText);
}

/**
 * Live RiftSense Coach for the overlay: WebSocket to /api/v1/coach/live while a LoL game runs (or in the
 * overlay preview, for testing push-to-talk), a snapshot every 5 s, the last 3 cards for 25 s each,
 * voice when the server sends audio. Premium: hold Alt+V (Rust global shortcut -> "coach-ptt")
 * to ask the coach by voice. Does nothing when the coach isn't configured or nobody is logged in.
 */
export function useCoachLive(game: LiveGame | null, preview: boolean): CoachCard[] {
  const [cards, setCards] = useState<Shown[]>([]);
  const [ptt, setPtt] = useState<PttState>('idle');
  const gameRef = useRef(game);
  gameRef.current = game;
  const inGame = Boolean(game?.active && game.gameMode !== 'TFT');
  // Preview: socket for questions only (no snapshots of the mock game).
  const active = coachConfigured && (preview || (!preview && inGame));

  useEffect(() => {
    if (!active) return;
    let ws: WebSocket | null = null;
    let stopped = false;
    let sendTimer: number | undefined;
    let retryTimer: number | undefined;
    let thinkingTimer: number | undefined;
    let backoff = 5000;
    let nextId = 1;
    /** Bumped by every connect(): an older connect() that is still awaiting the token gives up. */
    let generation = 0;
    let premium = false;

    // push-to-talk recording state
    let recorder: MediaRecorder | null = null;
    let stream: MediaStream | null = null;
    let startedAt = 0;
    let maxTimer: number | undefined;
    let wantStop = false;

    const push = (c: CoachCard, ms = CARD_MS) => {
      const card: Shown = { ...c, id: nextId++, until: Date.now() + ms };
      setCards((cur) => [card, ...cur.filter((x) => x.until > Date.now())].slice(0, MAX_CARDS));
    };

    const sendSnapshot = () => {
      const g = gameRef.current;
      // v2.8.2: no snapshots from the loading screen (clock at 0): no cards before the match starts.
      if (preview || !g || !gameStarted(g) || !ws || ws.readyState !== WebSocket.OPEN) return;
      const data = toSnapshot(g);
      if (!data) return;
      try {
        ws.send(JSON.stringify({ type: 'snapshot', data }));
      } catch {
        /* socket closing: onclose handles the reconnect */
      }
    };

    const retry = () => {
      if (stopped) return;
      window.clearTimeout(retryTimer);
      retryTimer = window.setTimeout(() => void connect(), backoff);
      backoff = Math.min(backoff * 2, 60_000);
    };

    const stopThinking = () => {
      window.clearTimeout(thinkingTimer);
      setPtt('idle');
    };

    const connect = async () => {
      const mine = ++generation;
      const token = await getAccessToken().catch(() => null);
      if (stopped || mine !== generation) return;
      if (!token) return; // not logged in: nothing to show
      // Push-to-talk is Premium only; the server checks it too (voice_requires_premium).
      try {
        const me = await getMe();
        premium = me.has_active_subscription && me.subscription_tier === 'premium';
      } catch {
        premium = false;
      }
      if (stopped || mine !== generation) return;
      try {
        ws = new WebSocket(`${COACH_WS_URL}/api/v1/coach/live?token=${encodeURIComponent(token)}`);
      } catch {
        retry();
        return;
      }
      ws.onopen = () => {
        backoff = 5000;
        sendSnapshot();
        sendTimer = window.setInterval(sendSnapshot, SEND_EVERY_MS);
      };
      ws.onmessage = (e) => {
        let msg: {
          type?: string; card?: CoachCard; audio_b64?: string | null; mime?: string; kind?: string;
          text?: string; question?: string; detail?: string;
        };
        try {
          msg = JSON.parse(String(e.data));
        } catch {
          return;
        }
        if (msg.type === 'card' && msg.card) {
          push(msg.card);
        } else if (msg.type === 'voice') {
          // v2.9.1: one voice per moment. The local Voice Alerts already call "numbers" plays (with the
          // objective), so the server's spoken copy of the same moment is dropped; the card stays.
          if (!duplicateOfLocalVoice(msg.kind)) play(msg.audio_b64, msg.mime, '');
        } else if (msg.type === 'answer') {
          stopThinking();
          const text = msg.text ?? '';
          push({ kind: 'answer', severity: 'info', title: 'RiftSense Coach', text, question: msg.question || undefined }, ANSWER_MS);
          play(msg.audio_b64, msg.mime, text);
        } else if (msg.type === 'error' && msg.detail && QUESTION_ERRORS[msg.detail]) {
          stopThinking();
          push({ kind: 'ptt-error', severity: 'warning', title: 'RiftSense Coach', text: QUESTION_ERRORS[msg.detail] }, 6000);
        }
      };
      ws.onclose = (e) => {
        window.clearInterval(sendTimer);
        ws = null;
        stopThinking();
        if (FINAL_CLOSE.has(e.code)) {
          stopped = true;
          return;
        }
        if (e.code === UPGRADE_CLOSE) {
          // Once per game (this effect run): a short hint, no reconnect loop, no paywall pop-up in game.
          stopped = true;
          push({ kind: 'upgrade', severity: 'info', title: 'RiftSense Coach', text: 'Live kartice su u Standard paketu.' }, 8000);
          return;
        }
        retry();
      };
    };

    // ------------------------------------------------------------ push-to-talk (Alt+V)
    const finishRecording = () => {
      window.clearTimeout(maxTimer);
      if (recorder && recorder.state !== 'inactive') recorder.stop();
    };

    const startRecording = async () => {
      if (!premium || recorder || !ws || ws.readyState !== WebSocket.OPEN) return; // not Premium: Alt+V shows nothing
      wantStop = false;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (err) {
        console.error('[coach-ptt] microphone unavailable', err);
        push({ kind: 'ptt-error', severity: 'warning', title: 'RiftSense Coach', text: 'Mikrofon nije dostupan.' }, 6000);
        return;
      }
      if (stopped) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const type = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
      const chunks: Blob[] = [];
      const rec = new MediaRecorder(stream, { mimeType: type });
      recorder = rec;
      rec.ondataavailable = (ev) => { if (ev.data.size) chunks.push(ev.data); };
      rec.onstop = () => {
        stream?.getTracks().forEach((t) => t.stop());
        stream = null;
        recorder = null;
        const duration = Date.now() - startedAt;
        if (duration < MIN_RECORD_MS || !chunks.length || !ws || ws.readyState !== WebSocket.OPEN) {
          setPtt('idle');
          return;
        }
        setPtt('thinking');
        thinkingTimer = window.setTimeout(() => setPtt('idle'), THINKING_TIMEOUT_MS);
        void blobToBase64(new Blob(chunks, { type: 'audio/webm' }))
          .then((audio_b64) => ws?.send(JSON.stringify({ type: 'question', audio_b64, mime: 'audio/webm' })))
          .catch(() => setPtt('idle'));
      };
      startedAt = Date.now();
      rec.start();
      setPtt('listening');
      maxTimer = window.setTimeout(finishRecording, MAX_RECORD_MS);
      if (wantStop) finishRecording(); // key was released while the mic was starting
    };

    let unlisten: (() => void) | null = null;
    if (isTauri()) {
      void listen<{ down: boolean }>('coach-ptt', (e) => {
        if (e.payload?.down) void startRecording();
        else {
          wantStop = true;
          finishRecording();
        }
      }).then((u) => { if (stopped) u(); else unlisten = u; });
    }

    // PC woke up from sleep: the old socket is usually half-open (no onclose for minutes) and the
    // token may have expired. Drop it without waiting and connect fresh, once.
    const reconnectNow = () => {
      if (stopped) return;
      window.clearInterval(sendTimer);
      window.clearTimeout(retryTimer);
      if (ws) {
        ws.onopen = ws.onmessage = ws.onclose = null;
        try {
          ws.close();
        } catch {
          /* already closed */
        }
        ws = null;
      }
      if (recorder && recorder.state !== 'inactive') recorder.stop();
      stopThinking();
      backoff = 5000;
      void connect();
    };
    const offResume = onSystemResume(reconnectNow);

    void connect();
    return () => {
      stopped = true;
      offResume();
      unlisten?.();
      window.clearInterval(sendTimer);
      window.clearTimeout(retryTimer);
      window.clearTimeout(maxTimer);
      window.clearTimeout(thinkingTimer);
      if (recorder && recorder.state !== 'inactive') recorder.stop();
      stream?.getTracks().forEach((t) => t.stop());
      ws?.close();
      setCards([]);
      setPtt('idle');
    };
  }, [active, preview]);

  // Drop cards whose time is over.
  useEffect(() => {
    if (!cards.length) return;
    const soonest = Math.min(...cards.map((c) => c.until)) - Date.now();
    const id = window.setTimeout(() => setCards((c) => c.filter((x) => x.until > Date.now())), Math.max(250, soonest));
    return () => window.clearTimeout(id);
  }, [cards]);

  const status: CoachCard[] =
    ptt === 'listening' ? [{ kind: 'ptt-listening', severity: 'info', title: 'RiftSense Coach', text: 'Slušam…' }]
      : ptt === 'thinking' ? [{ kind: 'ptt-thinking', severity: 'info', title: 'RiftSense Coach', text: 'Razmišljam…' }]
        : [];
  const base = preview && coachConfigured ? [PREVIEW_CARD, ...cards] : cards;
  return [...status, ...base].slice(0, MAX_CARDS + 1);
}
