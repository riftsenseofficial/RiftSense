export type Finish = { id: string; time: number; place: number; gold: number; level: number };

function integer(n: unknown, min: number, max: number): n is number {
  return typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max;
}

export function validFinish(row: unknown): row is Finish {
  if (!row || typeof row !== 'object') return false;
  const r = row as Partial<Finish>;
  return typeof r.id === 'string' && !!r.id.trim() && integer(r.time, 1, 8640000000000000)
    && integer(r.place, 1, 8) && integer(r.gold, 0, 9999) && integer(r.level, 1, 20);
}

// Only retain the selected player's end-of-game metrics. Never store the raw lobby.
export function fromMatch(raw: unknown, puuid: string): Finish {
  const m = raw as { metadata?: { match_id?: string }; info?: {
    queue_id?: number; game_datetime?: number; participants?: {
      puuid?: string; placement?: number; gold_left?: number; level?: number;
    }[] } } | null;
  const info = m?.info;
  if (!puuid.trim() || info?.queue_id !== 1100 || !Array.isArray(info.participants))
    throw Error('Use ranked TFT Match-V1 JSON and enter your PUUID.');
  const p = info.participants.find(x => x?.puuid === puuid.trim());
  if (!p) throw Error('Player missing from match. Check your PUUID.');
  const row = { id: m?.metadata?.match_id, time: info.game_datetime,
    place: p.placement, gold: p.gold_left, level: p.level };
  if (!validFinish(row)) throw Error('Missing or invalid final stats.');
  return row;
}

export function history(rows: unknown): Finish[] {
  if (!Array.isArray(rows) || !rows.every(validFinish)) throw Error('Invalid match history.');
  return [...new Map(rows.map(r => [r.id, r])).values()].sort((a,b) => b.time-a.time).slice(0,100);
}

export function review(rows: Finish[]) {
  const recent = history(rows).slice(0,20);
  const n = recent.length;
  if (!n) return null;
  const top = recent.filter(r => r.place <= 4).length;
  // A review prompt, never a diagnosis of the cause of a loss.
  const flagged = recent.filter(r => r.place > 4 && r.gold >= 20);
  const focus = flagged.length
    ? 'Review the last shop before elimination. Could buying XP or rolling have improved your board? Check whether you had time to spend.'
    : recent.some(r => r.place > 4)
      ? 'Compare the last fight of a bottom-four finish with a top-four finish if available. Which unit did your carry target first?'
      : 'Review your final fight. What positioning change would protect your carry against the last opponent?';
  return { recent, top, flagged, focus, average: recent.reduce((s,r) => s+r.place,0)/n,
    wins: recent.filter(r => r.place === 1).length };
}
