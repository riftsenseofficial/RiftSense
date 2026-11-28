import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, Download, Loader2 } from 'lucide-react';
import DdIcon from '../DdIcon';
import { RoleChips, SectionTitle, TierPill } from './ui';
import { ROLE_UI, realSkillPlan, rolesOf, skillPlan, standardBuild, strongAgainst, weakAgainst } from '../../engine/championGuide';
import { realBuild } from '../../engine/buildPresets';
import RuneReasons from '../livedraft/RuneReasons';
import type { Role } from '../../engine/types';
import { useDDragon } from '../../hooks/useDDragon';
import { useLcuImport } from '../../hooks/useLcuImport';
import { useShardOptions } from '../../hooks/useShardOptions';
import { getChampionDetail, passiveIconUrl, spellIconUrl } from '../../services/ddragon';
import type { DdChampionDetail } from '../../types/ddragon';
import { isOpggBuild, useBuildStats, type MetaRow } from '../../services/metaApi';
import { cx } from '../../lib/cx';

interface Props {
  slug: string;
  /** Role to open on (from the Tier List row). Defaults to the champion's main role. */
  role?: Role | null;
  /** Meta numbers for this champion, per role, when the caller has them. */
  meta?: MetaRow[];
  metaLabel?: string;
  onBack: () => void;
  onOpenChampion?: (slug: string, role?: Role) => void;
}

const SKILL_COLOR: Record<string, string> = { Q: 'bg-brand-primary', W: 'bg-status-success', E: 'bg-[#F59E0B]', R: 'bg-[#A855F7]' };

function ItemRow({ label, ids }: { label: string; ids: number[] | undefined }) {
  const dd = useDDragon();
  if (!ids || ids.length === 0) return null;
  return (
    <div className="flex items-start gap-3">
      <span className="w-[88px] shrink-0 pt-2 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">{label}</span>
      <ul className="flex flex-wrap gap-2">
        {ids.map((id, i) => {
          const it = dd.item(id);
          return (
            <li key={`${id}-${i}`} className="flex w-[64px] flex-col items-center gap-1">
              <DdIcon src={it?.iconUrl} alt={it?.name ?? `Item ${id}`} size={40} />
              <span className="line-clamp-2 text-center text-[10px] leading-tight text-ink-muted">{it?.name ?? `Item ${id}`}</span>
              {it && it.gold > 0 && <span className="num text-[10px] font-semibold text-[#FBBF24]">{it.gold}g</span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ChampStrip({ slugs, onOpen }: { slugs: string[]; onOpen?: (slug: string) => void }) {
  const dd = useDDragon();
  const shown = slugs.map((s) => dd.championBySlug(s)).filter((c): c is NonNullable<typeof c> => Boolean(c)).slice(0, 6);
  if (!shown.length) return <p className="text-[12px] text-ink-muted">No curated entries yet.</p>;
  return (
    <ul className="flex flex-wrap gap-2">
      {shown.map((c) => (
        <li key={c.id}>
          <button
            type="button"
            title={c.name}
            onClick={() => onOpen?.(c.id)}
            className="flex flex-col items-center gap-1 rounded-lg p-1 transition hover:bg-white/5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent"
          >
            <DdIcon src={c.iconUrl} alt={c.name} size={40} />
            <span className="max-w-[56px] truncate text-[10px] text-ink-muted">{c.name}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * Full champion page shared by the Tier List and Champions tabs: runes, summoner spells, skill
 * order, items, counters and the "Import Build to Client" button. Every image is an official
 * Data Dragon icon.
 */
export default function ChampionDetail({ slug, role: initialRole, meta, metaLabel, onBack, onOpenChampion }: Props) {
  const dd = useDDragon();
  const shardSlots = useShardOptions();
  const { importBuild, busy, canImport, last } = useLcuImport();
  const champ = dd.championBySlug(slug);

  const roles = useMemo(() => (champ ? rolesOf(champ.id, champ.tags) : []), [champ]);
  const [role, setRole] = useState<Role>(initialRole && roles.includes(initialRole) ? initialRole : (roles[0] ?? 'MIDDLE'));
  useEffect(() => {
    if (initialRole && roles.includes(initialRole)) setRole(initialRole);
  }, [initialRole, roles]);

  const [detail, setDetail] = useState<DdChampionDetail | null>(null);
  useEffect(() => {
    let alive = true;
    setDetail(null);
    void getChampionDetail(slug).then((d) => alive && setDetail(d));
    return () => {
      alive = false;
    };
  }, [slug, dd.version]);

  // Real high-elo data for this champion + role (runes, spells, items, skill order, matchups).
  const stats = useBuildStats(champ?.key ?? null, role);
  const op = isOpggBuild(stats) ? stats : null;
  const standard = useMemo(() => (champ ? standardBuild(champ.key, role, dd, shardSlots) : null), [champ, role, dd, shardSlots]);
  const real = useMemo(() => (champ ? realBuild(champ.key, role, stats, standard, dd) : null), [champ, role, stats, standard, dd]);
  const build = real?.build ?? standard;
  const realPlan = realSkillPlan(op?.skills);
  const plan = useMemo(() => realPlan ?? (champ ? skillPlan(dd, champ.key) : null), [realPlan, champ, dd]);
  // Real lane matchups (enough games only): best = strong against, worst = weak against.
  const matchups = (op?.matchups ?? []).filter((m) => m.games >= Math.max(30, (op?.matchups[0]?.games ?? 0) * 0.05));
  const strongReal = [...matchups].sort((a, b) => b.winRate - a.winRate).slice(0, 6).filter((m) => m.winRate > 0.5);
  const weakReal = [...matchups].sort((a, b) => a.winRate - b.winRate).slice(0, 6).filter((m) => m.winRate < 0.5);
  const stat = meta?.find((m) => m.slug === slug && (m.role === role || m.role === 'ALL'));

  if (!champ) {
    return (
      <div className="rounded-xl border border-line bg-obsidian-card p-6 text-sm text-ink-muted">
        <button type="button" onClick={onBack} className="mb-3 flex items-center gap-1 text-[13px] font-semibold text-brand-soft">
          <ChevronLeft size={16} /> Back
        </button>
        Champion data isn't loaded yet.
      </div>
    );
  }

  const ability = (slot: string) => detail?.abilities.find((a) => a.slot === slot);
  const abilityIcon = (slot: string) => {
    const a = ability(slot);
    if (!a || !dd.version) return undefined;
    return slot === 'P' ? passiveIconUrl(dd.version, a.icon) : spellIconUrl(dd.version, a.icon);
  };

  const primary = build ? dd.style(build.runes.primaryStyleId) : undefined;
  const secondary = build ? dd.style(build.runes.subStyleId) : undefined;
  const perks = build?.runes.selectedPerkIds ?? [];

  return (
    <div className="flex flex-col gap-5">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-4 rounded-xl border border-line bg-obsidian-card p-4">
        <button
          type="button"
          aria-label="Back to list"
          onClick={onBack}
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-line text-ink-muted transition hover:bg-brand-primary/15 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent"
        >
          <ChevronLeft size={18} />
        </button>
        <DdIcon src={champ.iconUrl} alt={champ.name} size={64} className="ring-2 ring-brand-active shadow-glow-accent" />
        <div className="min-w-0">
          <h2 className="font-display text-xl font-bold">{champ.name}</h2>
          <p className="text-[12.5px] capitalize text-ink-muted">
            {champ.title} · {champ.tags.join(' / ')}
          </p>
        </div>
        <RoleChips value={role} onChange={(r) => r && setRole(r)} available={roles} />
        {stat && (
          <div className="flex items-center gap-4">
            <TierPill tier={stat.tier} size="lg" />
            <div className="text-[12px]">
              <p className="num font-semibold">{stat.winRate.toFixed(1)}% <span className="font-normal text-ink-muted">win</span></p>
              <p className="num text-ink-muted">{stat.pickRate.toFixed(1)}% pick · {stat.banRate.toFixed(1)}% ban</p>
            </div>
            {metaLabel && <span className="pill border border-line bg-obsidian-raised text-ink-muted">{metaLabel}</span>}
          </div>
        )}
        <div className="ml-auto flex flex-col items-end gap-1">
          <button
            type="button"
            disabled={!build || !canImport || busy}
            title={canImport ? `Import runes + item set for ${champ.name} ${ROLE_UI[role]}` : 'Start the League client first'}
            onClick={() => build && void importBuild(build)}
            className="flex h-10 items-center gap-2 rounded-lg bg-brand-primary px-5 text-[13px] font-semibold text-white transition hover:brightness-110 disabled:pointer-events-none disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-accent"
          >
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />}
            Import Build to Client
          </button>
          {last && <p className={cx('text-[11.5px]', last.ok ? 'text-status-success-text' : 'text-status-danger-text')}>{last.message}</p>}
        </div>
      </div>

      {!build ? (
        <div className="rounded-xl border border-line bg-obsidian-card p-6 text-sm text-ink-muted">Build data for {champ.name} isn't available.</div>
      ) : (
        <div className="grid grid-cols-1 items-start gap-5 min-[1150px]:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          {/* Left: runes + spells + skills */}
          <div className="flex flex-col gap-5">
            <section className="rounded-xl border border-line bg-obsidian-card p-4" aria-label="Recommended runes">
              <SectionTitle hint={real ? 'most played in real games' : 'archetype template'}>Recommended runes</SectionTitle>
              {real?.build.note && <p className="-mt-1 mb-3 text-[11.5px] text-ink-muted">{real.build.note}</p>}
              <div className="flex gap-6">
                <div className="flex flex-col items-center gap-2">
                  <div className="flex items-center gap-2 text-[12px] font-semibold">
                    <DdIcon src={primary?.iconUrl} alt={primary?.name ?? 'Primary tree'} size={24} rounded="full" />
                    {primary?.name}
                  </div>
                  <DdIcon src={dd.perkIcon(perks[0])} alt={dd.perkName(perks[0] ?? 0)} size={56} rounded="full" className="ring-2 ring-brand-active" />
                  <div className="flex gap-2">
                    {perks.slice(1, 4).map((id) => (
                      <DdIcon key={id} src={dd.perkIcon(id)} alt={dd.perkName(id)} size={36} rounded="full" />
                    ))}
                  </div>
                </div>
                <div className="flex flex-col items-center gap-2">
                  <div className="flex items-center gap-2 text-[12px] font-semibold">
                    <DdIcon src={secondary?.iconUrl} alt={secondary?.name ?? 'Secondary tree'} size={24} rounded="full" />
                    {secondary?.name}
                  </div>
                  <div className="flex gap-2 pt-2">
                    {perks.slice(4, 6).map((id) => (
                      <DdIcon key={id} src={dd.perkIcon(id)} alt={dd.perkName(id)} size={36} rounded="full" />
                    ))}
                  </div>
                  <div className="mt-2 flex gap-1.5" aria-label="Stat shards">
                    {perks.slice(6, 9).map((id, i) => (
                      <DdIcon key={`${id}-${i}`} src={dd.perkIcon(id)} alt={dd.perkName(id)} size={26} rounded="full" />
                    ))}
                  </div>
                </div>
              </div>
              <p className="mt-3 text-[11.5px] text-ink-muted">
                {perks.slice(0, 6).map((id) => dd.perkName(id)).join(' · ')}
              </p>
              <RuneReasons build={build} stats={stats} className="mt-4 border-t border-line pt-3" />
            </section>

            <section className="rounded-xl border border-line bg-obsidian-card p-4" aria-label="Summoner spells">
              <SectionTitle>Summoner spells</SectionTitle>
              <div className="flex gap-3">
                {build.spells.map((id) => (
                  <div key={id} className="flex items-center gap-2.5">
                    <DdIcon src={dd.spell(id)?.iconUrl} alt={dd.spell(id)?.name ?? `Spell ${id}`} size={40} />
                    <span className="text-[12.5px] font-semibold">{dd.spell(id)?.name}</span>
                  </div>
                ))}
              </div>
              <p className="mt-2 text-[11px] text-ink-muted">Spells are applied by the import during champion select only.</p>
            </section>

            {plan && (
              <section className="rounded-xl border border-line bg-obsidian-card p-4" aria-label="Skill order">
                <SectionTitle hint={realPlan ? 'most played in real games' : plan.curated ? 'max priority' : 'typical for this archetype'}>Skill order</SectionTitle>
                <div className="mb-3 flex items-center gap-2 font-display text-[18px] font-bold">
                  {plan.priority.map((s, i) => (
                    <span key={s} className="flex items-center gap-2">
                      {i > 0 && <span className="text-ink-muted">›</span>}
                      <span className="flex items-center gap-2">
                        <DdIcon src={abilityIcon(s)} alt={ability(s)?.name ?? s} size={34} />
                        <span>{s}</span>
                      </span>
                    </span>
                  ))}
                  <span className="ml-2 text-[12px] font-normal text-ink-muted">R whenever available</span>
                </div>
                <div className="flex flex-wrap gap-1" aria-label="Level-by-level order">
                  {plan.levels.map((s, i) => (
                    <span key={i} className="flex w-[26px] flex-col items-center gap-0.5" title={`Level ${i + 1}: ${s}`}>
                      <span className={cx('flex h-6 w-6 items-center justify-center rounded-md text-[11px] font-extrabold text-white', SKILL_COLOR[s])}>{s}</span>
                      <span className="num text-[9px] text-ink-muted">{i + 1}</span>
                    </span>
                  ))}
                </div>
                <p className="mt-2 text-[11px] text-ink-muted">
                  {realPlan && op?.skills
                    ? `Most played order: ${Math.round(op.skills.pickRate * 100)}% of games, ${(op.skills.winRate * 100).toFixed(1)}% WR (${op.source}).`
                    : 'Level-by-level order is generated from the max priority (R at 6 / 11 / 16). It is community-standard guidance, not computed from match data.'}
                </p>
              </section>
            )}
          </div>

          {/* Right: items + counters */}
          <div className="flex flex-col gap-5">
            <section className="flex flex-col gap-4 rounded-xl border border-line bg-obsidian-card p-4" aria-label="Items">
              <SectionTitle hint={real ? 'most built in real games' : 'filtered against the current patch'}>Core &amp; situational items</SectionTitle>
              <ItemRow label="Starter" ids={build.items.starter} />
              <ItemRow label="Core" ids={build.items.core} />
              <ItemRow label="vs AD" ids={build.items.situational.antiAD} />
              <ItemRow label="vs AP" ids={build.items.situational.antiAP} />
            </section>

            <section className="grid grid-cols-2 gap-4 rounded-xl border border-line bg-obsidian-card p-4" aria-label="Counters">
              <div>
                <SectionTitle>Strong against</SectionTitle>
                <ChampStrip slugs={strongReal.length ? strongReal.map((m) => dd.champion(m.championKey)?.id ?? '') : strongAgainst(slug)} onOpen={(s) => onOpenChampion?.(s)} />
              </div>
              <div>
                <SectionTitle>Weak against</SectionTitle>
                <ChampStrip slugs={weakReal.length ? weakReal.map((m) => dd.champion(m.championKey)?.id ?? '') : weakAgainst(slug)} onOpen={(s) => onOpenChampion?.(s)} />
              </div>
              <p className="col-span-2 text-[11px] text-ink-muted">
                {strongReal.length || weakReal.length ? `Real lane matchups of this role (${op?.source ?? ''}): highest and lowest win rate with enough games.` : 'Counter lists are hand-curated matchups, not statistics.'}
              </p>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
