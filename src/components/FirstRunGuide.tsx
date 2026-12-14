import { AlertTriangle, CheckCircle2, MonitorCheck, Plug, SlidersHorizontal } from 'lucide-react';
import { useCallback, useState, type ReactNode } from 'react';
import { useLcu } from '../context/LcuContext';
import { cx } from '../lib/cx';
import { Modal } from './patch/PatchUi';

/**
 * First-time onboarding: a short 3-step guide shown once, on the very first launch.
 * (1) connect the League client, (2) Live sync (auto runes) + overlay timers, (3) Borderless.
 * Text is English; the DOM translator (i18n/dict.ts) shows it in Serbian when that is chosen.
 */

const KEY = 'riftsense:onboardingDone';

function seen(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return true;
  }
}

function markSeen() {
  try {
    localStorage.setItem(KEY, '1');
  } catch {
    /* ignore */
  }
}

interface Step {
  icon: ReactNode;
  title: string;
  body: ReactNode;
}

const BTN = 'flex h-9 items-center gap-2 rounded-lg px-4 text-[13px] font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-accent';

function ClientState() {
  const { status } = useLcu();
  const on = status === 'connected';
  return (
    <p className={cx('flex items-center gap-2 rounded-lg border border-line bg-obsidian-raised px-3 py-2.5 text-[12px]', on ? 'text-status-success-text' : 'text-ink-muted')}>
      {on ? <CheckCircle2 size={14} /> : <span className="h-2 w-2 rounded-full bg-ink-muted" />}
      {on ? 'League client connected.' : 'Waiting for the League client…'}
    </p>
  );
}

const STEPS: Step[] = [
  {
    icon: <Plug size={18} />,
    title: 'Connect the League client',
    body: (
      <>
        <p>Start the League of Legends client and log in. RiftSense finds it on its own: no password or key is needed, and nothing is changed in your account.</p>
        <ClientState />
      </>
    ),
  },
  {
    icon: <SlidersHorizontal size={18} />,
    title: 'Auto runes and overlay timers',
    body: (
      <>
        <p>In Live Draft, turn on Live sync: when you lock in your champion, runes, summoner spells and the item set are imported to the client. Picks and bans always stay your own click.</p>
        <p>In In-Game Overlays, choose the modules you want (Jungle Timers, Inhibitor Timers, pop-ups) and place them on the screen.</p>
      </>
    ),
  },
  {
    icon: <MonitorCheck size={18} />,
    title: 'Use Borderless window mode',
    body: (
      <>
        <p className="flex items-start gap-2 rounded-lg border border-status-warning/40 bg-status-warning/10 px-3 py-2.5 text-[12px] text-status-warning-text">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          In exclusive Fullscreen, Windows hides every overlay.
        </p>
        <p>Set League to Borderless (Settings → Video → Window Mode). RiftSense can switch it for you in In-Game Overlays.</p>
      </>
    ),
  },
];

export default function FirstRunGuide() {
  const [open, setOpen] = useState(() => !seen());
  const [i, setI] = useState(0);
  const close = useCallback(() => {
    markSeen();
    setOpen(false);
  }, []);
  if (!open) return null;

  const step = STEPS[i];
  const last = i === STEPS.length - 1;

  return (
    <Modal
      width={520}
      onClose={close}
      labelledBy="first-run-title"
      title={
        <div className="flex items-center gap-3">
          <h2 id="first-run-title" className="font-display text-lg font-semibold">Welcome to RiftSense</h2>
          <span className="num text-[12px] text-ink-muted">{i + 1} / {STEPS.length}</span>
        </div>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex gap-1.5" aria-hidden>
          {STEPS.map((_, k) => (
            <span key={k} className={cx('h-1 flex-1 rounded-full', k <= i ? 'bg-brand-primary' : 'bg-obsidian-raised')} />
          ))}
        </div>
        <div className="flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg border border-line text-brand-soft">{step.icon}</span>
          <h3 className="text-[15px] font-semibold">{step.title}</h3>
        </div>
        <div className="flex flex-col gap-3 text-[13px] leading-relaxed text-ink-body">{step.body}</div>
        <div className="flex items-center gap-2 pt-1">
          <button type="button" onClick={close} className={cx(BTN, 'px-2 text-ink-muted hover:text-ink')}>
            Skip
          </button>
          <div className="ml-auto flex gap-2">
            {i > 0 && (
              <button type="button" onClick={() => setI(i - 1)} className={cx(BTN, 'border border-line text-ink-muted hover:bg-brand-primary/15 hover:text-ink')}>
                Back
              </button>
            )}
            <button
              type="button"
              onClick={() => (last ? close() : setI(i + 1))}
              className={cx(BTN, 'bg-brand-primary text-obsidian hover:brightness-110')}
            >
              {last ? 'Get started' : 'Next'}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
