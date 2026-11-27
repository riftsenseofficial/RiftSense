import { useEffect, useState } from 'react';
import { Copy, Minus, Square, X } from 'lucide-react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { isTauri } from '../lib/tauri';
import { cx } from '../lib/cx';

type WindowAction = 'minimize' | 'toggleMaximize' | 'close';

const BASE =
  'flex h-titlebar w-[46px] items-center justify-center text-ink-muted transition-colors duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-accent';

export default function WindowControls() {
  const [maximized, setMaximized] = useState(false);

  // Keep the maximize / restore icon in sync with the real window state.
  useEffect(() => {
    if (!isTauri()) return;
    const win = getCurrentWindow();
    let unlisten: (() => void) | undefined;

    const sync = () => {
      void win.isMaximized().then(setMaximized);
    };
    sync();
    void win.onResized(sync).then((fn) => {
      unlisten = fn;
    });

    return () => unlisten?.();
  }, []);

  const run = (action: WindowAction) => {
    if (!isTauri()) return;
    void getCurrentWindow()[action]();
  };

  return (
    <div className="flex items-center">
      <button
        type="button"
        aria-label="Minimize"
        onClick={() => run('minimize')}
        className={cx(BASE, 'hover:bg-ink-muted/15 hover:text-ink')}
      >
        <Minus size={14} strokeWidth={2} />
      </button>
      <button
        type="button"
        aria-label={maximized ? 'Restore' : 'Maximize'}
        onClick={() => run('toggleMaximize')}
        className={cx(BASE, 'hover:bg-ink-muted/15 hover:text-ink')}
      >
        {maximized ? <Copy size={13} strokeWidth={2} /> : <Square size={13} strokeWidth={2} />}
      </button>
      <button
        type="button"
        aria-label="Close"
        onClick={() => run('close')}
        className={cx(BASE, 'hover:bg-status-danger hover:text-white')}
      >
        <X size={14} strokeWidth={2} />
      </button>
    </div>
  );
}
