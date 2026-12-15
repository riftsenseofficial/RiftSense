import { isTauri } from '../lib/tauri';

/**
 * Official RiftSense Discord invite. Empty until the real link is known: every Discord button then
 * says the link is coming instead of opening a made-up address. Paste the invite here (https only).
 */
export const DISCORD_URL = '';

export const hasDiscord = () => /^https:\/\//.test(DISCORD_URL);

/** Opens an https link in the user's default browser (Tauri opener; a new tab in a plain browser). */
export async function openExternal(url: string): Promise<boolean> {
  if (!/^https:\/\//.test(url)) return false;
  if (!isTauri()) {
    window.open(url, '_blank', 'noopener');
    return true;
  }
  const { openUrl } = await import('@tauri-apps/plugin-opener');
  return openUrl(url).then(
    () => true,
    (e) => {
      console.error('[link] could not open', e);
      return false;
    },
  );
}

export const openDiscord = () => (hasDiscord() ? openExternal(DISCORD_URL) : Promise.resolve(false));
