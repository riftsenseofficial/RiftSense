import { randomId, type AnalysisJob } from '../core/index.ts';
import { errorText } from './errors.ts';
import { withRetry, type Clock, type RetryOptions, systemClock } from './transport.ts';

interface Entry {
  job: AnalysisJob;
  run: () => Promise<unknown>;
  settled: Promise<AnalysisJob>;
  settle: (j: AnalysisJob) => void;
}

/**
 * Background work, one job at a time, inside the app process (no service to run). `mayRun` lets the
 * app hold everything back, e.g. while a game is being played.
 */
export class JobQueue {
  private readonly queue: Entry[] = [];
  private readonly finished: AnalysisJob[] = [];
  private current: Entry | null = null;
  private readonly clock: Clock;
  private readonly retry: RetryOptions;
  private readonly mayRun: () => boolean;

  constructor(o: { mayRun?: () => boolean; retry?: RetryOptions; clock?: Clock } = {}) {
    this.clock = o.clock ?? systemClock;
    this.retry = { clock: this.clock, ...o.retry };
    this.mayRun = o.mayRun ?? (() => true);
  }

  /** Resolves with the finished job (never rejects: look at `status`). */
  enqueue(type: string, key: string, run: () => Promise<unknown>): Promise<AnalysisJob> {
    const same = [this.current, ...this.queue].find((e) => e?.job.type === type && e.job.key === key);
    if (same) return same.settled;
    let settle!: (j: AnalysisJob) => void;
    const settled = new Promise<AnalysisJob>((r) => (settle = r));
    const job: AnalysisJob = {
      id: randomId('job'), type, key, status: 'queued', attempts: 0, createdAt: this.clock.now(), finishedAt: null, error: null,
    };
    this.queue.push({ job, run, settled, settle });
    this.resume();
    return settled;
  }

  /** Removes a job that has not started. */
  cancel(id: string): boolean {
    const at = this.queue.findIndex((e) => e.job.id === id);
    if (at < 0) return false;
    this.finish(this.queue.splice(at, 1)[0]!, 'cancelled', null);
    return true;
  }

  /** Newest first: running, waiting, then the last 50 finished ones. */
  list(): AnalysisJob[] {
    return [...(this.current ? [this.current.job] : []), ...this.queue.map((e) => e.job), ...this.finished].map((j) => ({ ...j }));
  }

  /** Call when `mayRun` may have become true again. */
  resume(): void {
    if (this.current || !this.queue.length || !this.mayRun()) return;
    const entry = this.queue.shift()!;
    this.current = entry;
    entry.job.status = 'running';
    void withRetry((attempt) => {
      entry.job.attempts = attempt;
      return entry.run();
    }, this.retry)
      .then(
        () => this.finish(entry, 'done', null),
        (e) => this.finish(entry, 'failed', errorText(e)),
      )
      .then(() => {
        this.current = null;
        this.resume();
      });
  }

  private finish(e: Entry, status: AnalysisJob['status'], error: string | null): void {
    Object.assign(e.job, { status, error, finishedAt: this.clock.now() });
    this.finished.unshift(e.job);
    this.finished.length = Math.min(this.finished.length, 50);
    e.settle({ ...e.job });
  }
}
