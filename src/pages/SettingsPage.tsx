import type { ReactNode } from 'react';
import { Database, Download, Languages, Layers, LifeBuoy, Settings, UserRound } from 'lucide-react';
import { version as APP_VERSION } from '../../package.json';
import { splashUrl } from '../components/brand/SceneArt';
import MyData from '../components/settings/MyData';
import PageShell from '../components/shell/PageShell';
import { openPaywall } from '../coach/paywall';
import { useAccount } from '../coach/useAccount';
import { useLcu } from '../context/LcuContext';
import { setLang, useLang } from '../i18n';
import { cx } from '../lib/cx';
import { formatRank } from '../lib/rank';
import { checkForUpdates, useUpdateState } from '../updater/updater';
import type { View } from '../types';

function Card({ Icon, title, children }: { Icon: typeof Settings; title: string; children: ReactNode }) {
  return (
    <section className="panel flex flex-col gap-3 p-5">
      <h2 className="flex items-center gap-2 text-[14px] font-bold uppercase tracking-wide text-ink-muted">
        <Icon size={15} className="text-brand-accent" />
        {title}
      </h2>
      {children}
    </section>
  );
}

const BTN = 'rounded-lg px-3.5 py-2 text-[13.5px] font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent';
const PRIMARY = cx(BTN, 'bg-brand-primary text-white hover:bg-brand-primary-hover');
const SECONDARY = cx(BTN, 'border border-line bg-obsidian-raised text-ink-body hover:border-line-strong hover:text-ink');

/** v2.3.0 Settings: language, RiftSense account, League client, updates. Overlay settings live in Overlay & Voice. */
export default function SettingsPage({ onNavigate }: { onNavigate: (v: View) => void }) {
  const lang = useLang();
  const account = useAccount();
  const { status, summoner, ranked } = useLcu();
  const update = useUpdateState();
  const checking = update.status === 'checking';

  const restartGuide = () => {
    try {
      localStorage.removeItem('riftsense:onboardingDone');
    } catch {
      /* ignore */
    }
    window.location.reload();
  };

  return (
    <PageShell art={{ game: 'lol', src: splashUrl('Thresh') }} Icon={Settings} title="Settings" subtitle="Language, account, League client and updates.">
      <div className="grid gap-5 min-[1000px]:grid-cols-2">
        <Card Icon={Languages} title="Language">
          <p className="text-[14px] text-ink-body">The whole app and the overlay follow this language.</p>
          <div className="flex gap-2" data-no-i18n>
            {(
              [
                ['en', 'English'],
                ['sr', 'Srpski'],
              ] as const
            ).map(([id, label]) => (
              <button key={id} type="button" aria-pressed={lang === id} onClick={() => setLang(id)} className={lang === id ? PRIMARY : SECONDARY}>
                {label}
              </button>
            ))}
          </div>
        </Card>

        <Card Icon={UserRound} title="RiftSense account">
          <p className="text-[14px] text-ink-body">
            {account.status === 'ready'
              ? `Signed in${account.email ? ` as ${account.email}` : ''} · ${account.badge}`
              : account.status === 'signed_out'
                ? 'Not signed in. Sign in to unlock Match Review and Premium features.'
                : account.status === 'loading'
                  ? 'Checking your account…'
                  : 'Account service can’t be reached right now.'}
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={() => void openPaywall('settings')} className={PRIMARY}>
              {account.status === 'signed_out' ? 'Sign in' : 'Manage account & plan'}
            </button>
          </div>
        </Card>

        <Card Icon={LifeBuoy} title="League client">
          <p className="text-[14px] text-ink-body">
            {status === 'connected' && summoner
              ? `Connected as ${summoner.gameName}#${summoner.tagLine} · ${formatRank(ranked?.soloDuo)}`
              : status === 'searching'
                ? 'Looking for the League client…'
                : 'The League client is not running. Start it and RiftSense connects on its own.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => onNavigate('overlays')} className={SECONDARY}>
              <Layers size={13} className="mr-1.5 inline" />
              Overlay & Voice settings
            </button>
            <button type="button" onClick={restartGuide} className={SECONDARY}>
              Show the welcome guide again
            </button>
          </div>
        </Card>

        <Card Icon={Download} title="Updates">
          <p className="text-[14px] text-ink-body">
            <span data-no-i18n>RiftSense v{APP_VERSION}</span>
            {' · '}
            {update.status === 'latest'
              ? 'You have the latest version.'
              : update.status === 'available'
                ? `Version ${update.version} is available.`
                : 'Updates install automatically when you confirm them.'}
          </p>
          <div className="flex gap-2">
            <button type="button" disabled={checking} onClick={() => void checkForUpdates(true)} className={cx(PRIMARY, checking && 'opacity-60')}>
              {checking ? 'Checking…' : 'Check for updates'}
            </button>
          </div>
        </Card>

        <Card Icon={Database} title="My data">
          <MyData primary={PRIMARY} secondary={SECONDARY} />
        </Card>
      </div>
      {/* The notice Riot asks every product to show (developer.riotgames.com/policies/general). Not translated. */}
      <p className="mt-5 max-w-[95ch] text-[12.5px] leading-snug text-ink-muted" data-no-i18n lang="en">
        RiftSense isn&apos;t endorsed by Riot Games and doesn&apos;t reflect the views or opinions of Riot Games or anyone officially involved in producing or managing Riot Games properties. Riot Games, and all associated properties are trademarks or registered trademarks of Riot Games, Inc.
      </p>
    </PageShell>
  );
}
