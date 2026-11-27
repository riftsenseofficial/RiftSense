import { useLcu } from '../context/LcuContext';
import { formatRank } from '../lib/rank';
import RiotStatus from './RiotStatus';

/**
 * Title-bar identity chip. Connected + summoner known: "Dukz#EUW · Lv 247 · Emerald II • 64 LP".
 * Otherwise falls back to the plain Riot Client status pill.
 */
export default function SummonerChip() {
  const { status, summoner, ranked } = useLcu();

  if (status !== 'connected' || !summoner) return <RiotStatus status={status} />;

  const riotId = summoner.tagLine ? `${summoner.gameName}#${summoner.tagLine}` : summoner.gameName;

  return (
    <span
      role="status"
      title={`${riotId} • Level ${summoner.summonerLevel}`}
      className="pill h-7 max-w-[360px] gap-2 border border-status-success/40 bg-status-success/15 text-ink shadow-glow-success"
    >
      <span className="h-[7px] w-[7px] shrink-0 rounded-full bg-status-success-text animate-pulse-soft" />
      <span className="truncate font-semibold">{riotId}</span>
      <span className="num shrink-0 text-ink-muted">Lv {summoner.summonerLevel}</span>
      {/* Rank drops out below 1360px so the centered search bar never collides with this chip. */}
      <span className="num hidden shrink-0 text-brand-soft min-[1360px]:inline">
        {formatRank(ranked?.soloDuo)}
      </span>
    </span>
  );
}
