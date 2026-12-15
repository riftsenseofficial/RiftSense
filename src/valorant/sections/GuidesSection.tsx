import { useState } from 'react';
import { Crosshair, Layers, MapPin, Shield, Swords, X } from 'lucide-react';
import { cx } from '../../lib/cx';
import { AGENT_BY_ID } from '../catalog/agents';
import { LINEUPS } from '../catalog/guides';
import { GUIDE_MAPS, MAP_BY_ID } from '../catalog/world';
import { useValorantExtensions } from '../extensions';
import { setValNav, useValNav } from '../state';
import type { Lineup, Side } from '../types';
import { AbilityIcon, AgentAvatar, MapArt, Panel, Segmented } from '../ui';

const GUIDE_AGENTS = [...new Set(LINEUPS.map((l) => l.agentId))];

/** Tactical grid with the stand spot (emerald) and the landing spot (gold). */
function TacticalGrid({ l }: { l: Lineup }) {
  const [sx, sy] = l.stand;
  const [tx, ty] = l.land;
  const mx = (sx + tx) / 2;
  const my = Math.min(sy, ty) - 14;
  return (
    <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 h-full w-full" aria-hidden>
      <defs>
        <pattern id="vgrid" width="10" height="10" patternUnits="userSpaceOnUse">
          <path d="M10 0H0V10" fill="none" stroke="rgba(148,178,200,0.12)" strokeWidth="0.3" />
        </pattern>
      </defs>
      <rect width="100" height="100" fill="url(#vgrid)" />
      <path d={`M${sx} ${sy} Q${mx} ${my} ${tx} ${ty}`} fill="none" stroke="#D4AF37" strokeWidth="0.9" strokeDasharray="2.2 1.6" vectorEffect="non-scaling-stroke" />
      <circle cx={tx} cy={ty} r="4.5" fill="rgba(212,175,55,0.22)" stroke="#D4AF37" strokeWidth="0.6" />
      <circle cx={tx} cy={ty} r="1.4" fill="#E8CC6A" />
      <circle cx={sx} cy={sy} r="3.2" fill="#10B981" stroke="#0B0F19" strokeWidth="0.8" />
    </svg>
  );
}

function LineupCard({ l, onOpen }: { l: Lineup; onOpen: () => void }) {
  const agent = AGENT_BY_ID[l.agentId];
  return (
    <button type="button" onClick={onOpen} className="group flex flex-col overflow-hidden rounded-2xl border border-line bg-obsidian-card text-left transition hover:-translate-y-0.5 hover:border-brand-primary/60 hover:shadow-card-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-primary">
      <span className="relative block h-[150px] overflow-hidden">
        <MapArt id={l.mapId} className="absolute inset-0 h-full w-full opacity-55 transition duration-300 group-hover:scale-105" />
        <span className="absolute inset-0 bg-gradient-to-t from-obsidian-card via-obsidian/50 to-obsidian/30" />
        <TacticalGrid l={l} />
        <span className="absolute left-3 top-3 flex gap-1.5">
          <span className={cx('flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-bold', l.side === 'attack' ? 'bg-status-danger/20 text-status-danger-text' : 'bg-brand-accent/15 text-brand-soft')}>
            {l.side === 'attack' ? <Swords size={11} /> : <Shield size={11} />}
            {l.side === 'attack' ? 'Attack' : 'Defense'}
          </span>
          <span className="rounded-full bg-obsidian/80 px-2 py-0.5 text-[10.5px] font-bold text-ink-body">{l.kind}</span>
        </span>
        <span className="absolute right-3 top-3 rounded-full bg-obsidian/80 px-2 py-0.5 text-[10.5px] font-bold text-ink" data-no-i18n>
          {MAP_BY_ID[l.mapId].name} · {l.site}
        </span>
      </span>
      <span className="flex flex-1 flex-col gap-2 p-4">
        <span className="flex items-start gap-3">
          <AgentAvatar id={l.agentId} size={34} />
          <span className="min-w-0 flex-1">
            <span className="block font-display text-[14px] font-bold leading-snug text-ink">{l.title}</span>
            <span className="block text-[11px] text-ink-muted" data-no-i18n>
              {agent.name} · {agent.abilities.find((a) => a.slot === l.slot)?.name}
            </span>
          </span>
          <AbilityIcon agentId={l.agentId} slot={l.slot} size={30} />
        </span>
        <span className="mt-auto flex items-center gap-2 text-[11px] text-ink-body">
          <MapPin size={12} className="shrink-0 text-brand-primary" />
          <span className="truncate">{l.from}</span>
          <Crosshair size={12} className="ml-1 shrink-0 text-brand-gold" />
          <span className="truncate">{l.to}</span>
        </span>
      </span>
    </button>
  );
}

function LineupDetail({ l, onClose }: { l: Lineup; onClose: () => void }) {
  const overlay = useValorantExtensions('lineup-overlay')[0];
  const agent = AGENT_BY_ID[l.agentId];
  const ability = agent.abilities.find((a) => a.slot === l.slot)!;
  return (
    <div role="dialog" aria-modal="true" aria-label={l.title} className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="grid max-h-full w-full max-w-[920px] overflow-hidden rounded-[22px] border border-line-strong bg-obsidian-card shadow-card-hover min-[900px]:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
        <div className="relative min-h-[300px]">
          <MapArt id={l.mapId} className="absolute inset-0 h-full w-full opacity-60" />
          <span className="absolute inset-0 bg-gradient-to-t from-obsidian/90 via-obsidian/40 to-transparent" />
          <TacticalGrid l={l} />
          <div className="absolute inset-x-4 bottom-4 flex flex-wrap gap-2 text-[11px]">
            <span className="flex items-center gap-1.5 rounded-full bg-obsidian/85 px-2.5 py-1 text-ink-body">
              <span className="h-2 w-2 rounded-full bg-brand-primary" /> Stand: {l.from}
            </span>
            <span className="flex items-center gap-1.5 rounded-full bg-obsidian/85 px-2.5 py-1 text-ink-body">
              <span className="h-2 w-2 rounded-full bg-brand-gold" /> Lands: {l.to}
            </span>
          </div>
        </div>
        <div className="flex flex-col gap-4 overflow-y-auto p-6">
          <div className="flex items-start gap-3">
            <AgentAvatar id={l.agentId} size={44} ring />
            <div className="min-w-0 flex-1">
              <p className="font-display text-[18px] font-bold leading-snug text-ink">{l.title}</p>
              <p className="text-[12px] text-ink-muted" data-no-i18n>
                {agent.name} · {MAP_BY_ID[l.mapId].name} {l.site} · {l.side === 'attack' ? 'Attack' : 'Defense'}
              </p>
            </div>
            <button type="button" aria-label="Close" onClick={onClose} className="rounded-lg p-1.5 text-ink-muted hover:bg-obsidian-raised hover:text-ink">
              <X size={16} />
            </button>
          </div>
          <div className="flex items-center gap-3 rounded-xl border border-line bg-obsidian-raised/60 p-3">
            <AbilityIcon agentId={l.agentId} slot={l.slot} size={40} />
            <div>
              <p className="text-[13px] font-semibold text-ink" data-no-i18n>{ability.name}</p>
              <p className="text-[11.5px] text-ink-muted">{ability.summary}</p>
            </div>
          </div>
          <ol className="flex flex-col gap-2.5">
            {l.steps.map((s, i) => (
              <li key={s} className="flex gap-3 text-[12.5px] leading-relaxed text-ink-body">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-primary/15 text-[11px] font-bold text-brand-primary">{i + 1}</span>
                {s}
              </li>
            ))}
          </ol>
          <div className="mt-auto flex items-center gap-3 border-t border-line pt-4">
            <span className="flex items-center gap-1 text-[11px] text-ink-muted">
              Difficulty
              {[1, 2, 3].map((i) => (
                <span key={i} className={cx('h-1.5 w-3.5 rounded-full', i <= l.difficulty ? 'bg-brand-primary' : 'bg-white/10')} />
              ))}
            </span>
            <button
              type="button"
              disabled={!overlay?.openLineup}
              onClick={() => void overlay?.openLineup?.(l)}
              title={overlay ? 'Show this lineup in game' : 'The Lineup Overlay arrives in the next update'}
              className="ml-auto flex items-center gap-2 rounded-full bg-brand-primary px-4 py-2 text-[12px] font-extrabold text-obsidian transition enabled:hover:bg-brand-primary-hover disabled:cursor-not-allowed disabled:bg-obsidian-slate disabled:text-ink-muted"
            >
              <Layers size={14} /> {overlay ? 'Show in game' : 'In-game overlay: soon'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function GuidesSection() {
  const nav = useValNav();
  const [open, setOpen] = useState<Lineup | null>(null);
  const list = LINEUPS.filter(
    (l) => (nav.guideMap === 'all' || l.mapId === nav.guideMap) && (nav.guideAgent === 'all' || l.agentId === nav.guideAgent) && (nav.guideSide === 'all' || l.side === nav.guideSide),
  );
  const overlayExt = useValorantExtensions('lineup-overlay');
  return (
    <div className="flex flex-col gap-5">
      <Panel>
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="w-14 text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-muted">Map</span>
            <Segmented value={nav.guideMap} onChange={(v) => setValNav({ guideMap: v })} options={[{ id: 'all', label: 'All maps' }, ...GUIDE_MAPS.map((m) => ({ id: m, label: MAP_BY_ID[m].name }))]} />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="w-14 text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-muted">Side</span>
            <Segmented<Side | 'all'>
              value={nav.guideSide}
              onChange={(v) => setValNav({ guideSide: v })}
              options={[
                { id: 'all', label: 'Both sides' },
                { id: 'attack', label: 'Attack' },
                { id: 'defense', label: 'Defense' },
              ]}
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="w-14 text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-muted">Agent</span>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setValNav({ guideAgent: 'all' })}
                className={cx('h-10 rounded-xl border px-3 text-[12px] font-semibold transition', nav.guideAgent === 'all' ? 'border-brand-primary bg-brand-primary/15 text-ink' : 'border-line text-ink-muted hover:text-ink')}
              >
                All
              </button>
              {GUIDE_AGENTS.map((id) => (
                <button
                  key={id}
                  type="button"
                  title={AGENT_BY_ID[id].name}
                  aria-label={AGENT_BY_ID[id].name}
                  aria-pressed={nav.guideAgent === id}
                  onClick={() => setValNav({ guideAgent: nav.guideAgent === id ? 'all' : id })}
                  className={cx('rounded-xl transition', nav.guideAgent === id ? 'ring-2 ring-brand-primary ring-offset-2 ring-offset-obsidian-card' : 'opacity-70 hover:opacity-100')}
                >
                  <AgentAvatar id={id} size={40} />
                </button>
              ))}
            </div>
          </div>
        </div>
      </Panel>

      <div className="flex items-center justify-between">
        <p className="text-[12.5px] text-ink-muted" data-no-i18n>
          {list.length} / {LINEUPS.length}
        </p>
        {overlayExt.length === 0 && (
          <span className="flex items-center gap-1.5 rounded-full border border-brand-gold/40 bg-brand-gold/10 px-3 py-1 text-[11px] font-semibold text-brand-gold-text">
            <Layers size={12} /> Lineup Overlay in game: next update
          </span>
        )}
      </div>
      {overlayExt.map((E) => (
        <Panel key={E.id} title={E.title}>
          <E.Panel context={{ mapId: nav.guideMap === 'all' ? undefined : nav.guideMap, agentId: nav.guideAgent === 'all' ? undefined : nav.guideAgent, side: nav.guideSide === 'all' ? undefined : nav.guideSide }} />
        </Panel>
      ))}

      {list.length === 0 ? (
        <Panel>
          <p className="py-8 text-center text-[13px] text-ink-muted">No lineups for this combination yet. Try another agent or side.</p>
        </Panel>
      ) : (
        <div className="grid gap-4 min-[900px]:grid-cols-2 min-[1300px]:grid-cols-3">
          {list.map((l) => (
            <LineupCard key={l.id} l={l} onOpen={() => setOpen(l)} />
          ))}
        </div>
      )}
      {open && <LineupDetail l={open} onClose={() => setOpen(null)} />}
    </div>
  );
}
