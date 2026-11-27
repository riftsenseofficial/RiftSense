import DdIcon from '../DdIcon';
import { useDDragon } from '../../hooks/useDDragon';
import type { ProfileStats } from '../../engine/profileStats';
import { formatRank } from '../../lib/rank';
import { DDRAGON_CDN } from '../../services/ddragon';
import type { RankEntry, Summoner } from '../../types/lcu';
import WinRing from './WinRing';

interface Props {
  summoner: Summoner | null;
  rank: RankEntry | null;
  stats: ProfileStats;
  demo: boolean;
}

const DEMO_SUMMONER: Summoner = { summonerId: 0, accountId: 0, gameName: 'Dukz', tagLine: 'EUW', summonerLevel: 247, profileIconId: 29, puuid: '', percentToNextLevel: 40 };
const DEMO_RANK: RankEntry = { queue: 'RANKED_SOLO_5x5', tier: 'Emerald', division: 'II', leaguePoints: 64, wins: 128, losses: 104, isProvisional: false };

/** Left column (26%): identity, real rank, season win-rate ring and top 3 champions. */
export default function ProfileSidebar({ summoner, rank, stats, demo }: Props) {
  const dd = useDDragon();
  const who = summoner ?? (demo ? DEMO_SUMMONER : null);
  const r = rank ?? (demo ? DEMO_RANK : null);
  // Season record from the ranked ladder when we have it, else the recent games.
  const wins = r && r.wins + r.losses > 0 ? r.wins : stats.wins;
  const losses = r && r.wins + r.losses > 0 ? r.losses : stats.losses;
  const icon = who && dd.version ? `${DDRAGON_CDN}/cdn/${dd.version}/img/profileicon/${who.profileIconId}.png` : undefined;

  return (
    <aside className="flex flex-col gap-4">
      <div className="panel flex flex-col items-center gap-3 px-4 py-5 text-center">
        <DdIcon src={icon} alt="Profile icon" size={84} rounded="full" className="border-2 border-brand-active shadow-glow-accent" />
        <div>
          <h2 className="font-display text-[17px] font-bold text-ink">{who ? who.gameName : 'Summoner'}{who?.tagLine && <span className="font-normal text-ink-muted">#{who.tagLine}</span>}</h2>
          <p className="num text-[12px] text-ink-muted">{who ? `Level ${who.summonerLevel}` : 'Not connected'}</p>
        </div>
        <span className="pill border border-brand-accent/40 bg-brand-primary/20 text-brand-soft" title="Ranked Solo/Duo">
          {formatRank(r)}
        </span>
        <WinRing wins={wins} losses={losses} />
        <p className="text-[11px] text-ink-muted">{r && r.wins + r.losses > 0 ? 'Ranked Solo/Duo record' : 'Recent games record'}</p>
      </div>

      <div className="panel px-4 py-4">
        <h3 className="mb-3 text-[12px] font-semibold uppercase tracking-wide text-ink-muted">Top champions · last {stats.games}</h3>
        <ul className="flex flex-col gap-2.5">
          {stats.top.map((c) => (
            <li key={c.championId} className="row-surface flex items-center gap-3 px-3 py-2">
              <DdIcon src={dd.champion(c.championId)?.iconUrl} alt={dd.championName(c.championId)} size={38} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-semibold text-ink">{dd.championName(c.championId)}</p>
                <p className="num text-[11px] text-ink-muted">{c.kda} KDA · {c.csPerMin} CS/m</p>
              </div>
              <div className="text-right">
                <p className="num text-[13px] font-bold text-ink">{c.winRate}%</p>
                <p className="num text-[10px] text-ink-muted">{c.games} {c.games === 1 ? 'game' : 'games'}</p>
              </div>
            </li>
          ))}
          {stats.top.length === 0 && <li className="text-[12px] text-ink-muted">No games yet.</li>}
        </ul>
      </div>
    </aside>
  );
}
