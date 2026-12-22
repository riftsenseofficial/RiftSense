import { useEffect, useState, type ReactNode } from 'react';
import { DDRAGON_CDN } from '../../services/ddragon';
import type { GameId } from '../../types';
import { cx } from '../../lib/cx';

/**
 * Game art of the client (v3.0). Every screen shows a picture: the bundled key art of the game is
 * drawn first, so it works offline, and a Riot splash (Data Dragon / valorant-api) fades in over it
 * once it has loaded. A picture that can't be reached never leaves an empty frame.
 */
export const GAME_ART: Record<GameId, { src: string; focus: string; wide: string }> = {
  lol: { src: '/games/lol-card.jpg', focus: '58% 30%', wide: '50% 40%' },
  valorant: { src: '/games/val-card.jpg', focus: '60% 12%', wide: '50% 13%' },
  tft: { src: '/games/tft-card.jpg', focus: '50% 22%', wide: '50% 32%' },
  cs2: { src: '/games/cs2-card.jpg', focus: '40% 22%', wide: '50% 30%' },
};

/** Official 1215x717 champion splash by Data Dragon slug ("LeeSin"). */
export const splashUrl = (slug: string) => `${DDRAGON_CDN}/cdn/img/champion/splash/${slug}_0.jpg`;

/** Data Dragon slug of a comp's carry ("Kai'Sa" -> "Kaisa"). */
export const carrySlug = (units: { name: string; carry: boolean }[]) => {
  const name = (units.find((x) => x.carry) ?? units[0]).name;
  return name.includes("'") ? name.replace(/'(.)/g, (_, c: string) => c.toLowerCase()) : name.replace(/[^A-Za-z]/g, '');
};

interface SceneArtProps {
  game: GameId;
  /** Better picture for this screen; the game's bundled key art stays under it until it loads. */
  src?: string | null;
  focus?: string;
  /** Low, wide frame (banners): the key art is cropped around the face. */
  wide?: boolean;
  /** `src` is a cut-out with a transparent background: the key art under it is hidden once it loads. */
  cutout?: boolean;
  className?: string;
}

/** Decorative picture that fills its (positioned) parent. */
export function SceneArt({ game, src, focus = '50% 22%', wide, cutout, className }: SceneArtProps) {
  const [loaded, setLoaded] = useState<string | null>(null);
  useEffect(() => {
    if (!src) return;
    let alive = true;
    const img = new Image();
    img.onload = () => alive && setLoaded(src);
    img.src = src;
    return () => {
      alive = false;
    };
  }, [src]);
  const base = GAME_ART[game];
  const over = src && loaded === src;
  return (
    <span aria-hidden className={cx('pointer-events-none absolute inset-0 block overflow-hidden', className)}>
      <img src={base.src} alt="" draggable={false} className={cx('absolute inset-0 h-full w-full object-cover', cutout && over && 'opacity-0')} style={{ objectPosition: wide ? base.wide : base.focus }} />
      <img
        src={over ? src : undefined}
        alt=""
        draggable={false}
        className={cx('absolute inset-0 h-full w-full object-cover transition-opacity duration-300', over ? 'opacity-100' : 'opacity-0')}
        style={{ objectPosition: focus }}
      />
    </span>
  );
}

interface PageBannerProps {
  game: GameId;
  src?: string | null;
  focus?: string;
  /** Icon tile left of the title. */
  icon: ReactNode;
  title: ReactNode;
  subtitle?: string;
  aside?: ReactNode;
}

/** Title block of a page: the picture on the right fades into the panel, the text stays on a solid ground. */
export function PageBanner({ game, src, focus, icon, title, subtitle, aside }: PageBannerProps) {
  return (
    <header className="relative isolate flex min-h-[116px] flex-wrap items-center gap-4 overflow-hidden rounded-2xl border border-line bg-obsidian-card px-6 py-5">
      <div className="absolute inset-y-0 right-0 -z-10 w-[46%] [mask-image:linear-gradient(90deg,transparent,#000_40%)]">
        <SceneArt wide game={game} src={src} focus={focus} />
      </div>
      <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-brand-primary text-white shadow-[0_10px_28px_-8px_rgba(123,92,250,0.8)]">{icon}</span>
      <div className="min-w-0 max-w-[620px]">
        <h1 className="m-0 font-display text-[26px] font-extrabold leading-tight text-ink text-glow">{title}</h1>
        {subtitle && <p className="m-0 mt-1 text-[14px] font-medium leading-snug text-ink-body text-glow">{subtitle}</p>}
      </div>
      {aside && <div className="ml-auto flex flex-wrap items-center gap-2">{aside}</div>}
    </header>
  );
}
