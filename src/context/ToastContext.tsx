import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

export type ToastKind = 'success' | 'error' | 'info';
/** Optional button on a toast (v2.1.1), e.g. "Switch to Borderless automatically". */
export interface ToastAction {
  label: string;
  onClick: () => void;
}
interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
  action?: ToastAction;
}
interface ToastApi {
  toast: (kind: ToastKind, message: string, action?: ToastAction) => void;
}

const ToastContext = createContext<ToastApi | null>(null);
const LIFETIME: Record<ToastKind, number> = { success: 3500, info: 3500, error: 7000 };

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, number>());

  const dismiss = useCallback((id: number) => {
    setItems((list) => list.filter((t) => t.id !== id));
    const t = timers.current.get(id);
    if (t) window.clearTimeout(t);
    timers.current.delete(id);
  }, []);

  const toast = useCallback(
    (kind: ToastKind, message: string, action?: ToastAction) => {
      const id = nextId.current++;
      setItems((list) => [...list.slice(-3), { id, kind, message, action }]); // max 4 on screen
      // A toast with a button stays twice as long, so there is time to press it.
      timers.current.set(id, window.setTimeout(() => dismiss(id), LIFETIME[kind] * (action ? 2 : 1)));
    },
    [dismiss],
  );

  useEffect(() => {
    const map = timers.current;
    return () => map.forEach((t) => window.clearTimeout(t));
  }, []);

  const api = useMemo(() => ({ toast }), [toast]);

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed bottom-[calc(20px+var(--toast-lift,0px))] right-[var(--rail-r,20px)] z-50 flex w-[360px] max-w-[calc(100vw-40px)] flex-col gap-2"
      >
        {items.map((t) => {
          const cls =
            'glass-strong pointer-events-auto rounded-xl px-4 py-3 text-left text-[13px] font-semibold shadow-card-hover ' +
            (t.kind === 'success'
              ? '!border-status-success/50 text-status-success-text'
              : t.kind === 'error'
                ? '!border-status-danger/50 text-status-danger-text'
                : 'text-ink');
          if (!t.action) {
            return (
              <button key={t.id} type="button" onClick={() => dismiss(t.id)} className={cls}>
                {t.message}
              </button>
            );
          }
          const action = t.action;
          return (
            <div key={t.id} className={cls + ' flex flex-col gap-2'}>
              <button type="button" onClick={() => dismiss(t.id)} className="text-left">
                {t.message}
              </button>
              <button
                type="button"
                onClick={() => {
                  dismiss(t.id);
                  action.onClick();
                }}
                className="self-start rounded-lg bg-brand-primary px-3.5 py-1.5 text-[12px] font-semibold text-obsidian transition hover:brightness-110"
              >
                {action.label}
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi['toast'] {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast() must be used inside <ToastProvider>');
  return ctx.toast;
}
