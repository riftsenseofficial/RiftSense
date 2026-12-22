import { useEffect, useState } from 'react';
import { getCoachBrief, type CoachBrief } from './api';

/**
 * Coach brief for the champion you're about to play against your lane opponent (champ select and
 * loading screen only, never pushed during the game). Facts come from RiftSense's Challenger/GM
 * sample, lessons from the Coach's textbook. Null while loading, without a paid plan, offline or
 * not logged in: the screen then simply shows what it showed before.
 */
const cache = new Map<string, CoachBrief | null>();

export function useCoachBrief(champion: string | null | undefined, role: string | null | undefined, opponent?: string | null): CoachBrief | null {
  const key = champion && role ? `${champion}|${role}|${opponent ?? ''}` : '';
  const [brief, setBrief] = useState<CoachBrief | null>(() => (key ? cache.get(key) ?? null : null));
  useEffect(() => {
    if (!key || !champion || !role) {
      setBrief(null);
      return;
    }
    if (cache.has(key)) {
      setBrief(cache.get(key) ?? null);
      return;
    }
    let alive = true;
    setBrief(null);
    // Small delay: hovers in champ select change quickly, only the champion you stay on is fetched.
    const t = setTimeout(() => {
      getCoachBrief(champion, role, opponent)
        .then((b) => {
          cache.set(key, b);
          if (alive) setBrief(b);
        })
        .catch(() => {
          if (alive) setBrief(null);
        });
    }, 600);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return brief;
}

/** Lines for the existing "Why this build" list: matchup facts, items bought vs this opponent, and the lane lesson. */
export function briefWhyLines(brief: CoachBrief | null): { en: string; sr: string }[] {
  if (!brief) return [];
  const facts = brief.facts.filter((f) => (f.id === 'matchup' && f.value != null) || f.id.startsWith('vs_item:')).map((f) => f.text);
  const lesson = brief.lessons[0];
  const lines = [...facts.slice(0, 2), ...(lesson ? [`${lesson.title}: ${lesson.text}`] : [])];
  // The Coach writes in Serbian / Montenegrin for now; the same text is shown in both languages.
  return lines.map((t) => ({ en: t, sr: t }));
}
