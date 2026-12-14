import { useState } from 'react';
import { MessageSquareText, Star, TrendingUp, UserRound, Users } from 'lucide-react';
import { version as APP_VERSION } from '../../../package.json';
import { useSquad, type SquadMember, type SquadStatus } from '../../hooks/useSquad';
import { cx } from '../../lib/cx';
import { isTauri } from '../../lib/tauri';
import { openPlayer, openSearchTarget, parseRiotId } from '../../state/searchNav';
import type { View } from '../../types';
import RailTip from './RailTip';

const RING: Record<SquadStatus, string> = {
  ready: 'ring-brand-primary',
  busy: 'ring-status-warning',
  down: 'ring-status-danger',
  idle: 'ring-white/10 group-hover:ring-brand-primary/60',
};
const DOT: Record<Exclude<SquadStatus, 'idle'>, string> = { ready: 'bg-brand-primary', busy: 'bg-status-warning', down: 'bg-status-danger' };

const HEAD = {
  team: { Icon: Users, label: 'Your team' },
  favourites: { Icon: Star, label: 'Favourite champions' },
  meta: { Icon: TrendingUp, label: 'Best champions this patch' },
} as const;

/** Same public support address as the RiftSense website (riftsense-web/src/config.ts). */
const FEEDBACK_URL = `mailto:dusanboljevic29@gmail.com?subject=${encodeURIComponent(`RiftSense v${APP_VERSION} feedback`)}`;
export async function sendFeedback() {
  if (!isTauri()) {
    window.location.href = FEEDBACK_URL;
    return;
  }
  const { openUrl } = await import('@tauri-apps/plugin-opener');
  await openUrl(FEEDBACK_URL).catch((e) => console.error('[feedback] no mail app opened', e));
}

function Avatar({ member }: { member: SquadMember }) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span className="relative block h-10 w-10">
      <span className={cx('flex h-10 w-10 items-center justify-center overflow-hidden rounded-full bg-obsidian-raised ring-2 ring-offset-2 ring-offset-obsidian-card transition', RING[member.status])}>
        {member.icon && failed !== member.icon ? (
          <img src={member.icon} alt="" draggable={false} onError={() => setFailed(member.icon)} className={cx('h-full w-full scale-110 object-cover', member.status === 'down' && 'grayscale')} />
        ) : (
          <UserRound size={17} className="text-ink-muted" />
        )}
      </span>
      {member.status !== 'idle' && <span className={cx('absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 border-obsidian-card', DOT[member.status])} />}
    </span>
  );
}

/** Right rail (64 px): teammates of the live lobby / match, or your champions when there is none; feedback below. */
export default function SquadRail({ onNavigate }: { onNavigate: (v: View) => void }) {
  const squad = useSquad();
  const { Icon, label } = HEAD[squad.kind];

  const open = (m: SquadMember) => {
    const player = m.riotId ? parseRiotId(m.riotId) : null;
    if (player) return openPlayer(player); // useNavigation follows it to the Player page
    if (m.slug) {
      openSearchTarget({ kind: 'champion', slug: m.slug });
      onNavigate('champions');
    }
  };

  return (
    <aside className="relative z-20 mb-2.5 mr-2.5 flex w-16 shrink-0 flex-col gap-2.5">
      <section aria-label={label} className="flex min-h-0 flex-1 flex-col items-center gap-4 rounded-[22px] border border-line bg-obsidian-card py-4">
        <span className="group relative flex h-8 w-10 items-center justify-center text-ink-muted">
          <Icon size={18} />
          <RailTip side="left">{label}</RailTip>
        </span>
        <ul className="flex flex-col gap-4">
          {squad.members.map((m) => (
            <li key={m.key}>
              <button
                type="button"
                onClick={() => open(m)}
                aria-label={[m.name ?? m.champion ?? 'Teammate', m.note].join(', ')}
                className="group relative block rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-primary"
              >
                <Avatar member={m} />
                <RailTip side="left">
                  {m.name || m.champion ? <span data-no-i18n>{m.name ?? m.champion}</span> : <span>Teammate</span>}
                  <span className="flex gap-1.5 text-[11px] font-medium text-ink-muted">
                    {m.name && m.champion && <span data-no-i18n>{m.champion}</span>}
                    <span>{m.note}</span>
                  </span>
                </RailTip>
              </button>
            </li>
          ))}
        </ul>
      </section>
      <div className="flex shrink-0 justify-center rounded-[22px] border border-line bg-obsidian-card py-2.5">
        <button
          type="button"
          aria-label="Send feedback"
          onClick={() => void sendFeedback()}
          className="group relative flex h-11 w-11 items-center justify-center rounded-[14px] text-ink-muted transition hover:bg-obsidian-raised hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-primary"
        >
          <MessageSquareText size={19} />
          <RailTip side="left">Send feedback</RailTip>
        </button>
      </div>
    </aside>
  );
}
