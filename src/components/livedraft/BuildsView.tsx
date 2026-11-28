import { useMemo, useState } from 'react';
import { ChevronRight, Download, Loader2, Lock } from 'lucide-react';
import DdIcon from '../DdIcon';
import AbilityGrid from './AbilityGrid';
import RuneReasons from './RuneReasons';
import RuneTree from './RuneTree';
import { DT, SectionHead } from './ui';
import type { BuildPreset } from '../../engine/buildPresets';
import { isOpggBuild, type BuildStats } from '../../services/metaApi';
import { SR_SPELLS, type SpellChoice, type SpellMode } from '../../engine/spells';
import type { Role } from '../../engine/types';
import { useDDragon } from '../../hooks/useDDragon';
import type { ImportOutcome } from '../../hooks/useLcuImport';
import { openPaywall } from '../../coach/paywall';
import type { Build } from '../../types/build';
import { cx } from '../../lib/cx';

type PresetTab = 'all' | 'counter' | 'situational';
const TABS: { id: PresetTab; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'counter', label: 'Counter' },
  { id: 'situational', label: 'Situational' },
];
const SPELL_MODES: { id: SpellMode; label: string }[] = [
  { id: 'popular', label: 'Highest WR' },
  { id: 'custom', label: 'Custom' },
  { id: 'vs-enemy', label: 'Vs Enemy' },
];

interface Props {
  championId: number;
  role: Role;
  presets: BuildPreset[];
  activeId: string;
  onSelectPreset: (p: BuildPreset) => void;
  build: Build;
  spellMode: SpellMode;
  onSpellMode: (m: SpellMode) => void;
  spellChoice: SpellChoice;
  customSpells: [number, number];
  onCustomSpells: (pair: [number, number]) => void;
  /** False until the backend has high-elo games of this champion. */
  hasPopular: boolean;
  shardSlots: number[][] | null;
  enemyIds: number[];
  /** Real stats of this champion + role (rune usage, skill order), null without data. */
  stats?: BuildStats | null;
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
  const keystone = p.build.runes.selectedPerkIds[0];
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
      <DdIcon src={dd.perkIcon(keystone)} alt={dd.perkName(keystone ?? 0)} size={28} rounded="full" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13.5px] font-bold">{p.title}</span>
        <span className="block truncate text-[10.5px] font-medium text-ink-muted">{p.kind === 'real' ? <span className="num">{(p.games ?? 0).toLocaleString('en-US')} games</span> : p.subtitle}</span>
      </span>
      <span className="flex gap-1">{coreIcons(dd, p.build)}</span>
      {p.kind === 'real' && p.winRate !== undefined && (
        <span className="num rounded-md bg-[#10B981]/15 px-2 py-1 text-[12px] font-bold text-[#34D399]">{p.winRate.toFixed(1)}%</span>
      )}
    </button>
  );
}

/** OTP / Pro builds: Premium, and locked until they ship with real players' data. */
function PremiumLock({ title }: { title: string }) {
  return (
    <div className={cx('flex items-center gap-3 rounded-xl px-3 py-3', DT.raised, DT.border)}>
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#F59E0B]/15 text-[#FBBF24]">
        <Lock size={16} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate text-[13px] font-bold">{title}</span>
          <span className="rounded-full border border-[#F59E0B]/40 bg-[#F59E0B]/10 px-2 py-0.5 text-[10px] font-bold uppercase text-[#FBBF24]">Premium</span>
        </span>
        <span className="block text-[11px] text-ink-muted">Unlocks with real players’ builds in a coming update.</span>
      </span>
      <button type="button" onClick={() => void openPaywall('premium-builds')} className="shrink-0 rounded-lg border border-[#2A2F3D] px-2.5 py-1.5 text-[11.5px] font-semibold text-ink-muted transition hover:text-ink">
        Plans
      </button>
    </div>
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
  const { championId, presets, activeId, onSelectPreset, build, shardSlots, sync, onSync, onImport, busy, canImport, last } = props;
  const dd = useDDragon();
  const [tab, setTab] = useState<PresetTab>('all');

  const list = useMemo(() => {
    if (tab === 'counter') return presets.filter((p) => p.kind !== 'variant');
    if (tab === 'situational') return presets.filter((p) => p.kind === 'variant');
    return presets;
  }, [presets, tab]);

  const active = presets.find((p) => p.id === activeId);
  const sit = build.items.situational;
  const completed = build.items.core.filter((id) => {
    const it = dd.item(id);
    return it && it.into.length === 0 && !it.tags.includes('Boots');
  });
  const pickCustom = (id: number) => {
    const [a, b] = props.customSpells;
    if (id === a || id === b) return;
    // New spell replaces the one that isn't Flash (or the first one).
    props.onCustomSpells(b === 4 ? [id, b] : a === 4 ? [a, id] : [a, id]);
  };

  return (
    <div className="grid grid-cols-1 items-start gap-5 min-[1150px]:grid-cols-[25fr_40fr_35fr]">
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
            </div>
            <div className="flex flex-col gap-2">
              {list.length === 0 ? <p className="text-[12px] text-ink-muted">No builds for this filter.</p> : list.map((p) => <PresetCard key={p.id} p={p} active={p.id === activeId} onClick={() => onSelectPreset(p)} />)}
              {tab !== 'situational' && !presets.some((p) => p.kind === 'real') && (
                <p className="px-1 text-[11px] text-ink-muted">Highest Win Rate appears once real high-elo games of this champion are available.</p>
              )}
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <PremiumLock title="OTP Builds" />
            <PremiumLock title="Pro Builds" />
          </div>
        </div>
      </div>

      {/* Center: runes + abilities */}
      <div className="flex flex-col gap-6">
        <section className={cx('rounded-2xl p-5', DT.card, DT.border)} aria-label="Runes">
          <div className="mb-4">
            <SectionHead title="Runes" toggle={{ on: sync.runes, onChange: (v) => onSync('runes', v) }} />
          </div>
          {active && (
            <p className="mb-4 text-[12px] text-ink-muted">
              <span className="font-semibold text-ink">{active.title}</span> · {active.kind === 'real' ? active.subtitle : (active.build.note ?? active.subtitle)}
            </p>
          )}
          <RuneTree build={build} shardSlots={shardSlots} />
          <RuneReasons build={build} stats={props.stats ?? null} className="mt-5 border-t border-[#2A2F3D] pt-4" />
        </section>
        <section className={cx('rounded-2xl p-5', DT.card, DT.border)} aria-label="Abilities">
          <AbilityGrid championId={championId} real={isOpggBuild(props.stats) ? props.stats.skills : null} />
        </section>
      </div>

      {/* Right: spells + items */}
      <div className="flex flex-col gap-5">
        <section className={cx('flex flex-col gap-3 rounded-2xl p-5', DT.card, DT.border)} aria-label="Summoner spells">
          <SectionHead title="Summoner Spells" toggle={{ on: sync.spells, onChange: (v) => onSync('spells', v) }} />
          <div className={cx('flex rounded-lg p-0.5', DT.raised)} role="radiogroup" aria-label="Summoner spell choice">
            {SPELL_MODES.map((m) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={props.spellMode === m.id}
                onClick={() => props.onSpellMode(m.id)}
                className={cx('flex-1 rounded-md px-2 py-1.5 text-[12px] font-semibold transition', props.spellMode === m.id ? 'bg-[#10B981] text-[#04130D]' : 'text-ink-muted hover:text-ink')}
              >
                {m.label}
              </button>
            ))}
          </div>
          <div className={cx('flex items-center gap-3 rounded-xl px-3 py-2.5', DT.raised, DT.border)}>
            {props.spellChoice.ids.map((id) => (
              <DdIcon key={id} src={dd.spell(id)?.iconUrl} alt={dd.spell(id)?.name ?? `Spell ${id}`} size={36} className="rounded-lg" />
            ))}
            <span className="min-w-0 flex-1 text-[11.5px] leading-snug text-ink-body">{props.spellChoice.reason}</span>
            {props.spellChoice.winRate !== undefined && (
              <span className="flex flex-col items-end">
                <span className="num rounded-md bg-[#10B981]/15 px-2 py-0.5 text-[12px] font-bold text-[#34D399]">{props.spellChoice.winRate.toFixed(1)}%</span>
                <span className="num text-[10px] text-ink-muted">{(props.spellChoice.games ?? 0).toLocaleString('en-US')} games</span>
              </span>
            )}
          </div>
          {props.spellMode === 'popular' && !props.hasPopular && <p className="text-[11px] text-ink-muted">No high-elo games of this champion sampled yet.</p>}
          {props.spellMode === 'custom' && (
            <div className="flex flex-wrap gap-1.5" aria-label="Pick two summoner spells">
              {SR_SPELLS.map((id) => {
                const on = props.customSpells.includes(id);
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={on}
                    title={dd.spell(id)?.name}
                    onClick={() => pickCustom(id)}
                    className={cx('rounded-lg transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#10B981]', on ? 'ring-2 ring-[#10B981]' : 'opacity-60 hover:opacity-100')}
                  >
                    <DdIcon src={dd.spell(id)?.iconUrl} alt={dd.spell(id)?.name ?? `Spell ${id}`} size={32} className="rounded-lg" />
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <section className={cx('flex flex-col gap-4 rounded-2xl p-5', DT.card, DT.border)} aria-label="Items">
          <SectionHead title="Items" toggle={{ on: sync.items, onChange: (v) => onSync('items', v) }} />
          <ItemGroup label="Starting Items" ids={build.items.starter} />
          <ItemGroup label="Build Order" ids={build.items.core} arrows />
          <ItemGroup label="Completed Items" ids={completed} />
          <div className="flex flex-col gap-3 border-t border-[#2A2F3D] pt-3">
            <p className="text-[12px] font-semibold text-ink-body">Situational Items</p>
            <ItemGroup label={vsLabel('Anti-AD', build.situationalVs?.antiAD)} ids={sit.antiAD} />
            <ItemGroup label={vsLabel('Anti-AP', build.situationalVs?.antiAP)} ids={sit.antiAP} />
            <ItemGroup label={vsLabel('Anti-Heal', build.situationalVs?.antiHeal)} ids={sit.antiHeal} />
            <ItemGroup label={vsLabel('Anti-Burst', build.situationalVs?.antiBurst)} ids={sit.antiBurst} />
            <ItemGroup label={vsLabel('Anti-Tank', build.situationalVs?.antiTank)} ids={sit.antiTank} />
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

/** "Anti-Burst" + the enemy champions it answers in this draft. */
const vsLabel = (label: string, names: string[] | undefined) => (names?.length ? `${label} · vs ${names.slice(0, 3).join(', ')}` : label);
