import { Crown, Flame, Loader2, Lock, Medal, Settings2 } from 'lucide-react';
import { useEffect, useState, type KeyboardEvent } from 'react';
import { openPaywall } from '../../coach/paywall';
import { useLcu } from '../../context/LcuContext';
import { useDDragon } from '../../hooks/useDDragon';
import { useLiveGame } from '../../hooks/useLiveGame';
import { cx } from '../../lib/cx';
import { clock } from '../../overlay/widgets/hudKit';
import type { PlayerScout, Position } from '../../scouting/api';
import { POS_LABEL, pct } from '../../scouting/format';
import { useScouting } from '../../scouting/store';
import { openPlayer, parseRiotId } from '../../state/searchNav';
import type { LiveGame } from '../../types/live';
import DdIcon from '../DdIcon';
import { DT } from '../livedraft/ui';
import { BADGE_HINT, badgesFor, predictWinChance, type LiveBadge } from './insights';
import LiveOverlayPanel from './LiveOverlayPanel';
import { useGameExtras, type SeatExtras } from './useGameExtras';

const ALLY = '#3B82F6';
const ENEMY = '#EF4444';
const ACTIVE = new Set(['GameStart', 'InProgress', 'Reconnect']);

const APEX = new Set(['MASTER', 'GRANDMASTER', 'CHALLENGER']);
const titleCase = (s: string) => s.charAt(0) + s.slice(1).toLowerCase();
const CDRAGON = 'https://raw.communitydragon.org/latest/plugins';
const crestUrl = (tier: string | null) =>
  tier ? `${CDRAGON}/rcp-fe-lol-shared-components/global/default/${tier.toLowerCase()}.png` : `${CDRAGON}/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/unranked.png`;

const BADGE_STYLE: Record<LiveBadge, { cls: string; Icon: typeof Crown }> = {
  'ONE-TRICK': { cls: 'border-[#7B5CFA]/50 bg-[#7B5CFA]/15 text-[#34D399]', Icon: Crown },
  'HOT STREAK': { cls: 'border-[#F97316]/50 bg-[#F97316]/15 text-[#FDBA74]', Icon: Flame },
  VETERAN: { cls: 'border-[#A78BFA]/50 bg-[#A78BFA]/15 text-[#C4B5FD]', Icon: Medal },
};

const fmtMastery = (n: number | null) => (n == null ? '–' : n >= 1_000_000 ? `${(n / 1_000_000).toFixed(2)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

/** Without a scouting report: the players of the running match (Live Client), champion data only. */
function fromLive(game: LiveGame | null, dd: ReturnType<typeof useDDragon>): { ally: PlayerScout[]; enemy: PlayerScout[] } {
  if (!game) return { ally: [], enemy: [] };
  const mine = game.active?.team ?? game.players.find((p) => p.isActive)?.team ?? 'ORDER';
  const toScout = (p: LiveGame['players'][number]): PlayerScout => {
    const champ = (p.championId && dd.championBySlug(p.championId)) || dd.allChampions().find((c) => c.name === p.championName);
    const pos = (['TOP', 'JUNGLE', 'MIDDLE', 'BOTTOM', 'UTILITY'] as const).find((x) => x === p.position) ?? null;
    return {
      riot_id: p.riotId || null, team: p.team === mine ? 'ally' : 'enemy', is_me: Boolean(game.active && p.riotId === game.active.riotId), champion: champ?.name ?? p.championName,
      champion_id: champ?.key ?? null, position: pos, position_source: pos ? 'assigned' : null, tier: null, division: null, lp: null, rank: null, wins: null, losses: null,
      winrate: null, hot_streak: false, mastery_points: null, mastery_level: null, champion_games: 0, champion_wins: 0, champion_winrate: null, champion_kda: null,
      recent_games: 0, recent_wins: 0, recent_kda: null, streak: 0, main_role: null, role_share: null, badges: [], threat: 0, gank_profile: null,
    };
  };
  const all = game.players.map(toScout);
  return { ally: all.filter((p) => p.team === 'ally'), enemy: all.filter((p) => p.team === 'enemy') };
}

function WinChanceBar({ ally, enemy }: { ally: PlayerScout[]; enemy: PlayerScout[] }) {
  const w = predictWinChance(ally, enemy);
  const a = Math.round(w.ally * 100);
  const enough = w.known >= 4;
  return (
    <section className={cx('flex flex-col gap-2 rounded-xl border border-[#2A2F3D] px-4 py-3', DT.card)} aria-label="Predicted Win Chance">
      <div className="flex flex-wrap items-center gap-x-3 text-[12.5px] font-semibold">
        <span style={{ color: ALLY }}>Your Team{w.allyRank ? ` · avg ${w.allyRank}` : ''}</span>
        <span className="mx-auto text-ink-muted">Predicted Win Chance</span>
        <span style={{ color: ENEMY }}>{w.enemyRank ? `avg ${w.enemyRank} · ` : ''}Enemy Team</span>
      </div>
      <div className="relative flex h-7 overflow-hidden rounded-lg bg-[#20242E]">
        <div className="flex items-center pl-2.5 text-[12px] font-extrabold text-white transition-all duration-700" style={{ width: `${enough ? a : 50}%`, background: `linear-gradient(90deg, #1D4ED8, ${ALLY})` }}>
          {enough ? `${a}%` : ''}
        </div>
        <div className="flex flex-1 items-center justify-end pr-2.5 text-[12px] font-extrabold text-white" style={{ background: `linear-gradient(90deg, ${ENEMY}, #B91C1C)` }}>
          {enough ? `${100 - a}%` : ''}
        </div>
        {!enough && <span className="absolute inset-0 flex items-center justify-center text-[11px] font-semibold text-white/85">Waiting for player stats…</span>}
      </div>
      <p className="text-[10.5px] text-ink-muted">
        Estimate from both teams’ rank, recent form and experience on their champion ({w.known}/10 players with data). Not a guarantee.
      </p>
    </section>
  );
}

function PlayerRow({ p, enemy, extras }: { p: PlayerScout; enemy: boolean; extras: SeatExtras | undefined }) {
  const dd = useDDragon();
  const champ = p.champion_id ? dd.champion(p.champion_id) : undefined;
  const keystone = extras?.keystoneId ? dd.perk(extras.keystoneId) : undefined;
  const second = extras?.secondaryTreeId ? dd.style(extras.secondaryTreeId) : undefined;
  const spells = (extras?.spells ?? []).slice(0, 2).map((k) => dd.spell(k));
  const [gameName, tag] = (p.riot_id ?? '').split('#');
  const name = gameName || (p.is_me ? 'You' : champ?.name ?? (enemy ? 'Enemy' : 'Ally'));
  const player = p.riot_id && !p.is_me ? parseRiotId(p.riot_id) : null;
  const tier = p.tier ? (APEX.has(p.tier) || !p.division ? titleCase(p.tier) : `${titleCase(p.tier)} ${p.division}`) : 'Unranked';
  const games = (p.wins ?? 0) + (p.losses ?? 0);
  const badges = badgesFor(p);
  const color = enemy ? ENEMY : ALLY;

  return (
    <div
      className={cx(
        'relative grid items-center gap-x-4 gap-y-2 overflow-hidden rounded-xl border py-2.5 pl-4 pr-4',
        'grid-cols-[minmax(0,1fr)_auto] min-[1100px]:grid-cols-[minmax(0,1fr)_150px_110px_130px_90px]',
        DT.card,
        p.is_me ? 'border-[#7B5CFA] shadow-[0_0_14px_rgba(123, 92, 250,0.22)]' : 'border-[#2A2F3D]',
      )}
    >
      <span className="absolute inset-y-0 left-0 w-1" style={{ background: color }} />

      {/* Champion + runes + spells + name + badges */}
      <div className="flex min-w-0 items-center gap-3">
        <div className="relative shrink-0">
          <DdIcon src={champ?.iconUrl} alt={champ?.name ?? 'Champion'} size={50} />
          {keystone?.iconUrl && (
            <img src={keystone.iconUrl} alt={keystone.name} title={`${keystone.name}${second ? ` · ${second.name}` : ''}`} className="absolute -bottom-1 -right-1 h-6 w-6 rounded-full border border-[#2A2F3D] bg-[#111318] p-0.5" />
          )}
        </div>
        <div className="flex shrink-0 flex-col gap-1">
          {[0, 1].map((i) => <DdIcon key={i} src={spells[i]?.iconUrl} alt={spells[i]?.name ?? 'Summoner spell'} size={22} />)}
        </div>
        <div className="min-w-0">
          <p
            className={cx('truncate text-[14px] font-bold text-ink', player && 'cursor-pointer hover:underline')}
            title={p.riot_id ?? name}
            {...(player
              ? { role: 'button', tabIndex: 0, onClick: () => openPlayer(player), onKeyDown: (e: KeyboardEvent) => (e.key === 'Enter' || e.key === ' ') && openPlayer(player) }
              : {})}
          >
            {name}
            {tag && <span className="font-medium text-ink-muted"> #{tag}</span>}
          </p>
          <p className="truncate text-[11.5px] text-ink-muted">
            {champ?.name ?? p.champion ?? 'Champion'}
            {keystone ? ` · ${keystone.name}` : ''}
            {p.position ? ` · ${POS_LABEL[p.position as Position]}` : ''}
          </p>
          {(badges.length > 0 || p.is_me) && (
            <div className="mt-1 flex flex-wrap gap-1">
              {p.is_me && <span className="rounded border border-[#7B5CFA]/50 bg-[#7B5CFA]/15 px-1.5 text-[9.5px] font-extrabold tracking-wide text-[#34D399]">YOU</span>}
              {badges.map((b) => {
                const { cls, Icon } = BADGE_STYLE[b];
                return (
                  <span key={b} title={BADGE_HINT[b]} className={cx('flex cursor-help items-center gap-1 rounded border px-1.5 text-[9.5px] font-extrabold tracking-wide', cls)}>
                    <Icon size={10} strokeWidth={2.6} /> {b}
                  </span>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Rank */}
      <div className="flex items-center gap-2 justify-self-end min-[1100px]:justify-self-start">
        <img src={crestUrl(p.tier)} alt="" aria-hidden width={30} height={30} draggable={false} loading="lazy" className="h-[30px] w-[30px] object-contain" onError={(e) => (e.currentTarget.style.visibility = 'hidden')} />
        <div className="leading-tight">
          <p className="text-[12.5px] font-semibold text-ink">{tier}</p>
          <p className="num text-[11px] text-ink-muted">{p.lp != null && p.tier ? `${p.lp} LP` : '–'}</p>
        </div>
      </div>

      {/* Season record */}
      <div className="hidden text-center leading-tight min-[1100px]:block">
        <p className={cx('num text-[12.5px] font-semibold', (p.winrate ?? 0.5) >= 0.5 ? 'text-status-success-text' : 'text-status-danger-text')}>{p.winrate != null ? `${pct(p.winrate)} WR` : '–'}</p>
        <p className="num text-[11px] text-ink-muted">{games ? `${games} games` : 'no ranked games'}</p>
      </div>

      {/* Champion experience */}
      <div className="hidden text-center leading-tight min-[1100px]:block" title="Win rate · games · KDA on this champion (recent ranked)">
        <p className={cx('num text-[12.5px] font-semibold', (p.champion_winrate ?? 0.5) >= 0.5 ? 'text-[#34D399]' : 'text-status-danger-text')}>
          {p.champion_games > 0 ? `${pct(p.champion_winrate)} · ${p.champion_games}G` : 'First game'}
        </p>
        <p className="num text-[11px] text-ink-muted">{p.champion_kda != null ? `${p.champion_kda.toFixed(2)} KDA` : '–'}</p>
      </div>

      {/* Mastery */}
      <div className="hidden text-right leading-tight min-[1100px]:block">
        <p className="num text-[12.5px] font-semibold text-ink">{fmtMastery(p.mastery_points)}</p>
        <p className="text-[11px] text-ink-muted">{p.mastery_level != null ? `mastery M${p.mastery_level}` : 'mastery'}</p>
      </div>
    </div>
  );
}

type Sub = 'loading' | 'overlay';

/**
 * League > Live Game (v2.2.0): loading screen with the Predicted Win Chance bar and all 10 players
 * (Data Dragon champion / rune / spell icons, rank, season record, champion experience and
 * automatic ONE-TRICK / HOT STREAK / VETERAN badges from their real stats), and the In-Game
 * Overlay view. Data: the scouting report (League client / RiftSense backend) and the Live Client API.
 */
export default function LiveGameTab({ onOpenOverlaySettings }: { onOpenOverlaySettings: () => void }) {
  const lcu = useLcu();
  const dd = useDDragon();
  const { game } = useLiveGame();
  const s = useScouting();
  const extras = useGameExtras(lcu.gameflow, game, dd);
  const [sub, setSub] = useState<Sub>(() => {
    try {
      return localStorage.getItem('riftsense:live-sub') === 'overlay' ? 'overlay' : 'loading';
    } catch {
      return 'loading';
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('riftsense:live-sub', sub);
    } catch {
      /* ignore */
    }
  }, [sub]);

  const inGame = ACTIVE.has(lcu.gameflow) || Boolean(game);
  const r = s.report;
  const live = fromLive(game, dd);
  const ally = r?.my_team.length ? r.my_team : live.ally;
  const enemy = r?.enemy_team.length ? r.enemy_team : live.enemy;
  const busy = s.status === 'loading' || s.status === 'waiting';

  return (
    <div className="flex flex-col gap-4">
      {/* Header */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 font-display text-[20px] font-bold text-ink">
            <span className={cx('h-2.5 w-2.5 rounded-full', inGame ? 'animate-pulse bg-[#EF4444]' : 'bg-[#475569]')} />
            Live Game
            {extras.queue && <span className="font-semibold text-ink-muted">· {extras.queue}</span>}
          </h2>
          <p className="text-[12px] text-ink-muted">
            {game ? (
              <>
                Summoner’s Rift · in game for <span className="num font-semibold text-ink-body">{clock(game.gameTime)}</span>
              </>
            ) : inGame ? (
              'Loading screen'
            ) : (
              'No match running. This screen fills by itself when the loading screen starts.'
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenOverlaySettings}
          className="ml-auto flex items-center gap-1.5 rounded-lg border border-[#2A2F3D] bg-[#181B22] px-3.5 py-2 text-[12.5px] font-semibold text-ink transition hover:border-[#7B5CFA]/60"
        >
          <Settings2 size={14} className="text-[#7B5CFA]" /> Overlay Settings
        </button>
      </div>

      {/* Sub tabs */}
      <div className="flex gap-5 border-b border-[#2A2F3D]" role="tablist">
        {(
          [
            ['loading', 'Loading Screen'],
            ['overlay', 'In-Game Overlay'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={sub === id}
            onClick={() => setSub(id)}
            className={cx('-mb-px border-b-2 pb-2 text-[13px] font-semibold transition', sub === id ? 'border-[#7B5CFA] text-ink' : 'border-transparent text-ink-muted hover:text-ink')}
          >
            {label}
          </button>
        ))}
      </div>

      {sub === 'overlay' ? (
        <LiveOverlayPanel live={game} onOpenSettings={onOpenOverlaySettings} />
      ) : (
        <>
          {(s.status === 'locked' || s.status === 'signed-out') && (
            <div className={cx('flex flex-wrap items-center gap-2 rounded-xl border border-[#2A2F3D] px-4 py-2.5 text-[12px] text-ink-muted', DT.card)}>
              <Lock size={13} />
              {s.status === 'signed-out' ? 'Sign in to RiftSense to see rank and stats of all 10 players.' : 'Stats of all 10 players are part of the Standard plan.'}
              <button type="button" onClick={() => void openPaywall('scouting')} className="ml-auto rounded-md bg-[#7B5CFA] px-2.5 py-1 text-[11.5px] font-bold text-[#04130D] transition hover:brightness-110">
                {s.status === 'signed-out' ? 'Sign in' : 'Unlock'}
              </button>
            </div>
          )}

          {ally.length + enemy.length === 0 ? (
            <div className={cx('flex min-h-[220px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[#2A2F3D] text-center text-[12.5px] text-ink-muted', DT.card)}>
              {busy && <Loader2 size={18} className="animate-spin" />}
              <p className="font-semibold text-ink-body">{busy ? 'Loading player stats…' : 'Waiting for a match'}</p>
              <p className="max-w-[460px]">When champion select ends, RiftSense opens this screen with the win chance and all 10 players. The overlay draws on the loading screen too.</p>
            </div>
          ) : (
            <>
              <WinChanceBar ally={ally} enemy={enemy} />
              {(
                [
                  ['Your Team', ally, false],
                  ['Enemy Team', enemy, true],
                ] as const
              ).map(([title, list, isEnemy]) => (
                <section key={title} className="flex flex-col gap-1.5" aria-label={title}>
                  <p className="flex items-center gap-2 text-[13px] font-bold" style={{ color: isEnemy ? ENEMY : ALLY }}>
                    {title}
                    {busy && <Loader2 size={12} className="animate-spin text-ink-muted" />}
                  </p>
                  {list.map((p, i) => (
                    <PlayerRow key={`${p.riot_id ?? p.champion_id ?? 'x'}-${i}`} p={p} enemy={isEnemy} extras={p.champion_id ? extras.byChampion.get(p.champion_id) : undefined} />
                  ))}
                </section>
              ))}
            </>
          )}
        </>
      )}
    </div>
  );
}
