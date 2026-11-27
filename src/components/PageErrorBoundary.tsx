import { Component, type ReactNode } from 'react';

interface Props {
  /** Change it (e.g. the current view) to reset the boundary after navigating away. */
  resetKey: string;
  onHome: () => void;
  children: ReactNode;
}
interface State {
  error: Error | null;
  key: string;
}

/** Keeps a crash inside one page from blanking the whole window: shows a message instead. */
export default class PageErrorBoundary extends Component<Props, State> {
  state: State = { error: null, key: this.props.resetKey };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null;
  }

  componentDidCatch(error: Error) {
    console.error('Page crashed:', error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="h-full overflow-y-auto bg-hub-glow px-8 pb-6 pt-5">
        <div className="panel mx-auto mt-6 flex max-w-[640px] flex-col items-start gap-3 p-5">
          <p className="font-display text-[15px] font-bold text-ink">Something went wrong on this page</p>
          <p className="text-[12px] text-ink-muted">{this.state.error.message}</p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => this.setState({ error: null })}
              className="rounded-lg border border-line px-3 py-1.5 text-[12px] font-semibold text-ink-muted transition hover:bg-brand-primary/15 hover:text-ink"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={this.props.onHome}
              className="rounded-lg bg-brand-primary px-3 py-1.5 text-[12px] font-semibold text-white transition hover:bg-brand-primary-hover"
            >
              Back to home
            </button>
          </div>
        </div>
      </div>
    );
  }
}
