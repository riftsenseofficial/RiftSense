import { useMemo, useState } from 'react';
import { ChevronRight, Download, Loader2 } from 'lucide-react';
import DdIcon from '../DdIcon';
import AbilityGrid from './AbilityGrid';
import RuneTree from './RuneTree';
import { DT, SamplePill, SectionHead } from './ui';
import { altSpells, sampleCards, type BuildPreset, type SampleBuildCard } from '../../engine/buildPresets';
import type { Role } from '../../engine/types';
import { useDDragon } from '../../hooks/useDDragon';
import type { ImportOutcome } from '../../hooks/useLcuImport';
import type { Build } from '../../types/build';
import { cx } from '../../lib/cx';

type PresetTab = 'best' | 'wr' | 'common' | 'ai';
const TABS: { id: PresetTab; label: string }[] = [
  { id: 'best', label: 'Best' },
  { id: 'wr', label: 'Win Rate' },
  { id: 'common', label: 'Common' },
  { id: 'ai', label: 'AI Adaptive' },
];

interface Props {
  championId: number;
  role: Role;
  presets: BuildPreset[];
  activeId: string;
  onSelectPreset: (p: BuildPreset) => void;
  build: Build;
  shardSlots: number[][] | null;
  enemyIds: number[];
  sync: { runes: boolean; spells: boolean; items: boolean };
  onSync: (part: 'runes' | 'spells' | 'items', on: boolean) => void;
  onImport: () => void;
  busy: boolean;
  canImport: boolean;
  last: ImportOutcome | null;
}

/** Core items to preview on a card: skip the boots, show up to 3. */
function coreIcons(dd: ReturnType<typeof useDDragon>, b: Build) {
  const ids = b.items.core.filter((id) => !(dd.item(id)?.tags ?? []).includes('Boots')).slice(0, 3);
  return ids.map((id) => <DdIcon key={id} src={dd.item(id)?.iconUrl} alt={dd.item(id)?.name ?? `Item ${id}`} size={30} className="rounded-md" />);
}

function PresetCard({ p, active, onClick }: { p: BuildPreset; active: boolean; onClick: () => void }) {
  const dd = useDDragon();
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cx(
        'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#10B981]',
        active ? 'border border-[#10B981]/60 bg-[#10B981]/10' : cx(DT.raised, 'border border-transparent hover:border-[#2A2F3D]'),
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-bold">{p.title}</span>
        <span className="num block text-[10.5px] font-medium uppercase tracking-wide text-ink-muted">{p.games.toLocaleString('en-US')} games</span>
      </span>
      <span className="flex gap-1">{coreIcons(dd, p.build)}</span>
      <span className="num rounded-md bg-[#10B981]/15 px-2 py-1 text-[12px] font-bold text-[#34D399]">{Math.round(p.winRate)}%</span>
    </button>
  );
}

function SampleRow({ c, onClick }: { c: SampleBuildCard; onClick: () => void }) {
  const dd = useDDragon();
  const vs = dd.champion(c.vsChampionId);
  return (
    <button type="button" onClick={onClick} className={cx('flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition hover:bg-[#262B37]', DT.raised)}>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-bold">{c.player}</span>
        <span className="block text-[10.5px] font-semibold uppercase tracking-wide text-[#C084FC]">{c.detail}</span>
      </span>
      <span className="flex gap-1">{coreIcons(dd, c.preset.build)}</span>
      {vs && (
        <>
          <span className="text-[11px] text-ink-muted">vs</span>
          <DdIcon src={vs.iconUrl} alt={vs.name} size={28} className="rounded-md" />
        </>
      )}
    </button>
  );
}

function ItemGroup({ label, ids, arrows }: { label: string; ids: number[] | undefined; arrows?: boolean }) {
  const dd = useDDragon();
  if (!ids || ids.length === 0) return null;
  return (
    <div>
      <p className="mb-1.5 text-[12px] font-semibold text-ink-body">{label}</p>
      <div className="flex flex-wrap items-center gap-1.5">
        {ids.map((id, i) => (
          <span key={`${id}-${i}`} className="flex items-center gap-1.5">
            {arrows && i > 0 && <ChevronRight size={14} className="text-ink-muted" />}
            <DdIcon src={dd.item(id)?.iconUrl} alt={dd.item(id)?.name ?? `Item ${id}`} size={38} className="rounded-lg" />
          </span>
        ))}
      </div>
    </div>
  );
}

/** Screen 2 of Live Draft: presets (left), runes + ability grid (center), spells + items + import (right). */
export default function BuildsView(props: Props) {
  const { championId, role, presets, activeId, onSelectPreset, build, shardSlots, enemyIds, sync, onSync, onImport, busy, canImport, last } = props;
  const dd = useDDragon();
  const [tab, setTab] = useState<PresetTab>('best');

  const list = useMemo(() => {
    const l = [...presets];
    if (tab === 'wr') return l.sort((a, b) => b.winRate - a.winRate);
    if (tab === 'common') return l.sort((a, b) => b.games - a.games);
    if (tab === 'ai') return l.filter((p) => p.kind !== 'standard');
    return l;
  }, [presets, tab]);
  const cards = useMemo(() => sampleCards(presets, enemyIds), [presets, enemyIds]);

  const active = presets.find((p) => p.id === activeId);
  const pair2 = altSpells(role, build.spells);
  const sit = build.items.situational;
  const completed = build.items.core.filter((id) => {
    const it = dd.item(id);
    return it && it.into.length === 0 && !it.tags.includes('Boots');
  });

  return (
    <div className="grid grid-cols-[25fr_40fr_35fr] items-start gap-5">
      {/* Left: presets */}
      <div className="flex flex-col gap-4">
        <div className="flex gap-1.5" role="tablist" aria-label="Build presets">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={cx('rounded-lg px-3 py-1.5 text-[12px] font-semibold transition', tab === t.id ? 'bg-white text-[#111318]' : 'text-ink-muted hover:text-ink')}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className={cx('flex flex-col gap-3.5 rounded-2xl p-3', DT.card, DT.border)}>
          <div>
            <div className="mb-2 flex items-center gap-2">
              <h3 className="font-display text-[14px] font-semibold text-[#10B981]">Top Builds</h3>
              <SamplePill>Sample WR</SamplePill>
            </div>
            <div className="flex flex-col gap-2">
              {list.length === 0 ? <p className="text-[12px] text-ink-muted">No builds for this filter.</p> : list.map((p) => <PresetCard key={p.id} p={p} active={p.id === activeId} onClick={() => onSelectPreset(p)} />)}
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center gap-2">
              <h3 className="font-display text-[14px] font-semibold text-[#F59E0B]">OTP Builds</h3>
              <SamplePill>Sample player</SamplePill>
            </div>
            <div className="flex flex-col gap-2">{cards.otp.map((c) => <SampleRow key={c.id} c={c} onClick={() => onSelectPreset(c.preset)} />)}</div>
          </div>

          <div>
            <div className="mb-2 flex items-center gap-2">
              <h3 className="text-[12px] font-semibold text-ink-muted">Pro Builds</h3>
              <SamplePill>Sample players</SamplePill>
            </div>
            <div className="flex flex-col gap-2">{cards.pro.map((c) => <SampleRow key={c.id} c={c} onClick={() => onSelectPreset(c.preset)} />)}</div>
          </div>
        </div>
      </div>

      {/* Center: runes + abilities */}
      <div className="flex flex-col gap-6">
        <section className={cx('rounded-2xl p-5', DT.card, DT.border)} aria-label="Runes">
          <div className="mb-4">
            <SectionHead title="Runes" toggle={{ on: sync.runes, onChange: (v) => onSync('runes', v) }} right={<SamplePill>Sample stats</SamplePill>} />
          </div>
          {active && (
            <p className="mb-4 text-[12px] text-ink-muted">
              <span className="font-semibold text-ink">{active.title}</span> · {active.subtitle}
            </p>
          )}
          <RuneTree build={build} shardSlots={shardSlots} />
        </section>
        <section className={cx('rounded-2xl p-5', DT.card, DT.border)} aria-label="Abilities">
          <AbilityGrid championId={championId} />
        </section>
      </div>

      {/* Right: spells + items */}
      <div className="flex flex-col gap-5">
        <section className={cx('flex flex-col gap-3 rounded-2xl p-5', DT.card, DT.border)} aria-label="Summoner spells">
          <SectionHead title="Summoner Spells" toggle={{ on: sync.spells, onChange: (v) => onSync('spells', v) }} />
          {[build.spells, pair2].map((pair, i) => {
            const h = (build.championId * 31 + i * 17) % 100;
            return (
              <div key={pair.join('-')} className={cx('flex items-center gap-3 rounded-xl px-3 py-2.5', DT.raised, DT.border)}>
                {pair.map((id) => (
                  <DdIcon key={id} src={dd.spell(id)?.iconUrl} alt={dd.spell(id)?.name ?? `Spell ${id}`} size={36} className="rounded-lg" />
                ))}
                <span className="num rounded-md bg-[#10B981]/15 px-2 py-0.5 text-[12px] font-bold text-[#34D399]">{i === 0 ? 51 : 49}%</span>
                <span className="num text-[10.5px] uppercase tracking-wide text-ink-muted">{(i === 0 ? 40000 : 9000) + h * 400} games</span>
                <SamplePill>Sample</SamplePill>
              </div>
            );
          })}
        </section>

        <section className={cx('flex flex-col gap-4 rounded-2xl p-5', DT.card, DT.border)} aria-label="Items">
          <SectionHead title="Items" toggle={{ on: sync.items, onChange: (v) => onSync('items', v) }} />
          <ItemGroup label="Starting Items" ids={build.items.starter} />
          <ItemGroup label="Build Order" ids={build.items.core} arrows />
          <ItemGroup label="Completed Items" ids={completed} />
          <div className="flex flex-col gap-3 border-t border-[#2A2F3D] pt-3">
            <p className="text-[12px] font-semibold text-ink-body">Situational Items</p>
            <ItemGroup label="Anti-AD" ids={sit.antiAD} />
            <ItemGroup label="Anti-AP" ids={sit.antiAP} />
            <ItemGroup label="Anti-Heal" ids={sit.antiHeal} />
            <ItemGroup label="Anti-Burst" ids={sit.antiBurst} />
            <ItemGroup label="Anti-Tank" ids={sit.antiTank} />
          </div>
          <button
            type="button"
            disabled={!canImport || busy}
            title={canImport ? undefined : 'Start the League client first'}
            onClick={onImport}
            className="flex h-11 items-center justify-center gap-2 rounded-xl bg-[#10B981] text-[14px] font-bold text-[#04130D] transition hover:brightness-110 disabled:pointer-events-none disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            {busy ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
            Import to Client
          </button>
          {last && <p className={cx('text-[12px]', last.ok ? 'text-status-success-text' : 'text-status-danger-text')}>{last.message}</p>}
        </section>
      </div>
    </div>
  );
}
