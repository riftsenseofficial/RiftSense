import { BarChart3, BookOpen, Crosshair, UserRound, Users, type LucideIcon } from 'lucide-react';
import type { ValSection } from './state';

/** Names, icons and subtitles of the five VALORANT sections (page tabs and the left icon rail). */
export const VAL_SECTION_META: Record<ValSection, { label: string; subtitle: string; Icon: LucideIcon }> = {
  home: { label: 'Home', subtitle: 'Search, the top of the leaderboard and featured map guides', Icon: Crosshair },
  stats: { label: 'Statistics & Leaderboard', subtitle: 'Every agent by rank and map, plus the ranked leaderboard', Icon: BarChart3 },
  agents: { label: 'Agents', subtitle: 'Roles, abilities and statistics of every agent', Icon: Users },
  guides: { label: 'Guides & Lineups', subtitle: 'Tactical positions and lineups by agent, map and side', Icon: BookOpen },
  profile: { label: 'Player Profile', subtitle: 'Rank rating, matches, agents, maps and weapons', Icon: UserRound },
};
