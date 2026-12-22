import { MIN_CLIP_MS } from './audio.ts';
import { noTimes, type TurnTimes } from './latency.ts';
import { pieces } from './speech.ts';
import { Speaker, type SpeakerDeps } from './player.ts';

/** A step failed for a known reason; `code` is a key of PROBLEMS. */
export class VoiceProblem extends Error { readonly code: string; constructor(code: string) { super(code); this.code = code; } }
export interface Clip { wav: ArrayBuffer; ms: number; silent: boolean }
export interface Take {
  /** Ends the recording and closes the microphone. */
  stop: () => Promise<Clip>;
  cancel: () => void;
  /** The chosen microphone was not there, so the default one is used. */
  fellBack: boolean;
}
export interface AnswerHooks {
  signal: AbortSignal;
  /** The facts for the answer are ready; the time since the start of the search. */
  onContext: (ms: number) => void;
  /** One finished paragraph, to show and (unless `quiet`) to say. */
  onText: (paragraph: string, quiet?: boolean) => void;
}
export interface PipelineDeps extends SpeakerDeps {
  record: (o: { maxMs: number; onMax: () => void }) => Promise<Take>;
  hear: (clip: Clip, signal: AbortSignal) => Promise<string>;
  answer: (question: string, h: AnswerHooks) => Promise<void>;
  /** Read at the start of each turn. */
  options: () => { spoken: boolean; maxMs: number; blocked: string | null };
  onTurn?: (t: TurnTimes) => void;
  now?: () => number;
}
export type Phase = 'idle' | 'opening' | 'listening' | 'transcribing' | 'thinking' | 'speaking';
export interface VoiceState {
  phase: Phase; heard: string; answer: string[]; problem: string | null;
  /** Why the last answer had no sound. */
  mute: string | null;
  fellBack: boolean; interrupted: boolean; times: TurnTimes | null;
}
const START: VoiceState = { phase: 'idle', heard: '', answer: [], problem: null, mute: null, fellBack: false, interrupted: false, times: null };
const codeOf = (e: unknown): string => (e instanceof VoiceProblem ? e.code : 'failed');

/**
 * Microphone -> speech to text -> answer (intent, facts, coach) -> text to speech -> sound.
 * One turn at a time. A new press ends the old turn at once: its sound stops, its requests are cancelled, and
 * whatever it still returns is ignored.
 */
export class VoicePipeline {
  private state = START;
  private readonly listeners = new Set<() => void>();
  private readonly deps: PipelineDeps;
  private ctl: AbortController | null = null;
  private take: Take | null = null;
  private speaker: Speaker | null = null;
  private held = false;
  /** The answer of the turn before may still be saving: the next one waits for it. */
  private last: Promise<unknown> = Promise.resolve();
  constructor(deps: PipelineDeps) { this.deps = deps; }
  get = (): VoiceState => this.state;
  subscribe = (l: () => void): (() => void) => { this.listeners.add(l); return () => this.listeners.delete(l); };
  private set(p: Partial<VoiceState>): void { this.state = { ...this.state, ...p }; for (const l of this.listeners) l(); }
  private now(): number { return (this.deps.now ?? (() => performance.now()))(); }

  /** Ends whatever is going on. The text that was already shown stays. */
  interrupt(): void {
    this.held = false;
    const busy = this.state.phase !== 'idle';
    this.ctl?.abort(); this.ctl = null;
    this.take?.cancel(); this.take = null;
    this.speaker?.stop(); this.speaker = null;
    if (busy) this.set({ phase: 'idle', interrupted: true });
  }
  clear(): void { this.interrupt(); this.set(START); }
  private begin(p: Partial<VoiceState>): AbortSignal {
    this.interrupt();
    this.ctl = new AbortController();
    this.set({ ...START, ...p });
    return this.ctl.signal;
  }
  private fail(signal: AbortSignal, e: unknown): void {
    if (signal.aborted) return;
    if (!(e instanceof VoiceProblem)) console.warn('[voice]', e);
    this.speaker?.stop(); this.speaker = null; this.ctl = null; this.held = false;
    this.set({ phase: 'idle', problem: codeOf(e) });
  }

  /** Key or button down. The microphone opens only here. */
  async press(): Promise<void> {
    const o = this.deps.options(), signal = this.begin({ phase: 'opening' });
    if (o.blocked) return this.fail(signal, new VoiceProblem(o.blocked));
    this.held = true;
    try {
      const take = await this.deps.record({ maxMs: o.maxMs, onMax: () => { if (!signal.aborted) void this.release(); } });
      if (signal.aborted) return take.cancel();
      this.take = take;
      this.set({ phase: 'listening', fellBack: take.fellBack });
      // The key was already up when the microphone started: there is nothing to hear.
      if (!this.held) { take.cancel(); this.take = null; this.fail(signal, new VoiceProblem('too_short')); }
    } catch (e) { this.fail(signal, e); }
  }
  /** Key or button up: only now something is sent. */
  async release(): Promise<void> {
    this.held = false;
    const take = this.take, signal = this.ctl?.signal;
    if (!take || !signal || this.state.phase !== 'listening') return;
    this.take = null;
    const start = this.now();
    this.set({ phase: 'transcribing' });
    try {
      const clip = await take.stop();
      if (signal.aborted) return;
      if (clip.ms < MIN_CLIP_MS) throw new VoiceProblem('too_short');
      if (clip.silent) throw new VoiceProblem('nothing_heard');
      const heard = (await this.deps.hear(clip, signal)).trim();
      if (signal.aborted) return;
      if (!heard) throw new VoiceProblem('nothing_heard');
      await this.respond(heard, signal, start, this.now() - start);
    } catch (e) { this.fail(signal, e); }
  }
  /** The same turn without a microphone. */
  async type(question: string): Promise<void> {
    const q = question.trim();
    if (!q) return;
    const o = this.deps.options(), signal = this.begin({});
    if (o.blocked === 'match_running') return this.fail(signal, new VoiceProblem(o.blocked));
    try { await this.respond(q, signal, this.now(), null); } catch (e) { this.fail(signal, e); }
  }

  /** Plays one sentence, to try the voice. It is not a turn. */
  async sample(sentence: string): Promise<void> {
    const signal = this.begin({ phase: 'thinking' }), s = this.speaker = new Speaker(this.deps, () => { if (!signal.aborted) this.set({ phase: 'speaking' }); });
    s.say(pieces(sentence)); s.end();
    let mute: string | null = null;
    try { await s.done; } catch (e) { mute = codeOf(e) === 'limit_output_seconds' ? 'limit_output_seconds' : 'other'; }
    if (!signal.aborted) { this.ctl = null; this.speaker = null; this.set({ phase: 'idle', mute }); }
  }

  private async respond(heard: string, signal: AbortSignal, start: number, stt: number | null): Promise<void> {
    const times = { ...noTimes(), stt };
    this.set({ phase: 'thinking', heard });
    let speaker: Speaker | null = null;
    if (this.deps.options().spoken) speaker = this.speaker = new Speaker(this.deps, () => { times.firstAudio = this.now() - start; if (!signal.aborted) this.set({ phase: 'speaking' }); });
    const before = this.last, work = before.catch(() => undefined).then(() => {
      if (signal.aborted) return;
      return this.deps.answer(heard, {
        signal,
        onContext: (ms) => { times.context = ms; },
        onText: (p, quiet = false) => {
          if (signal.aborted || !p.trim()) return;
          times.firstText ??= this.now() - start;
          this.set({ answer: [...this.state.answer, p.trim()] });
          if (!quiet) speaker?.say(pieces(p));
        },
      });
    });
    this.last = work;
    await work;
    if (signal.aborted) return;
    times.total = this.now() - start;
    speaker?.end();
    // Sound that fails must not take the written answer with it.
    try { await speaker?.done; } catch (e) { if (!signal.aborted) this.set({ mute: codeOf(e) === 'limit_output_seconds' ? 'limit_output_seconds' : 'other' }); }
    if (signal.aborted) return;
    this.speaker = null; this.ctl = null;
    this.set({ phase: 'idle', times: { ...times } });
    this.deps.onTurn?.({ ...times });
  }
}
