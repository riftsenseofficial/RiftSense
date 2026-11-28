/** Match history mode filters (Riot queue ids). URF runs on two queues (URF and ARURF). */
export interface ModeFilter {
  id: string;
  label: string;
  queues: number[];
}

export const MODE_FILTERS: ModeFilter[] = [
  { id: 'all', label: 'All', queues: [] },
  { id: 'solo', label: 'Ranked Solo/Duo', queues: [420] },
  { id: 'flex', label: 'Ranked Flex', queues: [440] },
  { id: 'normal', label: 'Normal', queues: [400, 430, 480, 490] },
  { id: 'aram', label: 'ARAM', queues: [450] },
  { id: 'mayhem', label: 'ARAM Mayhem', queues: [2400] },
  { id: 'urf', label: 'URF / ARURF', queues: [900, 1900] },
  { id: 'arena', label: 'Arena', queues: [1700] },
];

export const matchesMode = (f: ModeFilter, queueId: number) => f.queues.length === 0 || f.queues.includes(queueId);

/** First day of the current League season (8 Jan 2026, UTC), in ms. History starts here. */
export const SEASON_START_MS = 1767830400 * 1000;
