import { isTauri } from '../lib/tauri';

/** Official RiftSense Discord invite (an empty value turns the Discord buttons into "coming soon"). */
export const DISCORD_URL = 'https://discord.gg/fED4kQzA6';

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
