import { useLang } from '../../i18n';
import type { Build } from '../../types/build';
import { cx } from '../../lib/cx';

/**
 * v2.1.0 "Why this build": the enemy comp (AD / AP, tanks, healing, CC) and the reasons for the
 * boots and the top situational items of this build. Same look as "Why these runes".
 */
export default function BuildWhy({ build, className, extra }: { build: Build; className?: string; extra?: { en: string; sr: string }[] }) {
  const lang = useLang();
  const why = [...(build.why ?? []), ...(extra ?? [])];
  if (!why.length) return null;
  return (
    <div className={cx('flex flex-col gap-1.5', className)} aria-label="Why this build">
      <p className="text-[13px] font-semibold text-ink-body">Why this build</p>
      <ul className="flex flex-col gap-1.5">
        {why.map((w, i) => (
          <li key={i} className="rounded-lg bg-[#181B22] px-2.5 py-2 text-[12.5px] leading-snug text-ink-body" data-no-i18n>
            {lang === 'sr' ? w.sr : w.en}
          </li>
        ))}
      </ul>
    </div>
  );
}
