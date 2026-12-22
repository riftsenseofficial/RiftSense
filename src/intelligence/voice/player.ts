export interface SpeakerDeps {
  /** Makes the sound of one piece. */
  make: (piece: string, signal: AbortSignal) => Promise<ArrayBuffer>;
  /** Plays it to the end. `onStart` is called when sound really comes out. */
  play: (sound: ArrayBuffer, signal: AbortSignal, onStart: () => void) => Promise<void>;
}
/**
 * Speaks pieces in order and prepares the next ones while one is playing. `stop()` is immediate: the sound
 * ends, waiting requests are cancelled and nothing of the old answer can start later.
 */
export class Speaker {
  private readonly ctl = new AbortController();
  private readonly deps: SpeakerDeps;
  private readonly waiting: string[] = [];
  private readonly ready: Promise<ArrayBuffer>[] = [];
  private wake: (() => void) | null = null;
  private closed = false;
  private started = false;
  private readonly onFirst: () => void;
  /** Resolves when everything was said or it was stopped; rejects when the sound could not be made. */
  readonly done: Promise<void>;
  constructor(deps: SpeakerDeps, onFirst: () => void = () => undefined) {
    this.deps = deps; this.onFirst = onFirst;
    this.done = this.run();
    this.done.catch(() => undefined);
  }
  private get off(): boolean { return this.ctl.signal.aborted; }
  private fill(): void {
    // Two pieces ahead: enough to play without a gap, and little is wasted on an interruption.
    while (!this.off && this.waiting.length && this.ready.length < 2) {
      const p = this.deps.make(this.waiting.shift()!, this.ctl.signal);
      p.catch(() => undefined);
      this.ready.push(p);
    }
  }
  say(list: string[]): void { if (this.closed || this.off) return; this.waiting.push(...list); this.fill(); this.wake?.(); }
  /** Nothing more will be added. */
  end(): void { this.closed = true; this.wake?.(); }
  stop(): void { this.ctl.abort(); this.wake?.(); }
  private async run(): Promise<void> {
    try {
      while (!this.off) {
        const next = this.ready[0];
        if (!next) {
          if (this.closed) return;
          await new Promise<void>((r) => { this.wake = r; });
          this.wake = null;
          continue;
        }
        const sound = await next;
        this.ready.shift();
        if (this.off) return;
        this.fill();
        await this.deps.play(sound, this.ctl.signal, () => { if (!this.started && !this.off) { this.started = true; this.onFirst(); } });
      }
    } catch (e) {
      if (!this.off) { this.ctl.abort(); throw e; }
    }
  }
}
