import { useEffect, useRef, useState } from 'react';
import { Bell } from 'lucide-react';
import { cx } from '../../lib/cx';
import { clearNotifications, markAllRead, useNotifications } from '../../state/notifications';

const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Header bell (v2.6.0): update ready, match review ready, champion select, broken hotkeys. */
export default function NotificationBell() {
  const items = useNotifications();
  const unread = items.filter((i) => !i.read).length;
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', esc);
      // Everything in the list has been seen once it closes.
      markAllRead();
    };
  }, [open]);

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-label="Notifications"
        title="Notifications"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className={cx(
          'relative flex h-9 w-9 items-center justify-center rounded-full text-ink-body transition hover:bg-obsidian-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-primary',
          open ? 'bg-obsidian-raised text-ink' : 'bg-obsidian-card',
        )}
      >
        <Bell size={16} />
        {unread > 0 && (
          <span className="num absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-brand-primary px-1 text-[10px] font-bold text-obsidian ring-2 ring-obsidian">{unread}</span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 top-[calc(100%+8px)] z-50 w-[320px] rounded-xl border border-line-strong bg-obsidian-card p-1.5 shadow-card-hover">
          <div className="flex items-center justify-between px-2.5 pb-1.5 pt-1">
            <span className="text-[12.5px] font-bold text-ink">Notifications</span>
            {items.length > 0 && (
              <button type="button" onClick={clearNotifications} className="text-[11.5px] font-semibold text-ink-muted hover:text-ink">
                Clear all
              </button>
            )}
          </div>
          {items.length === 0 ? (
            <p className="px-2.5 pb-2.5 text-[12px] leading-relaxed text-ink-muted">Nothing new. Updates and finished match reviews show up here.</p>
          ) : (
            <ul className="max-h-[320px] overflow-y-auto">
              {items.map((n) => (
                <li key={n.key}>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      n.onOpen();
                    }}
                    className="flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition hover:bg-obsidian-raised"
                  >
                    <span className={cx('mt-1.5 h-2 w-2 shrink-0 rounded-full', n.read ? 'bg-ink-muted/30' : 'bg-brand-primary')} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[12.5px] font-semibold text-ink">{n.title}</span>
                      <span className="block text-[11.5px] text-ink-muted">{n.text}</span>
                    </span>
                    <span className="num shrink-0 text-[11px] text-ink-muted">{clock(n.at)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
