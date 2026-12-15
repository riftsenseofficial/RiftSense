import { UserRound } from 'lucide-react';
import { useAccount, type AccountBadge } from '../../coach/useAccount';
import { openPaywall } from '../../coach/paywall';
import { useLcu } from '../../context/LcuContext';
import { useDDragon } from '../../hooks/useDDragon';
import { cx } from '../../lib/cx';
import { formatRank } from '../../lib/rank';
import { DDRAGON_CDN } from '../../services/ddragon';
import RailTip from './RailTip';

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
  Premium: 'border-[#D4AF37]/60 bg-[#D4AF37]/15 text-[#E8CC6A]',
  VIP: 'border-[#A78BFA]/60 bg-[#A78BFA]/15 text-[#C4B5FD]',
  Admin: 'border-status-success/50 bg-status-success/15 text-status-success-text',
};

/**
 * Bottom of the left rail: League account (from the client: icon, name, rank crest) and the
 * RiftSense package, both in the tooltip. Click opens Account & Premium.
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
  const paid = account.status === 'ready' && account.tier !== 'free';

  return (
    <button
      type="button"
      onClick={() => void openPaywall('settings')}
      aria-label="RiftSense account"
      className="group relative flex h-11 w-11 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-primary"
    >
      <span className={cx('flex h-10 w-10 items-center justify-center overflow-hidden rounded-full bg-obsidian-raised ring-2 transition', paid ? 'ring-gold' : 'ring-line group-hover:ring-brand-primary')}>
        {icon ? <img src={icon} alt="" className="h-full w-full object-cover" draggable={false} /> : <UserRound size={18} className="text-ink-muted" />}
      </span>
      {connected && (
        <img
          src={crestUrl(solo?.tier)}
          alt=""
          className="absolute -bottom-1 -right-1 h-5 w-5 object-contain drop-shadow"
          draggable={false}
          onError={(e) => (e.currentTarget.style.display = 'none')}
        />
      )}
      <RailTip side="right">
        <span data-no-i18n={connected ? true : undefined}>{connected ? summoner.gameName : 'RiftSense account'}</span>
        {connected && <span className="num text-[11px] font-medium text-ink-muted">{formatRank(solo)}</span>}
        <span className={cx('pill mt-1 h-5 w-fit border px-2 text-[10.5px]', badge.cls)}>{badge.label}</span>
        {account.status === 'ready' && account.founder && (
          <span data-no-i18n className="pill mt-1 h-5 w-fit border border-gold/60 bg-gold/15 px-2 text-[10.5px] text-gold-text">FOUNDER #{account.founder}</span>
        )}
      </RailTip>
    </button>
  );
}
