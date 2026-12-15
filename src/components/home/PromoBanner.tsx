import { useEffect, useMemo, useState } from 'react';
import { Crown, Megaphone, Sparkles } from 'lucide-react';
import { apiFetch } from '../../coach/config';
import { openPaywall } from '../../coach/paywall';
import { useAccount } from '../../coach/useAccount';
import { DISCORD_URL, openDiscord, openExternal } from '../../config/community';
import { useLcu } from '../../context/LcuContext';
import { cx } from '../../lib/cx';
import { DiscordIcon } from '../brand/GameEmblems';

/**
 * v2.7.1 ad slot. Shown ONLY to a confirmed Free (Starter) account or a signed-out player: any paid
 * package, a VIP / tester flag, an admin or an active FOUNDER month sees no ads at all, and while the
 * package is loading or can't be read nothing shows either. Never during champion select or a match,
 * and the overlay windows never render it. Banners come from GET /api/v1/ads (rotating every 15 s);
 * without the server the built-in RiftSense banners rotate instead.
 */
interface Ad {
  id: string;
  kind: 'pro' | 'discord' | 'founder' | 'sponsor';
  title: string;
  text: string;
  cta: string;
  url?: string;
  image?: string;
  sponsor?: string;
}

const BUILT_IN: Ad[] = [
  { id: 'pro', kind: 'pro', title: 'RiftSense Pro', text: 'Live Coach, Voice Coach (HD) and every overlay module, without ads.', cta: 'See the packages' },
  { id: 'discord', kind: 'discord', title: 'RiftSense Discord', text: 'Find teammates, share ideas and meet other RiftSense players.', cta: 'Join the Discord', url: DISCORD_URL },
  { id: 'founder', kind: 'founder', title: 'FOUNDER 100', text: 'The first 100 players get 30 days of Pro, a gold badge and a Discord role.', cta: 'Claim your spot' },
];
const ROTATE_MS = 15_000;
const NO_ADS_FLOWS = new Set(['ChampSelect', 'GameStart', 'InProgress', 'Reconnect', 'WaitingForStats']);
const KINDS = new Set<Ad['kind']>(['pro', 'discord', 'founder', 'sponsor']);

const https = (v: unknown): string | undefined => (typeof v === 'string' && /^https:\/\/[^\s<>"']+$/.test(v) ? v : undefined);
const str = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);

/** The server's list; only well-formed entries pass, and a sponsor always needs an https link. */
async function loadAds(): Promise<Ad[] | null> {
  try {
    const res = await apiFetch('/api/v1/ads', { headers: { Accept: 'application/json' } });
    if (!res.ok) return null;
    const body = (await res.json()) as { ads?: unknown };
    if (!Array.isArray(body.ads)) return null;
    const ads = body.ads.slice(0, 12).flatMap((raw): Ad[] => {
      const r = (raw ?? {}) as Record<string, unknown>;
      const kind = r.kind as Ad['kind'];
      const id = str(r.id, 40);
      const title = str(r.title, 60);
      const url = https(r.url);
      if (!id || !title || !KINDS.has(kind) || ((kind === 'sponsor' || kind === 'discord') && !url)) return [];
      return [{ id, kind, title, text: str(r.text, 140) ?? '', cta: str(r.cta, 24) ?? 'Learn more', url, image: https(r.image_url), sponsor: str(r.sponsor, 40) }];
    });
    return ads.length ? ads : null;
  } catch {
    return null;
  }
}

/** True only for an account we know has no paid package (or a signed-out player). */
export function useShowAds(): boolean {
  const account = useAccount();
  const { gameflow } = useLcu();
  const free = account.status === 'signed_out' || (account.status === 'ready' && account.tier === 'free' && account.badge === 'Free');
  return free && !NO_ADS_FLOWS.has(gameflow);
}

export default function PromoBanner() {
  const show = useShowAds();
  const [ads, setAds] = useState<Ad[]>(BUILT_IN);
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (!show) return;
    let alive = true;
    void loadAds().then((list) => alive && list && setAds(list));
    return () => {
      alive = false;
    };
  }, [show]);

  const list = useMemo(() => ads.filter((a) => a.kind !== 'discord' || a.url), [ads]);
  useEffect(() => {
    if (!show || paused || list.length < 2) return;
    const id = window.setInterval(() => setI((n) => (n + 1) % list.length), ROTATE_MS);
    return () => window.clearInterval(id);
  }, [show, paused, list.length]);

  if (!show || list.length === 0) return null;
  const ad = list[i % list.length];
  const own = ad.kind !== 'sponsor';

  const act = () => {
    if (ad.kind === 'pro') return void openPaywall('settings');
    if (ad.kind === 'discord') return void (ad.url ? openExternal(ad.url) : openDiscord());
    if (ad.kind === 'founder') {
      const card = document.querySelector('[aria-label="FOUNDER 100"]');
      return card ? card.scrollIntoView({ behavior: 'smooth', block: 'center' }) : void openPaywall('settings');
    }
    if (ad.url) void openExternal(ad.url);
  };
  const Icon = ad.kind === 'pro' ? Sparkles : ad.kind === 'founder' ? Crown : Megaphone;

  return (
    <aside
      aria-label="Promotion"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className="relative flex items-center gap-4 overflow-hidden rounded-[18px] border border-line bg-obsidian-card px-5 pb-7 pt-4"
    >
      {ad.image ? (
        <img src={ad.image} alt="" draggable={false} className="h-14 w-24 shrink-0 rounded-lg object-cover" />
      ) : (
        <span className={cx('flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl', ad.kind === 'discord' ? 'bg-[#5865F2] text-white' : ad.kind === 'founder' ? 'bg-gold text-obsidian' : 'bg-brand-primary text-obsidian')}>
          {ad.kind === 'discord' ? <DiscordIcon size={24} /> : <Icon size={22} />}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2">
          <span className="truncate text-[14px] font-bold text-ink" data-no-i18n={own ? undefined : true}>
            {ad.title}
          </span>
          <span className="shrink-0 rounded-full border border-line px-2 py-px text-[10px] font-semibold text-ink-muted">{own ? 'RiftSense' : 'Sponsored'}</span>
        </p>
        <p className="truncate text-[12px] text-ink-muted" data-no-i18n={own ? undefined : true}>
          {ad.sponsor ? `${ad.sponsor} · ${ad.text}` : ad.text}
        </p>
      </div>
      <button type="button" onClick={act} className="shrink-0 rounded-xl border border-brand-primary/50 px-4 py-2 text-[12.5px] font-bold text-brand-primary transition hover:bg-brand-primary/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-primary">
        <span data-no-i18n={own ? undefined : true}>{ad.cta}</span>
      </button>
      <button type="button" onClick={() => void openPaywall('settings')} className="absolute bottom-2 right-5 text-[11px] text-ink-muted underline-offset-2 hover:text-ink hover:underline">
        No ads in any paid plan — Upgrade your account
      </button>
      {list.length > 1 && (
        <span aria-hidden className="absolute bottom-3 left-5 flex gap-1">
          {list.map((q, n) => (
            <span key={q.id} className={cx('h-1 rounded-full transition-all', n === i % list.length ? 'w-4 bg-brand-primary' : 'w-1.5 bg-white/15')} />
          ))}
        </span>
      )}
    </aside>
  );
}
