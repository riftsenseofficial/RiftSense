import type { ReactNode } from 'react';
import { ChevronRight, Download, Loader2, Lock } from 'lucide-react';
import DdIcon from '../DdIcon';
import AbilityGrid from './AbilityGrid';
import BuildWhy from './BuildWhy';
import RuneReasons from './RuneReasons';
import RuneTree from './RuneTree';
import { ItemIcon } from './bits';
import { DT, Toggle } from './ui';
import type { BuildPreset } from '../../engine/buildPresets';
import { ROLE_UI } from '../../engine/championGuide';
import { isOpggBuild, type BuildStats } from '../../services/metaApi';
import { SR_SPELLS, type SpellChoice, type SpellMode } from '../../engine/spells';
import type { Role } from '../../engine/types';
import { useDDragon } from '../../hooks/useDDragon';
import type { ImportOutcome } from '../../hooks/useLcuImport';
import { openPaywall } from '../../coach/paywall';
import type { Build, SituationalKey } from '../../types/build';
import { cx } from '../../lib/cx';

const SPELL_MODES: { id: SpellMode; label: string }[] = [
  { id: 'popular', label: 'Highest WR' },
  { id: 'custom', label: 'Custom' },
  { id: 'vs-enemy', label: 'Vs Enemy' },
];

/** Build variants as one row of chips (replaces the old preset cards and All / Counter / Situational tabs). */
const CHIP_ORDER: { id: string; label: string }[] = [
  { id: 'adaptive', label: 'Recommended vs Enemy' },
  { id: 'highest-wr', label: 'Highest WR' },
  { id: 'vs-ad', label: 'Vs AD' },
  { id: 'vs-ap', label: 'Vs AP' },
  { id: 'vs-burst', label: 'Vs Burst' },
  { id: 'vs-tanks', label: 'Vs Tanks' },
];

const SIT_LABEL: Record<SituationalKey, string> = { antiAD: 'Anti-AD', antiAP: 'Anti-AP', antiHeal: 'Anti-Heal', antiBurst: 'Anti-Burst', antiTank: 'Anti-Tank' };
const SIT_WHY: Record<SituationalKey, string> = {
  antiAD: 'Armor vs the enemy physical damage',
  antiAP: 'Magic resist vs the enemy magic damage',
  antiHeal: 'Grievous Wounds vs enemy healing',
  antiBurst: 'Survive the burst / dive opener',
  antiTank: 'Penetration vs stacked health and armor',
};
const SIT_DEFAULT_ORDER: SituationalKey[] = ['antiAD', 'antiAP', 'antiHeal', 'antiBurst', 'antiTank'];

interface Props {
  championId: number;
  role: Role;
  /** Current patch, e.g. "26.23". */
  patch: string | null;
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
  /** One-line "why this page" vs the enemy team (burst / poke / tanks...), shown above the rune reasons. */
  pageReason?: { en: string; sr: string } | null;
  /** Coach brief lines (matchup facts + lane lesson) added to "Why this build"; empty without a paid plan. */
  coachWhy?: { en: string; sr: string }[];
}

/** One labelled row of the build: label on the left, icons on the right. */
function Row({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <div className="grid grid-cols-[108px_1fr] items-center gap-3 border-b border-[#2A2F3D]/70 py-2 last:border-b-0">
      <p className="text-[11.5px] font-semibold leading-tight text-ink-body" title={hint}>{label}</p>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">{children}</div>
    </div>
  );
}

function Items({ ids, arrows, why }: { ids: number[]; arrows?: boolean; why?: string }) {
  return (
    <>
      {ids.map((id, i) => (
        <span key={`${id}-${i}`} className="flex items-center gap-1">
          {arrows && i > 0 && <ChevronRight size={13} className="text-ink-muted" aria-label="then" />}
          <ItemIcon id={id} size={34} why={why} />
        </span>
      ))}
    </>
  );
}

/** OTP / Pro builds: Premium, and locked until they ship with real players' data. */
function PremiumChip({ title }: { title: string }) {
  return (
    <button
      type="button"
      onClick={() => void openPaywall('premium-builds')}
      title="Premium · unlocks with real players’ builds in a coming update"
      className="flex items-center gap-1.5 rounded-lg border border-[#F59E0B]/30 bg-[#F59E0B]/10 px-2.5 py-1.5 text-[11.5px] font-semibold text-[#FBBF24] transition hover:bg-[#F59E0B]/15"
    >
      <Lock size={11} /> {title}
    </button>
  );
}

/**
 * Builds panel of Live Draft: one large card with the champion splash fading in on the right,
 * patch + Import to Client in the header, a row of build-variant chips, then the build rows
 * (starting items, build order, completed, situational, spells, ability max order) on the left
 * and the rune page on the right.
 */
export default function BuildsView(props: Props) {
  const { championId, role, patch, presets, activeId, onSelectPreset, build, shardSlots, sync, onSync, onImport, busy, canImport, last } = props;
  const dd = useDDragon();
  const champ = dd.champion(championId);
  const splash = champ ? `https://ddragon.leagueoflegends.com/cdn/img/champion/splash/${champ.id}_0.jpg` : null;

  const active = presets.find((p) => p.id === activeId);
  const chips = CHIP_ORDER.map((c) => ({ ...c, preset: presets.find((p) => p.id === c.id) })).filter((c) => c.preset);
  // Any preset not in the chip list stays reachable.
  const extra = presets.filter((p) => !CHIP_ORDER.some((c) => c.id === p.id));

  const sit = build.items.situational;
  const sitOrder = [...(build.situationalOrder ?? []), ...SIT_DEFAULT_ORDER.filter((k) => !(build.situationalOrder ?? []).includes(k))];
  const sitBlocks = sitOrder.map((k) => ({ k, ids: sit[k] ?? [], vs: build.situationalVs?.[k] ?? [] })).filter((b) => b.ids.length > 0);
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
    <section className={cx('relative overflow-hidden rounded-2xl', DT.card, DT.border)} aria-label="Builds">
      {splash && (
        <>
          <img src={splash} alt="" aria-hidden draggable={false} className="pointer-events-none absolute right-0 top-0 h-[420px] w-[70%] object-cover object-[center_20%] opacity-60" onError={(e) => (e.currentTarget.style.display = 'none')} />
          <div className="pointer-events-none absolute right-0 top-0 h-[420px] w-[70%] bg-gradient-to-r from-[#181B22] via-[#181B22]/80 to-[#181B22]/10" />
          <div className="pointer-events-none absolute right-0 top-[220px] h-[200px] w-[70%] bg-gradient-to-b from-transparent to-[#181B22]" />
        </>
      )}

      <div className="relative flex flex-col gap-3 p-4">
        {/* Header */}
        <div className="flex flex-wrap items-center gap-3">
          <DdIcon src={champ?.iconUrl} alt={champ?.name ?? 'Champion'} size={40} className="rounded-xl" />
          <div className="min-w-0">
            <h2 className="font-display text-[18px] font-bold leading-tight text-ink">{champ?.name ?? 'Champion'} <span className="text-[13px] font-semibold text-ink-muted">{ROLE_UI[role]}</span></h2>
            {patch && <p className="num text-[11.5px] font-semibold text-ink-muted">Patch {patch}</p>}
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-3">
            {(['runes', 'spells', 'items'] as const).map((part) => (
              <label key={part} className="flex items-center gap-1.5 text-[11.5px] font-semibold capitalize text-ink-muted" title={`Import ${part} to the client`}>
                {part === 'runes' ? 'Runes' : part === 'spells' ? 'Spells' : 'Items'}
                <Toggle on={sync[part]} onChange={(v) => onSync(part, v)} label={`Sync ${part}`} />
              </label>
            ))}
            <button
              type="button"
              disabled={!canImport || busy}
              title={canImport ? 'Rune page, summoner spells and item set into the League client' : 'Start the League client first'}
              onClick={onImport}
              className="flex h-9 items-center justify-center gap-2 rounded-lg bg-[#10B981] px-4 text-[13px] font-bold text-[#04130D] transition hover:brightness-110 disabled:pointer-events-none disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              {busy ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
              Import to Client
            </button>
          </div>
        </div>
        {last && <p className={cx('-mt-1 text-right text-[11.5px]', last.ok ? 'text-status-success-text' : 'text-status-danger-text')}>{last.message}</p>}

        {/* Variant chips */}
        <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Build variant">
          {[...chips.map((c) => ({ id: c.id, label: c.label, preset: c.preset! })), ...extra.map((p) => ({ id: p.id, label: p.title, preset: p }))].map(({ id, label, preset }) => {
            const on = id === (active?.id ?? activeId);
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={on}
                title={preset.kind === 'real' ? `${preset.subtitle}${preset.games ? ` · ${preset.games.toLocaleString('en-US')} games` : ''}` : (preset.build.note ?? preset.subtitle)}
                onClick={() => onSelectPreset(preset)}
                className={cx(
                  'flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px] font-semibold transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#10B981]',
                  on ? 'border-[#10B981] bg-[#10B981]/15 text-[#34D399]' : 'border-[#2A2F3D] bg-[#20242E]/80 text-ink-muted hover:text-ink',
                )}
              >
                {label}
                {preset.kind === 'real' && preset.winRate !== undefined && <span className="num text-[11px] text-[#34D399]">{preset.winRate.toFixed(1)}%</span>}
              </button>
            );
          })}
          <span className="mx-1 h-5 w-px bg-[#2A2F3D]" />
          <PremiumChip title="OTP Builds" />
          <PremiumChip title="Pro Builds" />
        </div>
        {active && <p className="text-[11.5px] text-ink-muted">{active.kind === 'real' ? active.subtitle : (active.build.note ?? active.subtitle)}</p>}
        {!presets.some((p) => p.kind === 'real') && <p className="-mt-2 text-[10.5px] text-ink-muted">Highest WR appears once real high-elo games of this champion are available.</p>}

        {/* Build rows (left) + runes (right) */}
        <div className="grid grid-cols-1 items-start gap-4 min-[960px]:grid-cols-[minmax(0,1.15fr)_minmax(320px,1fr)]">
          <div className="flex flex-col gap-3">
            <div className="rounded-xl bg-[#111318]/75 px-3 py-1 backdrop-blur-[2px]">
              {build.items.starter.length > 0 && <Row label="Starting Items"><Items ids={build.items.starter} /></Row>}
              {build.items.core.length > 0 && <Row label="Build Order" hint="Exact purchase order, components included"><Items ids={build.items.core} arrows /></Row>}
              {completed.length > 0 && <Row label="Completed Items" hint="Core finished items"><Items ids={completed} /></Row>}
              {sitBlocks.length > 0 && (
                <Row label="Situational Items" hint="Adapted to the enemy team, biggest threat first">
                  <div className="flex flex-col gap-1.5">
                    {sitBlocks.map((b) => {
                      const why = `${SIT_LABEL[b.k]}: ${SIT_WHY[b.k]}${b.vs.length ? ` (vs ${b.vs.join(', ')})` : ''}`;
                      return (
                        <div key={b.k} className="flex flex-wrap items-center gap-1.5">
                          <span className="w-[74px] shrink-0 cursor-help text-[10.5px] font-semibold text-ink-muted" title={why}>{SIT_LABEL[b.k]}</span>
                          <Items ids={b.ids} why={why} />
                          {b.vs.length > 0 && <span className="truncate text-[10.5px] text-ink-muted">vs {b.vs.slice(0, 3).join(', ')}</span>}
                        </div>
                      );
                    })}
                  </div>
                </Row>
              )}
              <Row label="Summoner Spells" hint={props.spellChoice.reason}>
                {props.spellChoice.ids.map((id) => (
                  <DdIcon key={id} src={dd.spell(id)?.iconUrl} alt={dd.spell(id)?.name ?? `Spell ${id}`} size={32} className="rounded-lg" />
                ))}
                <div className={cx('ml-1 flex rounded-lg p-0.5', DT.raised)} role="radiogroup" aria-label="Summoner spell choice">
                  {SPELL_MODES.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      role="radio"
                      aria-checked={props.spellMode === m.id}
                      onClick={() => props.onSpellMode(m.id)}
                      className={cx('rounded-md px-2 py-1 text-[11px] font-semibold transition', props.spellMode === m.id ? 'bg-[#10B981] text-[#04130D]' : 'text-ink-muted hover:text-ink')}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
                {props.spellChoice.winRate !== undefined && <span className="num text-[11px] font-semibold text-[#34D399]">{props.spellChoice.winRate.toFixed(1)}%</span>}
                <span className="w-full text-[10.5px] text-ink-muted">{props.spellMode === 'popular' && !props.hasPopular ? 'No high-elo games of this champion sampled yet.' : props.spellChoice.reason}</span>
                {props.spellMode === 'custom' && (
                  <div className="flex w-full flex-wrap gap-1" aria-label="Pick two summoner spells">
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
                          <DdIcon src={dd.spell(id)?.iconUrl} alt={dd.spell(id)?.name ?? `Spell ${id}`} size={28} className="rounded-lg" />
                        </button>
                      );
                    })}
                  </div>
                )}
              </Row>
            </div>

            {build.why?.length || props.coachWhy?.length ? (
              <div className="rounded-xl bg-[#111318]/75 p-3">
                <BuildWhy build={build} extra={props.coachWhy} />
              </div>
            ) : null}

            <div className="rounded-xl bg-[#111318]/75 p-3">
              <AbilityGrid championId={championId} real={isOpggBuild(props.stats) ? props.stats.skills : null} />
            </div>
          </div>

          <div className="rounded-xl bg-[#111318]/80 p-3" aria-label="Runes">
            <h3 className="mb-3 font-display text-[15px] font-semibold text-[#10B981]">Runes</h3>
            <RuneTree build={build} shardSlots={shardSlots} />
            <RuneReasons build={build} stats={props.stats ?? null} pageReason={props.pageReason ?? null} className="mt-4 border-t border-[#2A2F3D] pt-3" />
          </div>
        </div>
      </div>
    </section>
  );
}
