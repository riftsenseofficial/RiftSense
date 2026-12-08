import { useAccount, type AccountBadge } from '../../coach/useAccount';
import { openPaywall } from '../../coach/paywall';
import { useLcu } from '../../context/LcuContext';
import { useDDragon } from '../../hooks/useDDragon';
import { cx } from '../../lib/cx';
import { formatRank } from '../../lib/rank';
import { DDRAGON_CDN } from '../../services/ddragon';

const CDRAGON = 'https://raw.communitydragon.org/latest/plugins';
/** Ranked crest from CommunityDragon (same source as Live Game); unranked crest when there is no rank. */
export const crestUrl = (tier: string | null | undefined) =>
  tier
    ? `${CDRAGON}/rcp-fe-lol-shared-components/global/default/${tier.toLowerCase()}.png`
    : `${CDRAGON}/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/unranked.png`;

const BADGE_STYLE: Record<AccountBadge, string> = {
  Free: 'border-line bg-white/5 text-ink-muted',
  Basic: 'border-brand-active/50 bg-brand-primary/20 text-brand-soft',
  Standard: 'border-brand-accent/50 bg-brand-accent/15 text-brand-soft',
  Premium: 'border-[#F59E0B]/60 bg-[#F59E0B]/15 text-[#FBBF24]',
  VIP: 'border-[#A78BFA]/60 bg-[#A78BFA]/15 text-[#C4B5FD]',
  Admin: 'border-status-success/50 bg-status-success/15 text-status-success-text',
};

/**
 * Header identity: League account (from the client: icon, Riot ID, rank crest) + RiftSense
 * package badge (from the RiftSense account). Click opens Account & Premium.
 */
export default function MiniProfile() {
  const { status, summoner, ranked } = useLcu();
  const dd = useDDragon();
  const account = useAccount();
  const connected = status === 'connected' && summoner;
  const solo = ranked?.soloDuo ?? null;
  const icon = connected && dd.version ? `${DDRAGON_CDN}/cdn/${dd.version}/img/profileicon/${summoner.profileIconId}.png` : undefined;

  const badge: { label: string; cls: string } =
    account.status === 'ready'
      ? { label: account.badge, cls: BADGE_STYLE[account.badge] }
      : account.status === 'signed_out'
        ? { label: 'Sign in', cls: 'border-brand-active/50 bg-brand-primary/20 text-brand-soft' }
        : { label: 'Free', cls: BADGE_STYLE.Free };

  return (
    <button
      type="button"
      onClick={() => void openPaywall('settings')}
      title={connected ? `${summoner.gameName}#${summoner.tagLine} • ${formatRank(solo)}` : 'RiftSense account'}
      className="flex h-10 max-w-[300px] items-center gap-2.5 rounded-xl border border-line bg-obsidian-card py-1 pl-1 pr-2.5 text-left transition hover:border-line-strong focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent"
    >
      <span className="relative h-8 w-8 shrink-0">
        {icon ? (
          <img src={icon} alt="" className="h-8 w-8 rounded-lg object-cover" draggable={false} />
        ) : (
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-obsidian-raised text-[11px] font-bold text-ink-muted">RS</span>
        )}
        {connected && (
          <img
            src={crestUrl(solo?.tier)}
            alt={solo ? solo.tier : 'Unranked'}
            className="absolute -bottom-1.5 -right-1.5 h-5 w-5 object-contain drop-shadow"
            draggable={false}
            onError={(e) => (e.currentTarget.style.display = 'none')}
          />
        )}
      </span>
      <span className="hidden min-w-0 flex-col leading-tight min-[1000px]:flex">
        <span className="truncate text-[12.5px] font-semibold text-ink" data-no-i18n={connected ? true : undefined}>
          {connected ? summoner.gameName : 'Not connected'}
        </span>
        <span className="num truncate text-[11px] text-ink-muted">{connected ? formatRank(solo) : 'Start the League client'}</span>
      </span>
      <span className={cx('pill h-5 shrink-0 border px-2 text-[10.5px]', badge.cls)}>{badge.label}</span>
    </button>
  );
}
