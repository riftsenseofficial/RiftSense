import { useState } from 'react';
import { cx } from '../lib/cx';

interface DdIconProps {
  src?: string;
  alt: string;
  size?: number;
  rounded?: 'md' | 'full';
  className?: string;
}

/** Square Data Dragon image with a neutral placeholder while loading / on failure. */
export default function DdIcon({ src, alt, size = 36, rounded = 'md', className }: DdIconProps) {
  const [failed, setFailed] = useState(false);
  const shape = rounded === 'full' ? 'rounded-full' : 'rounded-lg';
  return src && !failed ? (
    <img
      src={src}
      alt={alt}
      title={alt}
      width={size}
      height={size}
      loading="lazy"
      draggable={false}
      onError={() => setFailed(true)}
      className={cx('shrink-0 border border-line bg-obsidian object-cover', shape, className)}
      style={{ width: size, height: size }}
    />
  ) : (
    <span
      title={alt}
      aria-label={alt}
      className={cx('shrink-0 border border-line bg-obsidian-raised', shape, className)}
      style={{ width: size, height: size }}
    />
  );
}
