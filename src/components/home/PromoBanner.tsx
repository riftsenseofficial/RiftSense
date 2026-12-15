import { useEffect, useMemo, useState } from 'react';
import { Crown, Megaphone, Sparkles } from 'lucide-react';
import { apiFetch } from '../../coach/config';
import { openPaywall } from '../../coach/paywall';
import { useAccount } from '../../coach/useAccount';
import { hasDiscord, openDiscord, openExternal } from '../../config/community';
import { cx } from '../../lib/cx';
import { DiscordIcon } from '../brand/GameEmblems';

/**
 * One promotion slot for Free (Starter) players, on Home only: never in a match, champion select
 * or the overlay, and never for a paid / VIP / admin account. Rotates our own promotions plus
 * partner banners the RiftSense server may list at GET /api/v1/promos (optional: any error, or no
 * such endpoint, simply leaves our own promotions).
 */
interface Promo {
  id: string;
  title: string;
  text: string;
  /** Label of the action button */
  cta: string;
  kind: 'pro' | 'discord' | 'founder' | 'partner';
  image?: string;
  url?: string;
  /** Partner name, shown as "Sponsored by …" */
  sponsor?: string;
}

const OWN: Promo[] = [
  { id: 'pro', kind: 'pro', title: 'RiftSense Pro', text: 'Live Coach, Voice Coach (HD) and every overlay module, without ads.', cta: 'See the packages' },
  { id: 'founder', kind: 'founder', title: 'FOUNDER 100', text: 'The first 100 players get 30 days of Pro, a gold badge and a Discord role.', cta: 'Claim your spot' },
  { id: 'discord', kind: 'discord', title: 'RiftSense Discord', text: 'Find teammates, share ideas and meet other RiftSense players.', cta: 'Join the Discord' },
];

const ROTATE_MS = 12_000;
const https = (v: unknown): string | undefined => (typeof v === 'string' && /^https:\/\/[^\s]+$/.test(v) ? v : undefined);
const text = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined);

/** Partner banners from the server: only well-formed https entries get through. */
async function loadPartners(): Promise<Promo[]> {
  try {
    const res = await apiFetch('/api/v1/promos', { headers: { Accept: 'application/json' } });
    if (!res.ok) return [];
    const body: unknown = await res.json();
    const list = Array.isArray(body) ? body : Array.isArray((body as { promos?: unknown })?.promos) ? (body as { promos: unknown[] }).promos : [];
    return list.slice(0, 6).flatMap((raw, i): Promo[] => {
      const r = (raw ?? {}) as Record<string, unknown>;
      const title = text(r.title, 60);
      const url = https(r.url);
      if (!title || !url) return [];
      return [{ id: `partner-${text(r.id, 40) ?? i}`, kind: 'partner', title, text: text(r.text, 140) ?? '', cta: text(r.cta, 24) ?? 'Learn more', url, image: https(r.image_url), sponsor: text(r.sponsor, 40) }];
    });
  } catch {
    return [];
  }
}

export default function PromoBanner({ inMatch }: { inMatch: boolean }) {
  const account = useAccount();
  // Only a confirmed Free account or a signed-out player; while the package loads, nothing shows.
  const starter = (account.status === 'ready' && account.tier === 'free' && account.badge === 'Free') || account.status === 'signed_out';
  const [partners, setPartners] = useState<Promo[]>([]);
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (starter) void loadPartners().then(setPartners);
  }, [starter]);

  const promos = useMemo(() => [...OWN.filter((p) => p.kind !== 'discord' || hasDiscord()), ...partners], [partners]);
  useEffect(() => {
    if (paused || promos.length < 2) return;
    const id = window.setInterval(() => setI((n) => (n + 1) % promos.length), ROTATE_MS);
    return () => window.clearInterval(id);
  }, [paused, promos.length]);

  if (!starter || inMatch || promos.length === 0) return null;
  const p = promos[i % promos.length];

  const act = () => {
    if (p.kind === 'pro') return void openPaywall('settings');
    if (p.kind === 'discord') return void openDiscord();
    if (p.kind === 'founder') return document.querySelector('[aria-label="FOUNDER 100"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (p.url) void openExternal(p.url);
  };
  const Icon = p.kind === 'pro' ? Sparkles : p.kind === 'founder' ? Crown : Megaphone;

  return (
    <aside
      aria-label="Promotion"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      className="relative flex h-[92px] items-center gap-4 overflow-hidden rounded-[18px] border border-line bg-obsidian-card px-5"
    >
      {p.image ? (
        <img src={p.image} alt="" draggable={false} className="h-14 w-24 shrink-0 rounded-lg object-cover" />
      ) : (
        <span className={cx('flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl', p.kind === 'discord' ? 'bg-[#5865F2] text-white' : p.kind === 'founder' ? 'bg-gold text-obsidian' : 'bg-brand-primary text-obsidian')}>
          {p.kind === 'discord' ? <DiscordIcon size={24} /> : <Icon size={22} />}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2">
          <span className="truncate text-[14px] font-bold text-ink" data-no-i18n={p.kind === 'partner' ? true : undefined}>
            {p.title}
          </span>
          <span className="shrink-0 rounded-full border border-line px-2 py-px text-[10px] font-semibold text-ink-muted">{p.kind === 'partner' ? 'Sponsored' : 'RiftSense'}</span>
        </p>
        <p className="truncate text-[12px] text-ink-muted" data-no-i18n={p.kind === 'partner' ? true : undefined}>
          {p.sponsor ? `${p.sponsor} · ${p.text}` : p.text}
        </p>
      </div>
      <button type="button" onClick={act} className="shrink-0 rounded-xl border border-brand-primary/50 px-4 py-2 text-[12.5px] font-bold text-brand-primary transition hover:bg-brand-primary/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-primary">
        <span data-no-i18n={p.kind === 'partner' ? true : undefined}>{p.cta}</span>
      </button>
      <button type="button" onClick={() => void openPaywall('settings')} className="absolute bottom-1.5 right-5 text-[10.5px] text-ink-muted underline-offset-2 hover:text-ink hover:underline">
        Remove ads with the Pro package
      </button>
      {promos.length > 1 && (
        <span aria-hidden className="absolute left-5 top-2 flex gap-1">
          {promos.map((q, n) => (
            <span key={q.id} className={cx('h-1 rounded-full transition-all', n === i % promos.length ? 'w-4 bg-brand-primary' : 'w-1.5 bg-white/15')} />
          ))}
        </span>
      )}
    </aside>
  );
}
