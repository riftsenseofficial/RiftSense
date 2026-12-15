import { useEffect } from 'react';
import { useLcu } from '../context/LcuContext';
import { useDDragon } from '../hooks/useDDragon';
import { DDRAGON_CDN } from '../services/ddragon';

/**
 * The Riot profile picture of the linked account. While the League client runs it comes straight
 * from the client; the last one seen is kept on this PC, so the avatar stays when the client is closed.
 */
const KEY = 'riftsense:riotAvatar';

interface Saved {
  iconId: number;
  riotId: string;
}

function readSaved(): Saved | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Saved> | null;
    return v && Number.isInteger(v.iconId) && typeof v.riotId === 'string' ? (v as Saved) : null;
  } catch {
    return null;
  }
}

export function useRiotAvatar(): { url: string | null; riotId: string | null; live: boolean } {
  const { status, summoner } = useLcu();
  const dd = useDDragon();
  const live = status === 'connected' && Boolean(summoner);
  const liveId = live && summoner ? summoner.profileIconId : null;
  const liveRiotId = live && summoner ? `${summoner.gameName}#${summoner.tagLine}` : null;

  useEffect(() => {
    if (liveId == null || !liveRiotId) return;
    try {
      localStorage.setItem(KEY, JSON.stringify({ iconId: liveId, riotId: liveRiotId } satisfies Saved));
    } catch {
      /* storage full or blocked: the live icon still shows */
    }
  }, [liveId, liveRiotId]);

  const saved = live ? null : readSaved();
  const iconId = liveId ?? saved?.iconId ?? null;
  return {
    url: iconId != null && dd.version ? `${DDRAGON_CDN}/cdn/${dd.version}/img/profileicon/${iconId}.png` : null,
    riotId: liveRiotId ?? saved?.riotId ?? null,
    live,
  };
}
