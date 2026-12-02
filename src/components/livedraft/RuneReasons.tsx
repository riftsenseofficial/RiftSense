import { useDDragon } from '../../hooks/useDDragon';
import { useLang } from '../../i18n';
import { RUNE_WHY, SHARD_WHY, TREE_WHY, runeUsage } from '../../engine/runeReasons';
import type { BuildStats } from '../../services/metaApi';
import type { Build } from '../../types/build';
import { cx } from '../../lib/cx';
import DdIcon from '../DdIcon';

const strip = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const SHARD_ROW = ['Offense', 'Flex', 'Defense'];

/**
 * "Why these runes": one line per rune of the page (keystone, 3 primary runes, secondary tree and
 * its 2 runes, 3 stat shards) with the reason it is taken and, when the champion has real rune
 * data, how many of its high-elo games run it and their win rate.
 */
export default function RuneReasons({
  build,
  stats,
  pageReason,
  className,
}: {
  build: Build;
  stats: BuildStats | null;
  /** Why this page vs the enemy team (burst / poke / tanks...), one line above the per-rune list. */
  pageReason?: { en: string; sr: string } | null;
  className?: string;
}) {
  const dd = useDDragon();
  const lang = useLang();
  const usage = runeUsage(stats);
  const perks = build.runes.selectedPerkIds;
  const text = (t: { en: string; sr: string } | undefined, fallback: string) => (t ? (lang === 'sr' ? t.sr : t.en) : fallback);
  const stat = (key: string) => {
    const u = usage.get(key);
    if (!u) return null;
    return (
      <span className="num shrink-0 text-[10.5px] font-semibold text-[#34D399]">
        {Math.round(u.share * 100)}%{u.winRate != null ? ` · ${(u.winRate * 100).toFixed(1)}% WR` : ''}
      </span>
    );
  };

  const rows: { key: string; icon?: string; label: string; name: string; why: string; usageKey: string }[] = [];
  perks.slice(0, 4).forEach((id, i) =>
    rows.push({ key: `p${i}`, icon: dd.perkIcon(id), label: i === 0 ? 'Keystone' : `Primary ${i}`, name: dd.perkName(id), why: text(RUNE_WHY[id], strip(dd.perk(id)?.shortDesc ?? '')), usageKey: String(id) }),
  );
  const sub = dd.style(build.runes.subStyleId);
  rows.push({ key: 'sub', icon: sub?.iconUrl, label: 'Secondary tree', name: sub?.name ?? '', why: text(TREE_WHY[build.runes.subStyleId], ''), usageKey: `sub:${build.runes.subStyleId}` });
  perks.slice(4, 6).forEach((id, i) =>
    rows.push({ key: `s${i}`, icon: dd.perkIcon(id), label: `Secondary ${i + 1}`, name: dd.perkName(id), why: text(RUNE_WHY[id], strip(dd.perk(id)?.shortDesc ?? '')), usageKey: String(id) }),
  );
  perks.slice(6, 9).forEach((id, i) =>
    rows.push({ key: `f${i}`, icon: dd.perkIcon(id), label: `Shard · ${SHARD_ROW[i]}`, name: dd.perkName(id), why: text(SHARD_WHY[id], ''), usageKey: `${i}:${id}` }),
  );

  return (
    <div className={cx('flex flex-col gap-1.5', className)} aria-label="Why these runes">
      <p className="text-[12px] font-semibold text-ink-body">Why these runes</p>
      {pageReason && <p className="text-[11.5px] leading-snug text-ink-body" data-no-i18n>{lang === 'sr' ? pageReason.sr : pageReason.en}</p>}
      <ul className="flex flex-col gap-1.5">
        {rows.map((r) => (
          <li key={r.key} className="flex items-start gap-2.5 rounded-lg bg-[#181B22] px-2.5 py-2">
            <DdIcon src={r.icon} alt={r.name} size={26} rounded="full" />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-[10.5px] font-semibold uppercase tracking-wide text-ink-muted">{r.label}</span>
                <span className="text-[12.5px] font-bold text-ink" data-no-i18n>{r.name}</span>
                {stat(r.usageKey)}
              </span>
              {r.why && <span className="block text-[11.5px] leading-snug text-ink-body" data-no-i18n>{r.why}</span>}
            </span>
          </li>
        ))}
      </ul>
      {usage.size > 0 && <p className="text-[10.5px] text-ink-muted">% = share of this champion’s real games in this role whose rune page has it, and their win rate.</p>}
    </div>
  );
}
