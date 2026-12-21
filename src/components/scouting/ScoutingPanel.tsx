import type { ComponentType, KeyboardEvent } from 'react';
import { AlertTriangle, Crosshair, Crown, Flame, Link2, Loader2, Lock, Shield, Sparkles, Sprout, Star, Swords, TrendingDown, Users } from 'lucide-react';
import { openPaywall } from '../../coach/paywall';
import { profileOf } from '../../engine/draftEngine';
import { useDDragon } from '../../hooks/useDDragon';
import { cx } from '../../lib/cx';
import type { AdviceLine, PlayerScout, Position, ScoutBadge } from '../../scouting/api';
import { ADVICE_LABEL, POS_LABEL, pct } from '../../scouting/format';
import { useScouting } from '../../scouting/store';
import { openPlayer, parseRiotId } from '../../state/searchNav';
import DdIcon from '../DdIcon';
import { DamageBar } from '../livedraft/bits';
import { DT } from '../livedraft/ui';

type IconT = ComponentType<{ size?: number; className?: string; strokeWidth?: number }>;

const ADVICE_ICON: Record<AdviceLine['kind'], IconT> = { lane: Swords, jungle: Crosshair, watch: AlertTriangle, weak_link: Shield, ally: Users };
const BADGE_ICON: Partial<Record<ScoutBadge['id'], IconT>> = { otp: Crown, win_streak: Flame, tilt: TrendingDown, carry: Star, first_time: Sprout, premade: Link2 };

/** Tag icon color: for enemies a "threat" is bad news (red), for allies good news (green). */
function toneColor(b: ScoutBadge, enemy: boolean): string {
  if (b.id === 'premade') return 'text-[#C4B5FD]';
  if (b.tone === 'info') return 'text-ink-muted';
  const good = enemy ? b.tone === 'weak' : b.tone === 'threat';
  return good ? 'text-status-success-text' : enemy ? 'text-status-danger-text' : 'text-status-warning-text';
}

const APEX = new Set(['MASTER', 'GRANDMASTER', 'CHALLENGER']);
const titleCase = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();
/** Rank emblem from CommunityDragon (the client's own tier art); unranked gets the small grey crest. */
const CDRAGON = 'https://raw.communitydragon.org/latest/plugins';
const crestUrl = (tier: string | null) =>
  tier ? `${CDRAGON}/rcp-fe-lol-shared-components/global/default/${tier.toLowerCase()}.png` : `${CDRAGON}/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/unranked.png`;

type RoleFit = 'main' | 'off' | 'autofill';
const ROLE_FIT: Record<RoleFit, { label: string; cls: string }> = {
  main: { label: 'MAIN ROLE', cls: 'border-[#7B5CFA]/50 bg-[#7B5CFA]/15 text-[#34D399]' },
  off: { label: 'OFF ROLE', cls: 'border-[#EAB308]/50 bg-[#EAB308]/15 text-[#FDE047]' },
  autofill: { label: 'AUTOFILL', cls: 'border-[#F97316]/50 bg-[#F97316]/15 text-[#FDBA74]' },
};
function roleFit(p: PlayerScout): RoleFit | null {
  if (p.badges.some((b) => b.id === 'autofill')) return 'autofill';
  if (!p.main_role || !p.position) return null;
  return p.main_role === p.position ? 'main' : 'off';
}

/** A note from the scouting report, attached to the card it is about. */
interface Note {
  line: AdviceLine;
}

/**
 * Which card a tactical note belongs to: the named target when the note has one, otherwise the
 * enemy laner (lane), the enemy jungler (jungle), the biggest / weakest enemy (watch / weak link),
 * and your own card for anything left.
 */
function attachNotes(lines: AdviceLine[], ally: PlayerScout[], enemy: PlayerScout[]): Map<PlayerScout, Note[]> {
  const out = new Map<PlayerScout, Note[]>();
  const me = ally.find((p) => p.is_me) ?? ally[0];
  const add = (p: PlayerScout | undefined, line: AdviceLine) => {
    const target = p ?? me;
    if (!target) return;
    out.set(target, [...(out.get(target) ?? []), { line }]);
  };
  const norm = (s: string | null | undefined) => (s ?? '').toLowerCase().split('#')[0]!.trim();
  for (const line of lines) {
    const pool = line.kind === 'ally' ? ally : enemy;
    const t = norm(line.target);
    const named = t ? [...pool, ...ally, ...enemy].find((p) => norm(p.champion) === t || norm(p.riot_id) === t) : undefined;
    if (named) {
      add(named, line);
      continue;
    }
    if (line.kind === 'lane') add(enemy.find((p) => p.position && p.position === me?.position), line);
    else if (line.kind === 'jungle') add(enemy.find((p) => p.position === 'JUNGLE'), line);
    else if (line.kind === 'watch') add([...enemy].sort((a, b) => b.threat - a.threat)[0], line);
    else if (line.kind === 'weak_link') add([...enemy].sort((a, b) => a.threat - b.threat)[0], line);
    else add(me, line);
  }
  return out;
}

function PlayerCard({ p, enemy, index, notes }: { p: PlayerScout; enemy: boolean; index: number; notes: Note[] }) {
  const dd = useDDragon();
  const champ = p.champion_id ? dd.champion(p.champion_id) : undefined;
  const dmg = p.champion_id ? profileOf(dd, p.champion_id)?.dmg : undefined;
  const fit = roleFit(p);
  const name = p.riot_id ? p.riot_id.split('#')[0] : p.is_me ? 'Ti' : `${enemy ? 'Enemy' : 'Ally'} ${index + 1}`;
  // Name#Tag known: clicking the name opens that player's profile (match history, rank, mains).
  const player = p.riot_id && !p.is_me ? parseRiotId(p.riot_id) : null;
  const tier = p.tier ? (APEX.has(p.tier) || !p.division ? titleCase(p.tier) : `${titleCase(p.tier)} ${p.division}`) : 'Unranked';
  const hasRecord = p.wins != null && p.losses != null;
  const art = champ ? `https://ddragon.leagueoflegends.com/cdn/img/champion/loading/${champ.id}_0.jpg` : null;
  const badges = p.badges.filter((b) => b.id !== 'autofill' && BADGE_ICON[b.id]);

  return (
    <div
      className={cx(
        'relative flex min-w-0 flex-col items-center gap-1 overflow-hidden rounded-xl px-2 pb-2 pt-2 text-center',
        DT.card,
        p.is_me ? 'border-2 border-[#7B5CFA] shadow-[0_0_14px_rgba(123, 92, 250,0.25)]' : 'border border-[#2A2F3D]',
      )}
    >
      {art && <img src={art} alt="" aria-hidden draggable={false} loading="lazy" className="pointer-events-none absolute inset-0 h-full w-full object-cover object-top opacity-[0.32]" onError={(e) => (e.currentTarget.style.display = 'none')} />}
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#181B22]/30 via-[#181B22]/55 to-[#181B22]" />

      {/* Tags + tactical notes: small icons, details on hover */}
      {(badges.length > 0 || notes.length > 0) && (
        <div className="absolute right-1.5 top-1.5 z-10 flex flex-col gap-1">
          {notes.map(({ line }, i) => {
            const Icon = ADVICE_ICON[line.kind] ?? Sparkles;
            return (
              <span key={`n-${i}`} title={`${ADVICE_LABEL[line.kind] ?? line.kind} · ${line.title}\n${line.text}`} className="flex h-5 w-5 cursor-help items-center justify-center rounded-md bg-[#7B5CFA]/15 text-[#34D399] ring-1 ring-[#7B5CFA]/40">
                <Icon size={11} strokeWidth={2.4} />
              </span>
            );
          })}
        </div>
      )}
      {badges.length > 0 && (
        <div className="absolute left-1.5 top-1.5 z-10 flex flex-col gap-1">
          {badges.map((b) => {
            const Icon = BADGE_ICON[b.id]!;
            return (
              <span key={b.id} title={b.label} className={cx('flex h-5 w-5 cursor-help items-center justify-center rounded-md bg-[#20242E]/90 ring-1 ring-white/10', toneColor(b, enemy))}>
                <Icon size={11} strokeWidth={2.4} />
              </span>
            );
          })}
        </div>
      )}

      <div className="relative z-[1] flex w-full min-w-0 flex-col items-center gap-1">
        {/* Rank */}
        <img src={crestUrl(p.tier)} alt="" aria-hidden width={26} height={26} draggable={false} loading="lazy" className="h-[26px] w-[26px] object-contain" onError={(e) => (e.currentTarget.style.visibility = 'hidden')} />
        <p className="w-full truncate text-[11.5px] font-semibold leading-tight text-ink">
          {tier}
          {p.lp != null && p.tier && <span className="num font-medium text-ink-muted"> · {p.lp} LP</span>}
        </p>
        <p className="num text-[10.5px] leading-tight text-ink-muted" title={hasRecord ? `Winrate ${pct(p.winrate)}` : undefined}>
          {hasRecord ? (
            <>
              <span className="text-status-success-text">{p.wins}W</span> - <span className="text-status-danger-text">{p.losses}L</span>
            </>
          ) : (
            '–'
          )}
        </p>

        {/* Champion */}
        <DdIcon src={champ?.iconUrl} alt={champ?.name ?? 'Champion'} size={44} rounded="full" className={cx('mt-0.5', p.is_me && 'ring-2 ring-[#7B5CFA]')} />
        <p
          className="w-full truncate text-[12.5px] font-bold leading-tight text-ink"
          title={p.riot_id ?? name}
          {...(player
            ? {
                role: 'button',
                tabIndex: 0,
                style: { cursor: 'pointer' },
                onClick: () => openPlayer(player),
                onKeyDown: (e: KeyboardEvent) => (e.key === 'Enter' || e.key === ' ') && openPlayer(player),
              }
            : {})}
        >
          {name}
        </p>
        <p className="w-full truncate text-[10.5px] leading-tight text-ink-muted">{champ?.name ?? p.champion ?? 'Bira šampiona…'}</p>

        {/* Role */}
        <div className="flex max-w-full items-center gap-1">
          {p.position && <span className="text-[10px] font-semibold uppercase text-ink-muted">{POS_LABEL[p.position as Position]}</span>}
          {fit && (
            <span
              className={cx('truncate rounded-full border px-1.5 py-px text-[9px] font-bold tracking-wide', ROLE_FIT[fit].cls)}
              title={p.main_role ? `Main role: ${POS_LABEL[p.main_role]}${p.role_share != null ? ` (${Math.round(p.role_share * 100)}% of games)` : ''}` : undefined}
            >
              {ROLE_FIT[fit].label}
            </span>
          )}
        </div>

        {/* Champion stats */}
        <div className="num flex w-full flex-wrap items-center justify-center gap-x-1.5 text-[10.5px] leading-tight" title="Mastery · winrate · KDA · games on this champion in recent ranked">
          {p.mastery_level != null && <span className="rounded bg-[#20242E] px-1 font-semibold text-[#C4B5FD]">M{p.mastery_level}</span>}
          {p.champion_games > 0 ? (
            <>
              <span className={cx('font-semibold', (p.champion_winrate ?? 0) >= 0.5 ? 'text-status-success-text' : 'text-status-danger-text')}>{pct(p.champion_winrate)}</span>
              {p.champion_kda != null && <span className="text-ink-body">{p.champion_kda.toFixed(1)} KDA</span>}
            </>
          ) : (
            p.champion && <span className="text-ink-muted">{p.recent_games ? 'Prva partija' : '–'}</span>
          )}
        </div>
        {p.champion_games > 0 && <p className="num text-[10px] leading-tight text-ink-muted">{p.champion_games} games</p>}

        {/* Damage split of the champion */}
        <DamageBar split={dmg ?? [0, 0, 0]} className="mt-1 w-full" />
      </div>
    </div>
  );
}

/** A champion-select seat used when the scouting report isn't there (coach off, locked, loading). */
export interface SeatFallback {
  championId: number;
  position: string;
  isMe: boolean;
}

function seatToScout(s: SeatFallback, team: 'ally' | 'enemy'): PlayerScout {
  const pos = (['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'] as const).find((x) => x === s.position) ?? null;
  return {
    riot_id: null, team, is_me: s.isMe, champion: null, champion_id: s.championId || null, position: pos, position_source: pos ? 'assigned' : null,
    tier: null, division: null, lp: null, rank: null, wins: null, losses: null, winrate: null, hot_streak: false,
    mastery_points: null, mastery_level: null, champion_games: 0, champion_wins: 0, champion_winrate: null, champion_kda: null,
    recent_games: 0, recent_wins: 0, recent_kda: null, streak: 0, main_role: null, role_share: null, badges: [], threat: 0, gank_profile: null,
  };
}

/** Always 5 cards per row (empty slots while the lobby fills). */
const five = (list: PlayerScout[]) => [...list.slice(0, 5), ...Array<PlayerScout | null>(Math.max(0, 5 - list.length)).fill(null)];

/**
 * Pre-Game Scouting: a compact 5 x 2 grid of vertical player cards (your team on top, enemies
 * below) with rank, record, role fit, champion mastery / winrate / KDA, the champion's damage
 * split, and the report's tags and tactical notes as small hover icons on the cards they concern.
 * Data comes from the scouting store (see scouting/useScoutingWatcher); without a report the
 * champion-select seats are shown with champion data only.
 */
export default function ScoutingPanel({ fallback }: { fallback?: { ally: SeatFallback[]; enemy: SeatFallback[] } | null }) {
  const s = useScouting();
  const r = s.report;
  const ally = r ? r.my_team : (fallback?.ally ?? []).map((x) => seatToScout(x, 'ally'));
  const enemy = r ? r.enemy_team : (fallback?.enemy ?? []).map((x) => seatToScout(x, 'enemy'));
  if (s.status === 'idle' && !fallback) return null;
  if (!ally.length && !enemy.length && s.status === 'idle') return null;

  const notes = attachNotes(r?.advice ?? [], ally, enemy);
  const busy = s.status === 'loading' || s.status === 'waiting';
  const statusText = r
    ? `${r.phase === 'champ_select' ? 'Champion select' : 'Loading ekran'}${r.partial ? ' · dio podataka nedostaje' : ''}`
    : s.status === 'offline'
      ? 'League klijent trenutno ne odgovara.'
      : s.status === 'error'
        ? 'League klijent još ne daje podatke o igračima.'
        : s.status === 'waiting'
          ? 'Čekam da League klijent prijavi sve igrače…'
          : s.status === 'loading'
            ? 'Učitavam statistike igrača…'
            : '';

  const row = (list: PlayerScout[], isEnemy: boolean) => (
    <div className="grid grid-cols-5 gap-1.5">
      {five(list).map((p, i) =>
        p ? (
          <PlayerCard key={`${p.riot_id ?? p.champion_id ?? 'x'}-${i}`} p={p} enemy={isEnemy} index={i} notes={notes.get(p) ?? []} />
        ) : (
          <div key={`empty-${i}`} className={cx('flex min-h-[120px] items-center justify-center rounded-xl text-[11px] text-ink-muted', DT.card, 'border border-dashed border-[#2A2F3D]')}>
            {isEnemy ? `Enemy ${i + 1}` : `Ally ${i + 1}`}
          </div>
        ),
      )}
    </div>
  );

  return (
    <section className="flex flex-col gap-1.5" aria-label="Pre-Game Scouting">
      <div className="flex min-h-[20px] flex-wrap items-center gap-2 text-[11.5px]">
        <span className="font-display text-[13px] font-semibold text-[#7B5CFA]">Pre-Game Scouting</span>
        {statusText && <span className="text-ink-muted">{statusText}</span>}
        {busy && <Loader2 size={12} className="animate-spin text-ink-muted" />}
        {(s.status === 'locked' || s.status === 'signed-out') && (
          <span className="ml-auto flex items-center gap-2 text-ink-muted">
            <Lock size={12} />
            {s.status === 'signed-out' ? 'Prijavi se na RiftSense Coach da vidiš statistike svih 10 igrača.' : 'Scouting svih 10 igrača je dio Standard paketa.'}
            <button type="button" onClick={() => void openPaywall('scouting')} className="rounded-md bg-[#7B5CFA] px-2 py-0.5 text-[11px] font-bold text-[#04130D] transition hover:brightness-110">
              {s.status === 'signed-out' ? 'Prijava' : 'Otključaj'}
            </button>
          </span>
        )}
      </div>
      <p className="text-[10.5px] font-semibold uppercase tracking-wide text-[#7B5CFA]">Tvoj tim</p>
      {row(ally, false)}
      <p className="text-[10.5px] font-semibold uppercase tracking-wide text-status-danger-text">Protivnici</p>
      {row(enemy, true)}
      {s.status === 'error' && !r && (
        <p className="flex items-center gap-1.5 text-[11px] text-ink-muted"><AlertTriangle size={12} /> Statistike igrača stižu čim ih League klijent da.</p>
      )}
    </section>
  );
}
