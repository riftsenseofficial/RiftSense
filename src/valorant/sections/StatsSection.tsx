import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { cx } from '../../lib/cx';
import { AGENT_BY_ID, ROLES } from '../catalog/agents';
import { ACTS, MAPS, RANK_TIERS, REGIONS } from '../catalog/world';
import { useAgentStats, useLeaderboard } from '../service';
import { openValSection, setValNav, useValNav } from '../state';
import type { AgentStat, LeaderboardEntry, RankFilter, Region, ValRole } from '../types';
import { AgentAvatar, DataTable, Panel, Picker, RankBadge, Segmented, SourceChip, TierBadge, pct, winTone, type Column } from '../ui';

const RANK_OPTIONS: { id: RankFilter; label: string }[] = [
  { id: 'all', label: 'All ranks' },
  { id: 'immortal+', label: 'Immortal+' },
  ...RANK_TIERS.filter((t) => t !== 'Radiant' && t !== 'Immortal').map((t) => ({ id: t as RankFilter, label: t })).reverse(),
];
const MAP_OPTIONS = [{ id: 'all', label: 'All maps' }, ...MAPS.map((m) => ({ id: m.id, label: m.name }))];

function AgentTable() {
  const [rank, setRank] = useState<RankFilter>('all');
  const [map, setMap] = useState<string>('all');
  const [role, setRole] = useState<ValRole | 'all'>('all');
  const { data } = useAgentStats(rank, map);
  const rows = role === 'all' ? data.rows : data.rows.filter((r) => AGENT_BY_ID[r.agentId]?.role === role);
  const columns: Column<AgentStat>[] = [
    { id: 'rank', label: '#', width: '44px', render: (_, i) => <span className="text-ink-muted">{i + 1}</span> },
    {
      id: 'agent',
      label: 'Agent',
      sort: (r) => AGENT_BY_ID[r.agentId].name,
      render: (r) => (
        <span className="flex items-center gap-3">
          <AgentAvatar id={r.agentId} size={32} />
          <span>
            <span className="block font-semibold text-ink" data-no-i18n>{AGENT_BY_ID[r.agentId].name}</span>
            <span className="block text-[11px] text-ink-muted">{AGENT_BY_ID[r.agentId].role}</span>
          </span>
        </span>
      ),
    },
    { id: 'tier', label: 'Tier', align: 'center', sort: (r) => 'DCBAS'.indexOf(r.tier), render: (r) => <TierBadge tier={r.tier} /> },
    { id: 'pick', label: 'Pick %', align: 'right', sort: (r) => r.pickRate, render: (r) => pct(r.pickRate) },
    { id: 'win', label: 'Win %', align: 'right', sort: (r) => r.winRate, render: (r) => <span className={winTone(r.winRate)}>{pct(r.winRate)}</span> },
    { id: 'score', label: 'Avg. Score', align: 'right', sort: (r) => r.avgScore, render: (r) => r.avgScore },
    { id: 'dmg', label: 'Avg. Dmg', align: 'right', sort: (r) => r.avgDamage, render: (r) => r.avgDamage },
    { id: 'hs', label: 'HS %', align: 'right', sort: (r) => r.headshot, render: (r) => pct(r.headshot) },
    { id: 'kd', label: 'KD', align: 'right', sort: (r) => r.kd, render: (r) => r.kd.toFixed(2) },
    { id: 'kda', label: 'KDA', align: 'right', sort: (r) => r.kda, render: (r) => r.kda.toFixed(2) },
    { id: 'matches', label: 'Matches', align: 'right', sort: (r) => r.matches, render: (r) => <span className="text-ink-muted">{r.matches.toLocaleString('en-US')}</span> },
  ];
  return (
    <Panel
      title="Agent statistics"
      aside={
        <>
          <SourceChip source={data.source} />
          <Picker label="Rank" value={rank} options={RANK_OPTIONS} onChange={setRank} />
          <Picker label="Map" value={map} options={MAP_OPTIONS} onChange={setMap} />
        </>
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented value={role} onChange={setRole} options={[{ id: 'all', label: 'All roles' }, ...ROLES.map((r) => ({ id: r, label: r }))]} />
        <p className="ml-auto text-[11.5px] text-ink-muted" data-no-i18n>
          {data.matches.toLocaleString('en-US')} matches · {data.patch}
        </p>
      </div>
      <DataTable rows={rows} columns={columns} rowKey={(r) => r.agentId} initialSort={{ id: 'pick', dir: 'desc' }} onRow={(r) => openValSection('agents', { agentId: r.agentId })} />
    </Panel>
  );
}

const PAGE = 50;
function Leaderboard() {
  const [region, setRegion] = useState<Region>('eu');
  const [act, setAct] = useState<string>(ACTS[0]);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const { data } = useLeaderboard(region, act);
  const filtered = useMemo(() => {
    const s = query.trim().toLowerCase();
    return s ? data.players.filter((p) => `${p.gameName}#${p.tagLine}`.toLowerCase().includes(s)) : data.players;
  }, [data, query]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
  const shown = filtered.slice(page * PAGE, page * PAGE + PAGE);
  const columns: Column<LeaderboardEntry>[] = [
    {
      id: 'pos',
      label: 'Rank',
      width: '70px',
      render: (p) => <span className={cx('font-display text-[14px] font-extrabold', p.position <= 3 ? 'text-brand-gold-text' : 'text-ink-muted')}>#{p.position}</span>,
    },
    {
      id: 'player',
      label: 'Player',
      render: (p) => (
        <span className="flex items-center gap-3">
          <AgentAvatar id={p.topAgent} size={30} className="rounded-full" />
          <span className="font-semibold text-ink" data-no-i18n>
            {p.gameName}
            <span className="font-normal text-ink-muted">#{p.tagLine}</span>
          </span>
        </span>
      ),
    },
    { id: 'tier', label: 'Tier', render: (p) => <RankBadge tier={p.tier} /> },
    { id: 'rating', label: 'Rating', align: 'right', render: (p) => <span className="font-bold text-brand-primary-hover">{p.rating} RR</span> },
    { id: 'wins', label: 'Wins', align: 'right', render: (p) => p.wins },
    { id: 'wr', label: 'Win %', align: 'right', render: (p) => (p.winRate ? <span className={winTone(p.winRate)}>{pct(p.winRate)}</span> : <span className="text-ink-muted">–</span>) },
    { id: 'agent', label: 'Most played', render: (p) => <span className="text-ink-muted" data-no-i18n>{AGENT_BY_ID[p.topAgent]?.name}</span> },
  ];
  return (
    <Panel
      title="Ranked leaderboard"
      aside={
        <>
          <SourceChip source={data.source} />
          <Picker label="Act" value={act} options={ACTS.map((a) => ({ id: a, label: a }))} onChange={(v) => (setAct(v), setPage(0))} />
        </>
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented value={region} onChange={(v) => (setRegion(v), setPage(0))} options={REGIONS.map((r) => ({ id: r.id, label: r.label }))} />
        <label className="ml-auto flex h-9 items-center gap-2 rounded-xl border border-line bg-obsidian-bar px-3 focus-within:border-brand-primary">
          <Search size={14} className="text-ink-muted" />
          <input value={query} onChange={(e) => (setQuery(e.target.value), setPage(0))} placeholder="Find a player" className="w-40 bg-transparent text-[12.5px] text-ink outline-none placeholder:text-ink-muted" />
        </label>
      </div>
      <DataTable rows={shown} columns={columns} rowKey={(p) => `${p.position}`} onRow={(p) => openValSection('profile', { riotId: `${p.gameName}#${p.tagLine}` })} empty="No player with that name." />
      <div className="mt-4 flex items-center justify-end gap-2 text-[12px] text-ink-muted">
        <span data-no-i18n>
          {filtered.length ? page * PAGE + 1 : 0}–{Math.min(filtered.length, (page + 1) * PAGE)} / {filtered.length}
        </span>
        <button type="button" aria-label="Previous page" disabled={page === 0} onClick={() => setPage((p) => p - 1)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-line enabled:hover:border-brand-primary disabled:opacity-40">
          <ChevronLeft size={15} />
        </button>
        <button type="button" aria-label="Next page" disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)} className="flex h-8 w-8 items-center justify-center rounded-lg border border-line enabled:hover:border-brand-primary disabled:opacity-40">
          <ChevronRight size={15} />
        </button>
      </div>
    </Panel>
  );
}

export default function StatsSection() {
  const { statsTab } = useValNav();
  return (
    <div className="flex flex-col gap-5">
      <Segmented
        className="self-start"
        value={statsTab}
        onChange={(v) => setValNav({ statsTab: v })}
        options={[
          { id: 'agents', label: 'Agents' },
          { id: 'leaderboard', label: 'Leaderboard' },
        ]}
      />
      {statsTab === 'agents' ? <AgentTable /> : <Leaderboard />}
    </div>
  );
}
