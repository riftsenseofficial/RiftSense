import { useMemo, useState } from 'react';
import { Clock, Crosshair, Flame, Search, Target, Trophy } from 'lucide-react';
import { cx } from '../../lib/cx';
import { useRiotAvatar } from '../../lib/riotAvatar';
import { AGENT_BY_ID } from '../catalog/agents';
import { MAP_BY_ID, QUEUES, RANK_COLOR, WEAPON_BY_ID } from '../catalog/world';
import { parseRiotId, usePlayerProfile } from '../service';
import { setValNav, useValNav } from '../state';
import type { AgentPerformance, MapPerformance, MatchSummary, PlayerProfile, QueueMode, WeaponPerformance } from '../types';
import { AgentAvatar, DataTable, MapThumb, Meter, Panel, RankBadge, Segmented, SourceChip, StatTile, WeaponArt, pct, winTone, type Column } from '../ui';

type Sub = 'overview' | 'matches' | 'agents' | 'maps' | 'weapons';
const SUBS: { id: Sub; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'matches', label: 'Matches' },
  { id: 'agents', label: 'Agents' },
  { id: 'maps', label: 'Maps' },
  { id: 'weapons', label: 'Weapons' },
];

function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * 100, 36 - ((v - min) / span) * 32]);
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  const up = values[values.length - 1] >= values[0];
  return (
    <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="h-16 w-full" aria-hidden>
      <defs>
        <linearGradient id="rrfill" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={up ? '#10B981' : '#F87171'} stopOpacity="0.35" />
          <stop offset="1" stopColor={up ? '#10B981' : '#F87171'} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${d} L100 40 L0 40 Z`} fill="url(#rrfill)" />
      <path d={d} fill="none" stroke={up ? '#10B981' : '#F87171'} strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Body figure split into head / body / legs, each lit by its share of hits. */
function HitFigure({ head, body, legs }: { head: number; body: number; legs: number }) {
  const op = (v: number) => 0.25 + Math.min(0.75, v / 70);
  return (
    <div className="flex items-center gap-6">
      <svg viewBox="0 0 60 130" className="h-[150px] w-auto" aria-hidden>
        <circle cx="30" cy="14" r="11" fill="#10B981" opacity={op(head)} />
        <path d="M14 30h32l4 46H10z" fill="#2DD4BF" opacity={op(body)} />
        <path d="M10 30 2 70h7l7-30zM50 30l8 40h-7l-7-30z" fill="#2DD4BF" opacity={op(body) * 0.8} />
        <path d="M12 79h16l-2 48h-11zM32 79h16l-3 48H34z" fill="#94A3B8" opacity={op(legs)} />
      </svg>
      <ul className="flex flex-1 flex-col gap-3 text-[12.5px]">
        {[
          { label: 'Head', v: head, tone: 'primary' as const },
          { label: 'Body', v: body, tone: 'muted' as const },
          { label: 'Legs', v: legs, tone: 'muted' as const },
        ].map((r) => (
          <li key={r.label}>
            <span className="mb-1 flex justify-between">
              <span className="text-ink-body">{r.label}</span>
              <span className={cx('font-bold', r.label === 'Head' ? 'text-brand-primary-hover' : 'text-ink')} data-no-i18n>{pct(r.v)}</span>
            </span>
            <Meter value={r.v} tone={r.tone} />
          </li>
        ))}
      </ul>
    </div>
  );
}

const dayKey = (iso: string) => iso.slice(0, 10);
function dayLabel(key: string): string {
  const d = new Date(`${key}T12:00:00`);
  const today = new Date();
  const diff = Math.round((new Date(today.toDateString()).getTime() - new Date(d.toDateString()).getTime()) / 86_400_000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

function MatchRow({ m }: { m: MatchSummary }) {
  const agent = AGENT_BY_ID[m.agentId];
  const result = m.draw ? 'Draw' : m.won ? 'Victory' : 'Defeat';
  return (
    <li className={cx('relative flex items-center gap-4 overflow-hidden rounded-xl border bg-obsidian-raised/60 py-2.5 pl-4 pr-4', m.draw ? 'border-line' : m.won ? 'border-brand-primary/25' : 'border-status-danger/25')}>
      <span className={cx('absolute inset-y-0 left-0 w-1', m.draw ? 'bg-ink-muted' : m.won ? 'bg-brand-primary' : 'bg-status-danger-text')} />
      <AgentAvatar id={m.agentId} size={40} />
      <div className="w-[120px] min-w-0">
        <p className="truncate text-[13px] font-semibold text-ink" data-no-i18n>{agent?.name}</p>
        <p className="text-[11px] text-ink-muted">{QUEUES.find((q) => q.id === m.mode)?.label}</p>
      </div>
      <div className="flex w-[130px] items-center gap-2">
        <MapThumb id={m.mapId} size={24} />
        <span className="text-[12px] text-ink-body" data-no-i18n>{MAP_BY_ID[m.mapId]?.name}</span>
      </div>
      <div className="w-[90px]">
        <p className={cx('text-[12.5px] font-bold', m.draw ? 'text-ink-muted' : m.won ? 'text-brand-primary-hover' : 'text-status-danger-text')}>{result}</p>
        {m.mode !== 'deathmatch' && <p className="text-[11px] text-ink-muted" data-no-i18n>{m.roundsWon} : {m.roundsLost}</p>}
      </div>
      <div className="w-[90px]">
        <p className="text-[13px] font-bold text-ink" data-no-i18n>{m.kills} / {m.deaths} / {m.assists}</p>
        <p className="text-[11px] text-ink-muted" data-no-i18n>{(m.kills / Math.max(1, m.deaths)).toFixed(2)} KD</p>
      </div>
      <div className="hidden w-[70px] min-[1100px]:block">
        <p className="text-[13px] font-bold text-ink" data-no-i18n>{m.acs}</p>
        <p className="text-[11px] text-ink-muted">ACS</p>
      </div>
      <div className="hidden w-[70px] min-[1100px]:block">
        <p className="text-[13px] font-bold text-ink" data-no-i18n>{pct(m.headshot)}</p>
        <p className="text-[11px] text-ink-muted">HS</p>
      </div>
      <div className="ml-auto text-right">
        {m.rrDelta != null ? (
          <p className={cx('whitespace-nowrap text-[13px] font-extrabold', m.rrDelta >= 0 ? 'text-brand-primary-hover' : 'text-status-danger-text')} data-no-i18n>
            {m.rrDelta >= 0 ? '+' : ''}
            {m.rrDelta} RR
          </p>
        ) : (
          <p className="text-[12px] text-ink-muted" data-no-i18n>#{m.placement}</p>
        )}
        <p className="text-[11px] text-ink-muted" data-no-i18n>
          {new Date(m.playedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}
        </p>
      </div>
    </li>
  );
}

function MatchesByDay({ matches }: { matches: MatchSummary[] }) {
  const days = useMemo(() => {
    const map = new Map<string, MatchSummary[]>();
    for (const m of matches) map.set(dayKey(m.playedAt), [...(map.get(dayKey(m.playedAt)) ?? []), m]);
    return [...map.entries()];
  }, [matches]);
  if (!matches.length) return <p className="py-10 text-center text-[13px] text-ink-muted">No matches in this mode.</p>;
  return (
    <div className="flex flex-col gap-5">
      {days.map(([key, list]) => {
        const w = list.filter((m) => m.won).length;
        const l = list.filter((m) => !m.won && !m.draw).length;
        const rr = list.reduce((s, m) => s + (m.rrDelta ?? 0), 0);
        const kd = list.reduce((s, m) => s + m.kills, 0) / Math.max(1, list.reduce((s, m) => s + m.deaths, 0));
        return (
          <section key={key}>
            <header className="mb-2 flex flex-wrap items-center gap-3 px-1 text-[12px]">
              <span className="font-display text-[14px] font-bold text-ink">{dayLabel(key)}</span>
              <span className="text-ink-muted" data-no-i18n>
                {w}W · {l}L
              </span>
              <span className="text-ink-muted" data-no-i18n>{kd.toFixed(2)} KD</span>
              {list.some((m) => m.rrDelta != null) && (
                <span className={cx('ml-auto font-bold', rr >= 0 ? 'text-brand-primary-hover' : 'text-status-danger-text')} data-no-i18n>
                  {rr >= 0 ? '+' : ''}
                  {rr} RR
                </span>
              )}
            </header>
            <ul className="flex flex-col gap-2">
              {list.map((m) => (
                <MatchRow key={m.id} m={m} />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function Overview({ p, onAll }: { p: PlayerProfile; onAll: () => void }) {
  const o = p.overview;
  const recent = p.matches.slice(0, 10);
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-3 gap-3 min-[1150px]:grid-cols-6">
        <StatTile label="Win %" value={pct(o.winRate)} accent={o.winRate >= 50 ? 'primary' : undefined} hint={`${o.matches} matches`} />
        <StatTile label="KD" value={o.kd.toFixed(2)} />
        <StatTile label="KDA" value={o.kda.toFixed(2)} />
        <StatTile label="ACS" value={o.acs} />
        <StatTile label="ADR" value={o.adr} />
        <StatTile label="HS %" value={pct(o.headshot)} accent="gold" />
      </div>
      <div className="grid gap-5 min-[1150px]:grid-cols-3">
        <Panel title="Rank rating">
          <div className="flex items-center gap-4">
            <span className="flex h-16 w-16 items-center justify-center rounded-2xl border" style={{ borderColor: `${RANK_COLOR[p.rank.tier]}80`, background: `${RANK_COLOR[p.rank.tier]}18` }}>
              <Trophy size={26} style={{ color: RANK_COLOR[p.rank.tier] }} />
            </span>
            <div>
              <RankBadge tier={p.rank.tier} division={p.rank.division} size="lg" />
              <p className="mt-1.5 font-display text-[24px] font-extrabold text-ink" data-no-i18n>
                {p.rank.rr} <span className="text-[13px] font-semibold text-ink-muted">RR</span>
              </p>
            </div>
          </div>
          {p.rank.tier !== 'Radiant' && <div className="mt-3"><Meter value={p.rank.rr} /></div>}
          <div className="mt-4">
            <Sparkline values={p.rrHistory} />
            <p className="mt-1 text-[11px] text-ink-muted">Last {p.rrHistory.length} competitive matches</p>
          </div>
          <p className="mt-3 flex items-center gap-2 text-[12px] text-ink-muted">
            Peak <RankBadge tier={p.peak.tier} division={p.peak.division} /> <span data-no-i18n>{p.peak.act}</span>
          </p>
        </Panel>
        <Panel title="Headshot distribution">
          <HitFigure {...p.hitDistribution} />
        </Panel>
        <Panel title="Highlights">
          <ul className="flex flex-col gap-3 text-[12.5px]">
            {[
              { Icon: Flame, label: 'First bloods', v: o.firstBloods },
              { Icon: Target, label: 'Clutches won', v: o.clutches },
              { Icon: Crosshair, label: 'Best weapon', v: WEAPON_BY_ID[p.weapons[0]?.weaponId]?.name ?? '-' },
              { Icon: Clock, label: 'Hours played', v: o.hours },
            ].map(({ Icon, label, v }) => (
              <li key={label} className="flex items-center gap-3 rounded-xl bg-obsidian-raised/60 px-3 py-2.5">
                <Icon size={16} className="text-brand-primary" />
                <span className="flex-1 text-ink-body">{label}</span>
                <span className="font-bold text-ink" data-no-i18n>{v}</span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
      <div className="flex flex-col gap-5">
        <div className="grid gap-5 min-[1000px]:grid-cols-2">
          <Panel title="Top agents">
            <ul className="flex flex-col gap-2">
              {p.agents.slice(0, 4).map((a) => (
                <li key={a.agentId} className="flex items-center gap-3">
                  <AgentAvatar id={a.agentId} size={34} />
                  <span className="flex-1">
                    <span className="block text-[12.5px] font-semibold text-ink" data-no-i18n>{AGENT_BY_ID[a.agentId].name}</span>
                    <span className="block text-[11px] text-ink-muted" data-no-i18n>{a.matches} matches · {a.kd.toFixed(2)} KD</span>
                  </span>
                  <span className={cx('text-[12.5px] font-bold', winTone(a.winRate))} data-no-i18n>{pct(a.winRate)}</span>
                </li>
              ))}
            </ul>
          </Panel>
          <Panel title="Top maps">
            <ul className="flex flex-col gap-2">
              {p.maps.slice(0, 4).map((m) => (
                <li key={m.mapId} className="flex items-center gap-3">
                  <MapThumb id={m.mapId} size={28} />
                  <span className="flex-1 text-[12.5px] font-semibold text-ink" data-no-i18n>{MAP_BY_ID[m.mapId].name}</span>
                  <span className="text-[11px] text-ink-muted" data-no-i18n>{m.wins}W {m.losses}L</span>
                  <span className={cx('w-14 text-right text-[12.5px] font-bold', winTone(m.winRate))} data-no-i18n>{pct(m.winRate)}</span>
                </li>
              ))}
            </ul>
          </Panel>
        </div>
        <Panel title="Recent matches" aside={<button type="button" onClick={onAll} className="text-[12px] font-semibold text-brand-primary hover:text-brand-primary-hover">All matches</button>}>
          <MatchesByDay matches={recent} />
        </Panel>
      </div>
    </div>
  );
}

const agentCols: Column<AgentPerformance>[] = [
  { id: 'rank', label: 'Rank', width: '60px', render: (_, i) => <span className="text-ink-muted">{i + 1}</span> },
  { id: 'agent', label: 'Agent', render: (a) => <span className="flex items-center gap-3"><AgentAvatar id={a.agentId} size={30} /><span className="font-semibold text-ink" data-no-i18n>{AGENT_BY_ID[a.agentId].name}</span></span> },
  { id: 'matches', label: 'Matches', align: 'right', sort: (a) => a.matches, render: (a) => a.matches },
  { id: 'wr', label: 'Win %', align: 'right', sort: (a) => a.winRate, render: (a) => <span className={winTone(a.winRate)}>{pct(a.winRate)}</span> },
  { id: 'kd', label: 'KD', align: 'right', sort: (a) => a.kd, render: (a) => a.kd.toFixed(2) },
  { id: 'acs', label: 'ACS', align: 'right', sort: (a) => a.acs, render: (a) => a.acs },
  { id: 'adr', label: 'ADR', align: 'right', sort: (a) => a.adr, render: (a) => a.adr },
  { id: 'hs', label: 'HS %', align: 'right', sort: (a) => a.headshot, render: (a) => pct(a.headshot) },
];

const mapCols: Column<MapPerformance>[] = [
  { id: 'rank', label: 'Rank', width: '60px', render: (_, i) => <span className="text-ink-muted">{i + 1}</span> },
  { id: 'map', label: 'Map', render: (m) => <span className="flex items-center gap-3"><MapThumb id={m.mapId} size={26} /><span className="font-semibold text-ink" data-no-i18n>{MAP_BY_ID[m.mapId].name}</span></span> },
  { id: 'matches', label: 'Matches', align: 'right', sort: (m) => m.matches, render: (m) => m.matches },
  { id: 'wr', label: 'Win %', align: 'right', sort: (m) => m.winRate, render: (m) => <span className={winTone(m.winRate)}>{pct(m.winRate)}</span> },
  { id: 'wins', label: 'Victory', align: 'right', sort: (m) => m.wins, render: (m) => m.wins },
  { id: 'losses', label: 'Losses', align: 'right', sort: (m) => m.losses, render: (m) => m.losses },
  { id: 'atk', label: 'Attack', align: 'right', sort: (m) => m.attackWin, render: (m) => pct(m.attackWin) },
  { id: 'def', label: 'Defense', align: 'right', sort: (m) => m.defenseWin, render: (m) => pct(m.defenseWin) },
  { id: 'score', label: 'Avg. Score', align: 'right', sort: (m) => m.avgScore, render: (m) => m.avgScore },
  { id: 'dmg', label: 'Avg. Dmg', align: 'right', sort: (m) => m.avgDamage, render: (m) => m.avgDamage },
  { id: 'kd', label: 'KD', align: 'right', sort: (m) => m.kd, render: (m) => m.kd.toFixed(2) },
];

const weaponCols: Column<WeaponPerformance>[] = [
  { id: 'rank', label: 'Rank', width: '60px', render: (_, i) => <span className="text-ink-muted">{i + 1}</span> },
  {
    id: 'weapon',
    label: 'Weapon',
    render: (w) => (
      <span className="flex items-center gap-4">
        <span className="flex h-7 w-24 items-center justify-center">
          <WeaponArt id={w.weaponId} className="max-h-7 max-w-24" />
        </span>
        <span className="font-semibold text-ink" data-no-i18n>{WEAPON_BY_ID[w.weaponId].name}</span>
      </span>
    ),
  },
  { id: 'kills', label: 'Kills', align: 'right', sort: (w) => w.kills, render: (w) => w.kills.toLocaleString('en-US') },
  { id: 'hs', label: 'Headshots', align: 'right', sort: (w) => w.headshots, render: (w) => w.headshots.toLocaleString('en-US') },
  { id: 'hsr', label: 'Headshot %', align: 'right', sort: (w) => w.headshotRate, render: (w) => pct(w.headshotRate) },
  { id: 'dmg', label: 'Avg. Dmg', align: 'right', sort: (w) => w.avgDamage, render: (w) => w.avgDamage },
  { id: 'kpr', label: 'Kills/Round', align: 'right', sort: (w) => w.killsPerRound, render: (w) => w.killsPerRound.toFixed(2) },
];

export default function ProfileSection() {
  const nav = useValNav();
  const linked = useRiotAvatar().riotId;
  const id = parseRiotId(nav.riotId ?? linked ?? '') ?? { gameName: 'RiftSense', tagLine: 'EUW' };
  const [sub, setSub] = useState<Sub>('overview');
  const [queue, setQueue] = useState<QueueMode | 'all'>('competitive');
  const [lookup, setLookup] = useState('');
  const { data: p } = usePlayerProfile(id.gameName, id.tagLine, 'eu');
  const matches = queue === 'all' ? p.matches : p.matches.filter((m) => m.mode === queue);
  const main = p.agents[0]?.agentId ?? 'jett';
  const submit = () => {
    const r = parseRiotId(lookup);
    if (r) {
      setValNav({ riotId: `${r.gameName}#${r.tagLine}` });
      setLookup('');
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <section className="relative isolate overflow-hidden rounded-[22px] border border-line bg-obsidian-card p-6">
        <span aria-hidden className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_600px_240px_at_15%_0%,rgba(16,185,129,0.18),transparent_70%)]" />
        <div className="flex flex-wrap items-center gap-5">
          <AgentAvatar id={main} size={76} ring className="rounded-2xl" />
          <div className="min-w-0">
            <p className="font-display text-[28px] font-extrabold leading-none text-ink" data-no-i18n>
              {p.gameName}
              <span className="text-ink-muted">#{p.tagLine}</span>
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-ink-muted">
              <RankBadge tier={p.rank.tier} division={p.rank.division} />
              <span className="font-bold text-ink" data-no-i18n>{p.rank.rr} RR</span>
              <span data-no-i18n>· Level {p.level}</span>
              <span>· {p.region.toUpperCase()}</span>
              <SourceChip source={p.source} />
            </div>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <label className="flex h-10 items-center gap-2 rounded-xl border border-line bg-obsidian-bar px-3 focus-within:border-brand-primary">
              <Search size={14} className="text-ink-muted" />
              <input
                value={lookup}
                onChange={(e) => setLookup(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && submit()}
                placeholder="Look up Name#TAG"
                className="w-44 bg-transparent text-[12.5px] text-ink outline-none placeholder:text-ink-muted"
              />
            </label>
            {nav.riotId && (
              <button type="button" onClick={() => setValNav({ riotId: null })} className="h-10 rounded-xl border border-line px-3 text-[12px] font-semibold text-ink-muted hover:text-ink">
                My profile
              </button>
            )}
          </div>
        </div>
        <nav role="tablist" className="mt-6 flex gap-6 border-b border-line">
          {SUBS.map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              aria-selected={sub === s.id}
              onClick={() => setSub(s.id)}
              className={cx('relative -mb-px border-b-2 pb-2.5 text-[13px] font-semibold transition', sub === s.id ? 'border-brand-primary text-ink' : 'border-transparent text-ink-muted hover:text-ink')}
            >
              {s.label}
            </button>
          ))}
        </nav>
      </section>

      {sub === 'matches' && (
        <div className="flex flex-wrap items-center gap-3">
          <Segmented value={queue} onChange={setQueue} options={[...QUEUES.map((q) => ({ id: q.id as QueueMode | 'all', label: q.label })), { id: 'all', label: 'All modes' }]} />
        </div>
      )}

      {sub === 'overview' && <Overview p={p} onAll={() => setSub('matches')} />}
      {sub === 'matches' && (
        <Panel>
          <MatchesByDay matches={matches} />
        </Panel>
      )}
      {sub === 'agents' && (
        <Panel title="Agents">
          <DataTable rows={p.agents} columns={agentCols} rowKey={(a) => a.agentId} initialSort={{ id: 'matches', dir: 'desc' }} />
        </Panel>
      )}
      {sub === 'maps' && (
        <Panel title="Maps">
          <DataTable rows={p.maps} columns={mapCols} rowKey={(m) => m.mapId} initialSort={{ id: 'matches', dir: 'desc' }} />
        </Panel>
      )}
      {sub === 'weapons' && (
        <Panel title="Weapons">
          <DataTable rows={p.weapons} columns={weaponCols} rowKey={(w) => w.weaponId} initialSort={{ id: 'kills', dir: 'desc' }} />
        </Panel>
      )}
    </div>
  );
}
