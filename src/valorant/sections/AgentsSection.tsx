import { useState } from 'react';
import { ArrowLeft, BookOpen, Search } from 'lucide-react';
import { cx } from '../../lib/cx';
import { AGENTS, AGENT_BY_ID, ROLE_SUMMARY, ROLES } from '../catalog/agents';
import { LINEUPS } from '../catalog/guides';
import { GUIDE_MAPS, MAP_BY_ID } from '../catalog/world';
import { useValAssets } from '../assets';
import { useValorantExtensions } from '../extensions';
import { useAgentStats } from '../service';
import { openValSection, setValNav, useValNav } from '../state';
import type { ValAgent, ValRole } from '../types';
import { AbilityIcon, MapThumb, Meter, Panel, RoleBadge, Segmented, SourceChip, StatTile, TierBadge, pct, winTone } from '../ui';

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

function Difficulty({ level }: { level: 1 | 2 | 3 }) {
  return (
    <span className="inline-flex items-center gap-1" title="Difficulty">
      {[1, 2, 3].map((i) => (
        <span key={i} className={cx('h-1.5 w-4 rounded-full', i <= level ? 'bg-brand-primary' : 'bg-white/10')} />
      ))}
    </span>
  );
}

function AgentCard({ agent }: { agent: ValAgent }) {
  const assets = useValAssets();
  const [broken, setBroken] = useState(false);
  const art = assets.agents[norm(agent.name)];
  return (
    <button
      type="button"
      onClick={() => setValNav({ agentId: agent.id })}
      className="group relative h-[230px] overflow-hidden rounded-2xl border border-line bg-obsidian-card text-left transition hover:-translate-y-0.5 hover:border-brand-primary/60 hover:shadow-card-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-primary"
    >
      <span aria-hidden className="absolute inset-0" style={{ background: `radial-gradient(circle at 70% 25%, ${agent.hue}33, transparent 65%)` }} />
      {art && !broken ? (
        <img src={art.portrait} alt="" draggable={false} onError={() => setBroken(true)} className="absolute -right-6 top-0 h-[115%] w-auto max-w-none object-contain transition duration-300 group-hover:scale-105" />
      ) : (
        <span className="absolute right-4 top-4 font-display text-[90px] font-extrabold leading-none opacity-20" style={{ color: agent.hue }}>
          {agent.name.slice(0, 1)}
        </span>
      )}
      <span className="absolute inset-0 bg-gradient-to-t from-obsidian via-obsidian/30 to-transparent" />
      <span className="absolute inset-x-4 bottom-4">
        <RoleBadge role={agent.role} />
        <span className="mt-2 block font-display text-[20px] font-extrabold text-ink" data-no-i18n>
          {agent.name}
        </span>
        <span className="mt-0.5 block text-[11.5px] leading-snug text-ink-body">{agent.tagline}</span>
      </span>
    </button>
  );
}

function MapFitRow({ agentId, mapId }: { agentId: string; mapId: string }) {
  const row = useAgentStats('all', mapId).data.rows.find((r) => r.agentId === agentId);
  if (!row) return null;
  return (
    <li className="flex items-center gap-3">
      <MapThumb id={mapId} size={26} />
      <span className="w-16 text-[12.5px] font-semibold text-ink" data-no-i18n>{MAP_BY_ID[mapId].name}</span>
      <span className="flex-1">
        <Meter value={row.winRate - 44} max={12} tone={row.winRate >= 51 ? 'primary' : row.winRate <= 49 ? 'danger' : 'muted'} />
      </span>
      <span className={cx('w-14 text-right text-[12px] font-bold', winTone(row.winRate))} data-no-i18n>{pct(row.winRate)}</span>
      <span className="w-14 text-right text-[11px] text-ink-muted" data-no-i18n>{pct(row.pickRate)}</span>
    </li>
  );
}

function AgentDetail({ agent }: { agent: ValAgent }) {
  const assets = useValAssets();
  const [broken, setBroken] = useState(false);
  const art = assets.agents[norm(agent.name)];
  const { data } = useAgentStats('all', 'all');
  const stat = data.rows.find((r) => r.agentId === agent.id);
  const rank = [...data.rows].sort((a, b) => b.pickRate - a.pickRate).findIndex((r) => r.agentId === agent.id) + 1;
  const lineups = LINEUPS.filter((l) => l.agentId === agent.id);
  const tactical = useValorantExtensions('tactical');
  const order = ['Q', 'E', 'C', 'X'] as const;
  return (
    <div className="flex flex-col gap-5">
      <button type="button" onClick={() => setValNav({ agentId: null })} className="flex items-center gap-2 self-start text-[12.5px] font-semibold text-ink-muted hover:text-ink">
        <ArrowLeft size={15} /> All agents
      </button>
      <section className="relative isolate grid overflow-hidden rounded-[22px] border border-line bg-obsidian-card min-[1150px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <span aria-hidden className="absolute inset-0 -z-10" style={{ background: `radial-gradient(circle at 80% 30%, ${agent.hue}40, transparent 60%), radial-gradient(circle at 10% 90%, rgba(123, 92, 250,0.15), transparent 50%)` }} />
        <div className="flex flex-col justify-center gap-3 p-8">
          <div className="flex flex-wrap items-center gap-2">
            <RoleBadge role={agent.role} />
            {stat && <TierBadge tier={stat.tier} />}
            <span className="text-[11.5px] text-ink-muted" data-no-i18n>{agent.origin}</span>
          </div>
          <h1 className="font-display text-[52px] font-extrabold uppercase leading-none tracking-tight text-ink" data-no-i18n>
            {agent.name}
          </h1>
          <p className="max-w-[460px] text-[14px] leading-relaxed text-ink-body">{agent.description}</p>
          <div className="flex items-center gap-3 text-[12px] text-ink-muted">
            Difficulty <Difficulty level={agent.difficulty} />
          </div>
          <p className="text-[12px] text-ink-muted">{ROLE_SUMMARY[agent.role]}</p>
        </div>
        <div className="relative h-[340px] min-[1150px]:h-auto min-[1150px]:min-h-[360px]">
          {art?.background && <img src={art.background} alt="" aria-hidden className="absolute inset-0 m-auto h-full w-auto opacity-20" />}
          {art && !broken ? (
            <img src={art.portrait} alt="" draggable={false} onError={() => setBroken(true)} className="absolute inset-0 m-auto h-full w-full object-contain object-bottom pt-4 drop-shadow-[0_20px_40px_rgba(0,0,0,0.6)]" />
          ) : (
            <span className="absolute inset-0 flex items-center justify-center font-display text-[180px] font-extrabold opacity-25" style={{ color: agent.hue }}>
              {agent.name.slice(0, 1)}
            </span>
          )}
        </div>
      </section>

      <div className="grid gap-5 min-[1150px]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Panel title="Abilities">
          <ul className="grid gap-3 min-[900px]:grid-cols-2">
            {order.map((slot) => {
              const ab = agent.abilities.find((x) => x.slot === slot)!;
              return (
                <li key={slot} className={cx('flex gap-3 rounded-xl border p-3.5', slot === 'X' ? 'border-brand-gold/40 bg-brand-gold/[0.06]' : 'border-line bg-obsidian-raised/60')}>
                  <AbilityIcon agentId={agent.id} slot={slot} size={44} />
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-baseline gap-2">
                      <span className="font-display text-[14px] font-bold text-ink" data-no-i18n>{ab.name}</span>
                      <span className={cx('text-[10.5px] font-bold', slot === 'X' ? 'text-brand-gold-text' : 'text-ink-muted')} data-no-i18n>
                        {slot === 'X' ? `${ab.ultPoints} pts` : ab.cost ? `${ab.cost} ¤` : 'Signature'}
                      </span>
                    </p>
                    <p className="mt-1 text-[12px] leading-relaxed text-ink-body">{ab.summary}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </Panel>
        <Panel title="Statistics" aside={<SourceChip source={data.source} />}>
          {stat && (
            <div className="grid grid-cols-3 gap-2.5">
              <StatTile label="Win %" value={pct(stat.winRate)} accent={stat.winRate >= 51 ? 'primary' : undefined} />
              <StatTile label="Pick %" value={pct(stat.pickRate)} hint={`#${rank} of ${data.rows.length}`} />
              <StatTile label="KD" value={stat.kd.toFixed(2)} />
              <StatTile label="Avg. Score" value={stat.avgScore} />
              <StatTile label="Avg. Dmg" value={stat.avgDamage} />
              <StatTile label="HS %" value={pct(stat.headshot)} />
            </div>
          )}
          <p className="mb-2 mt-5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
            <span>Best maps</span>
            <span className="flex gap-6 normal-case tracking-normal">
              <span>Win %</span>
              <span>Pick %</span>
            </span>
          </p>
          <ul className="flex flex-col gap-2">
            {GUIDE_MAPS.map((m) => (
              <MapFitRow key={m} agentId={agent.id} mapId={m} />
            ))}
          </ul>
        </Panel>
      </div>

      <Panel
        title={`${agent.name} lineups & setups`}
        aside={
          lineups.length > 0 && (
            <button type="button" onClick={() => openValSection('guides', { guideAgent: agent.id, guideMap: 'all', guideSide: 'all' })} className="flex items-center gap-1.5 text-[12px] font-semibold text-brand-primary hover:text-brand-primary-hover">
              <BookOpen size={13} /> Open in Guides
            </button>
          )
        }
      >
        {lineups.length === 0 ? (
          <p className="text-[12.5px] text-ink-muted">No lineups for this agent yet; positions for every agent are coming with the Lineup Overlay.</p>
        ) : (
          <ul className="grid gap-2.5 min-[900px]:grid-cols-2 min-[1300px]:grid-cols-3">
            {lineups.map((l) => (
              <li key={l.id}>
                <button type="button" onClick={() => openValSection('guides', { guideAgent: agent.id, guideMap: l.mapId, guideSide: 'all' })} className="flex w-full items-center gap-3 rounded-xl border border-line bg-obsidian-raised/60 p-3 text-left transition hover:border-brand-primary/50">
                  <MapThumb id={l.mapId} size={30} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] font-semibold text-ink">{l.title}</span>
                    <span className="block text-[11px] text-ink-muted" data-no-i18n>
                      {MAP_BY_ID[l.mapId].name} · {l.site} · {l.side === 'attack' ? 'Attack' : 'Defense'}
                    </span>
                  </span>
                  <AbilityIcon agentId={agent.id} slot={l.slot} size={28} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {tactical.map((E) => (
        <Panel key={E.id} title={E.title}>
          <E.Panel context={{ agentId: agent.id }} />
        </Panel>
      ))}
    </div>
  );
}

export default function AgentsSection() {
  const { agentId } = useValNav();
  const [role, setRole] = useState<ValRole | 'all'>('all');
  const [q, setQ] = useState('');
  const agent = agentId ? AGENT_BY_ID[agentId] : undefined;
  if (agent) return <AgentDetail agent={agent} />;
  const list = AGENTS.filter((a) => (role === 'all' || a.role === role) && a.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented value={role} onChange={setRole} options={[{ id: 'all', label: `All agents (${AGENTS.length})` }, ...ROLES.map((r) => ({ id: r, label: r }))]} />
        <label className="ml-auto flex h-10 items-center gap-2 rounded-xl border border-line bg-obsidian-bar px-3 focus-within:border-brand-primary">
          <Search size={14} className="text-ink-muted" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find an agent" className="w-44 bg-transparent text-[12.5px] text-ink outline-none placeholder:text-ink-muted" />
        </label>
      </div>
      {role !== 'all' && <p className="-mt-2 text-[12.5px] text-ink-muted">{ROLE_SUMMARY[role]}</p>}
      <div className="grid grid-cols-2 gap-4 min-[1000px]:grid-cols-3 min-[1300px]:grid-cols-4">
        {list.map((a) => (
          <AgentCard key={a.id} agent={a} />
        ))}
      </div>
      {list.length === 0 && <p className="py-10 text-center text-[13px] text-ink-muted">No agent with that name.</p>}
    </div>
  );
}
