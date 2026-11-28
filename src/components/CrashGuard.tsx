import { Component, type ReactNode } from 'react';
import { logError } from '../lib/crashLog';

interface Props {
  /** Shown in crash.log, e.g. "overlay". */
  name: string;
  /** What to draw while broken. Default: nothing (the overlay must stay transparent). */
  fallback?: ReactNode;
  /** Re-mount the children after this long (ms). Default 3 s. */
  retryMs?: number;
  children: ReactNode;
}
interface State {
  error: Error | null;
  /** Bumped on every retry so the children mount fresh (new state, new effects). */
  generation: number;
}

const MAX_RETRIES_PER_MINUTE = 5;

/**
 * Invisible error boundary that heals itself: logs the error to crash.log, shows `fallback`
 * (nothing by default) and re-mounts its children a few seconds later. Stops retrying when the
 * same subtree keeps crashing (5x in a minute) so it can't turn into a crash loop.
 */
export default class CrashGuard extends Component<Props, State> {
  state: State = { error: null, generation: 0 };
  private timer: number | undefined;
  private retries: number[] = [];

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    logError(`react:${this.props.name}`, error, info.componentStack?.trim().split('\n')[0]);
    const now = Date.now();
    this.retries = this.retries.filter((t) => now - t < 60_000);
    if (this.retries.length >= MAX_RETRIES_PER_MINUTE) return;
    this.retries.push(now);
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(
      () => this.setState((s) => ({ error: null, generation: s.generation + 1 })),
      this.props.retryMs ?? 3000,
    );
  }

  componentWillUnmount() {
    window.clearTimeout(this.timer);
  }

  render() {
    if (this.state.error) return this.props.fallback ?? null;
    return <Fragmentish key={this.state.generation}>{this.props.children}</Fragmentish>;
  }
}

/** Keyed wrapper without adding DOM, so the layout stays exactly the same. */
function Fragmentish({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
