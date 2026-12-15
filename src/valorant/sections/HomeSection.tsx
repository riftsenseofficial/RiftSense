import { useMemo, useState } from 'react';
import { ArrowRight, BookOpen, Crown, Map as MapIcon, Search, Sparkles, Trophy, UserRound, Users } from 'lucide-react';
import { cx } from '../../lib/cx';
import { AGENTS, AGENT_BY_ID } from '../catalog/agents';
import { GUIDE_MAPS, MAPS, MAP_BY_ID } from '../catalog/world';
import { LINEUPS } from '../catalog/guides';
import { useValorantExtensions } from '../extensions';
import { parseRiotId, useAgentStats, useLeaderboard } from '../service';
import { openValSection } from '../state';
import { AgentAvatar, MapArt, Panel, RankBadge, SourceChip, TierBadge, pct, winTone } from '../ui';

type Hit = { kind: 'agent' | 'map' | 'player'; id: string; label: string; sub: string; go: () => void };

function SearchBox() {
  const [q, setQ] = useState('');
  const [focus, setFocus] = useState(false);
  const board = useLeaderboard('eu').data;
  const hits = useMemo<Hit[]>(() => {
    const s = q.trim().toLowerCase();
    if (s.length < 2) return [];
    const out: Hit[] = [];
    for (const a of AGENTS) if (a.name.toLowerCase().includes(s)) out.push({ kind: 'agent', id: a.id, label: a.name, sub: a.role, go: () => openValSection('agents', { agentId: a.id }) });
    for (const m of MAPS) if (m.name.toLowerCase().includes(s)) out.push({ kind: 'map', id: m.id, label: m.name, sub: 'Map guides & lineups', go: () => openValSection('guides', { guideMap: m.id, guideAgent: 'all' }) });
    for (const p of board.players) if (`${p.gameName}#${p.tagLine}`.toLowerCase().includes(s)) out.push({ kind: 'player', id: `${p.gameName}#${p.tagLine}`, label: `${p.gameName}#${p.tagLine}`, sub: `#${p.position} on the leaderboard`, go: () => openValSection('profile', { riotId: `${p.gameName}#${p.tagLine}` }) });
    const id = parseRiotId(q);
    if (id) out.unshift({ kind: 'player', id: q, label: `${id.gameName}#${id.tagLine}`, sub: 'Open player profile', go: () => openValSection('profile', { riotId: `${id.gameName}#${id.tagLine}` }) });
    return out.slice(0, 8);
  }, [q, board]);
  const Icon = { agent: Users, map: MapIcon, player: UserRound };
  return (
    <div className="relative w-full max-w-[560px]">
      <label className="flex h-12 items-center gap-3 rounded-2xl border border-white/15 bg-obsidian/70 px-4 shadow-[0_10px_30px_rgba(0,0,0,0.35)] backdrop-blur-md focus-within:border-brand-primary">
        <Search size={18} className="text-brand-primary" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onFocus={() => setFocus(true)}
          onBlur={() => setTimeout(() => setFocus(false), 150)}
          onKeyDown={(e) => e.key === 'Enter' && hits[0]?.go()}
          placeholder="Search agents, players or maps"
          aria-label="Search agents, players or maps"
          className="h-full flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-muted"
        />
        <kbd className="hidden rounded-md border border-line px-1.5 py-0.5 text-[10px] text-ink-muted min-[1150px]:block">Name#TAG</kbd>
      </label>
      {focus && hits.length > 0 && (
        <ul role="listbox" className="absolute inset-x-0 top-[calc(100%+6px)] z-40 rounded-xl border border-line-strong bg-obsidian-card p-1.5 shadow-card-hover">
          {hits.map((h) => {
            const I = Icon[h.kind];
            return (
              <li key={`${h.kind}:${h.id}`}>
                <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={h.go} className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left hover:bg-obsidian-raised">
                  {h.kind === 'agent' ? <AgentAvatar id={h.id} size={30} /> : <span className="flex h-[30px] w-[30px] items-center justify-center rounded-lg bg-obsidian-raised"><I size={15} className="text-brand-primary" /></span>}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold text-ink" data-no-i18n>{h.label}</span>
                    <span className="block text-[11px] text-ink-muted">{h.sub}</span>
                  </span>
                  <ArrowRight size={14} className="text-ink-muted" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function TopThree() {
  const { data } = useLeaderboard('eu');
  const top = data.players.slice(0, 3);
  // Podium order: #2, #1, #3
  const order = [top[1], top[0], top[2]].filter(Boolean);
  return (
    <Panel title="Top 3 on the leaderboard" aside={<><SourceChip source={data.source} /><button type="button" onClick={() => openValSection('stats', { statsTab: 'leaderboard' })} className="text-[12px] font-semibold text-brand-primary hover:text-brand-primary-hover">Full leaderboard</button></>}>
      <div className="grid grid-cols-3 items-end gap-3">
        {order.map((p) => {
          const first = p.position === 1;
          return (
            <button
              type="button"
              key={p.position}
              onClick={() => openValSection('profile', { riotId: `${p.gameName}#${p.tagLine}` })}
              className={cx(
                'group relative flex flex-col items-center overflow-hidden rounded-2xl border px-3 pb-4 text-center transition hover:-translate-y-0.5',
                first ? 'border-brand-gold/60 bg-gradient-to-b from-brand-gold/15 to-obsidian-raised pt-6 shadow-[0_0_30px_rgba(212,175,55,0.15)]' : 'border-line bg-obsidian-raised/70 pt-4',
              )}
            >
              <span className={cx('absolute left-3 top-3 font-display text-[22px] font-extrabold', first ? 'text-brand-gold-text' : 'text-ink-muted')}>#{p.position}</span>
              {first && <Crown size={16} className="absolute right-3 top-3.5 text-brand-gold" />}
              <AgentAvatar id={p.topAgent} size={first ? 64 : 52} ring className="rounded-full" />
              <p className="mt-3 max-w-full truncate font-display text-[14px] font-bold text-ink" data-no-i18n>
                {p.gameName}
                <span className="text-ink-muted">#{p.tagLine}</span>
              </p>
              <p className={cx('mt-1 font-display text-[18px] font-extrabold', first ? 'text-brand-gold-text' : 'text-brand-primary-hover')} data-no-i18n>
                {p.rating} RR
              </p>
              <p className="mt-0.5 text-[11px] text-ink-muted" data-no-i18n>
                {p.wins} W{p.winRate ? ` · ${p.winRate}% WR` : ''}
              </p>
            </button>
          );
        })}
      </div>
    </Panel>
  );
}

function FeaturedGuides() {
  const featured = GUIDE_MAPS.map((m) => ({ map: MAP_BY_ID[m], count: LINEUPS.filter((l) => l.mapId === m).length }));
  return (
    <Panel title="Map guides" aside={<button type="button" onClick={() => openValSection('guides')} className="text-[12px] font-semibold text-brand-primary hover:text-brand-primary-hover">All guides</button>}>
      <div className="grid grid-cols-2 gap-3 min-[1150px]:grid-cols-4">
        {featured.slice(0, 4).map(({ map, count }) => (
          <button
            type="button"
            key={map.id}
            onClick={() => openValSection('guides', { guideMap: map.id, guideAgent: 'all', guideSide: 'all' })}
            className="group relative h-[150px] overflow-hidden rounded-xl border border-line text-left transition hover:border-brand-primary/60"
          >
            <MapArt id={map.id} className="absolute inset-0 h-full w-full transition duration-300 group-hover:scale-105" />
            <span className="absolute inset-0 bg-gradient-to-t from-obsidian via-obsidian/40 to-transparent" />
            <span className="absolute inset-x-3 bottom-3">
              <span className="block font-display text-[17px] font-bold text-ink" data-no-i18n>{map.name}</span>
              <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-ink-body">
                <BookOpen size={12} className="text-brand-primary" /> {count} lineups & setups
              </span>
            </span>
          </button>
        ))}
      </div>
    </Panel>
  );
}

function MetaPreview() {
  const { data } = useAgentStats('all', 'all');
  const top = [...data.rows].sort((a, b) => b.winRate - a.winRate).slice(0, 5);
  return (
    <Panel title="Strongest agents right now" aside={<button type="button" onClick={() => openValSection('stats', { statsTab: 'agents' })} className="text-[12px] font-semibold text-brand-primary hover:text-brand-primary-hover">Statistics</button>}>
      <ul className="flex flex-col gap-1.5">
        {top.map((r, i) => (
          <li key={r.agentId}>
            <button type="button" onClick={() => openValSection('agents', { agentId: r.agentId })} className="flex w-full items-center gap-3 rounded-xl px-2 py-1.5 text-left transition hover:bg-obsidian-raised">
              <span className="w-4 text-[12px] font-bold text-ink-muted">{i + 1}</span>
              <AgentAvatar id={r.agentId} size={34} />
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-semibold text-ink" data-no-i18n>{AGENT_BY_ID[r.agentId].name}</span>
                <span className="block text-[11px] text-ink-muted">{AGENT_BY_ID[r.agentId].role}</span>
              </span>
              <TierBadge tier={r.tier} />
              <span className={cx('w-14 text-right text-[12.5px] font-bold', winTone(r.winRate))} data-no-i18n>{pct(r.winRate)}</span>
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function TacticalSlot() {
  const ext = useValorantExtensions('tactical');
  if (ext.length) {
    const E = ext[0];
    return (
      <Panel title={E.title}>
        <E.Panel context={{}} />
      </Panel>
    );
  }
  return (
    <Panel className="relative overflow-hidden">
      <span aria-hidden className="absolute -right-10 -top-10 h-40 w-40 rounded-full bg-brand-primary/20 blur-3xl" />
      <div className="relative flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-brand-gold/50 bg-brand-gold/10">
          <Sparkles size={18} className="text-brand-gold" />
        </span>
        <div>
          <p className="font-display text-[15px] font-bold text-ink">Tactical Advisor</p>
          <p className="mt-1 text-[12.5px] leading-relaxed text-ink-body">Round-by-round plans for your agent and map, plus a lineup overlay in game. Coming in the next update.</p>
          <span className="mt-3 inline-flex rounded-full border border-brand-gold/50 bg-brand-gold/10 px-2.5 py-0.5 text-[10.5px] font-extrabold tracking-wide text-brand-gold-text">SOON</span>
        </div>
      </div>
    </Panel>
  );
}

export default function HomeSection() {
  const { data } = useLeaderboard('eu');
  const leader = data.players[0];
  return (
    <div className="flex flex-col gap-5">
      {/* Hero */}
      <section className="relative isolate overflow-hidden rounded-[22px] border border-line bg-obsidian-card px-8 pb-8 pt-9 min-[1150px]:px-10">
        <MapArt id="ascent" className="absolute inset-0 -z-10 h-full w-full opacity-60 saturate-[1.1]" />
        <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-r from-obsidian via-obsidian/80 to-obsidian/20" />
        <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-t from-obsidian/90 to-transparent" />
        <p className="text-[12px] font-extrabold tracking-[0.18em] text-brand-primary">RIFTSENSE • VALORANT</p>
        <h1 className="mt-2 max-w-[560px] font-display text-[40px] font-extrabold leading-[1] text-ink min-[1150px]:text-[48px]">
          Agents, maps <span className="text-brand-primary">&amp;</span> lineups
        </h1>
        <p className="mt-3 max-w-[480px] text-[14px] leading-relaxed text-ink-body">Meta statistics, the ranked leaderboard, agent guides and your own profile, in one place.</p>
        <div className="mt-6">
          <SearchBox />
        </div>
        <div className="mt-6 flex flex-wrap gap-2">
          {[
            { label: 'Agent statistics', go: () => openValSection('stats', { statsTab: 'agents' }), Icon: Trophy },
            { label: 'All agents', go: () => openValSection('agents', { agentId: null }), Icon: Users },
            { label: 'Lineups', go: () => openValSection('guides'), Icon: BookOpen },
            { label: 'My profile', go: () => openValSection('profile'), Icon: UserRound },
          ].map(({ label, go, Icon }) => (
            <button key={label} type="button" onClick={go} className="flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.06] px-4 py-2 text-[12.5px] font-semibold text-ink backdrop-blur-md transition hover:border-brand-primary/70 hover:bg-brand-primary/15">
              <Icon size={14} className="text-brand-primary" /> {label}
            </button>
          ))}
        </div>
        {leader && (
          <div className="absolute bottom-8 right-8 hidden items-center gap-3 rounded-2xl border border-brand-gold/40 bg-obsidian/70 px-4 py-3 backdrop-blur-md min-[1250px]:flex">
            <Crown size={18} className="text-brand-gold" />
            <div>
              <p className="text-[10.5px] font-bold uppercase tracking-[0.12em] text-ink-muted">#1 Europe</p>
              <p className="text-[13px] font-bold text-ink" data-no-i18n>{leader.gameName}#{leader.tagLine}</p>
            </div>
            <RankBadge tier="Radiant" />
          </div>
        )}
      </section>

      <TopThree />
      <div className="grid gap-5 min-[1150px]:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <FeaturedGuides />
        <div className="flex flex-col gap-5">
          <MetaPreview />
          <TacticalSlot />
        </div>
      </div>
    </div>
  );
}
