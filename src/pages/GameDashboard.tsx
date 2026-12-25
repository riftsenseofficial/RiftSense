import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { GAME_META, GameBadge, RsIcon } from '../components/brand/RsIcons';
import { SceneArt, carrySlug, splashUrl } from '../components/brand/SceneArt';
import { useLcu } from '../context/LcuContext';
import { COMPS } from '../data/tftComps';
import { GAME_NAV, openNavItem } from '../flow/gameNav';
import type { RiotLink } from '../flow/flowState';
import type { TftMatch } from '../intelligence/tft';
import { queueName as tftQueueName } from '../intelligence/tft/history';
import { useDDragon } from '../hooks/useDDragon';
import { useMatchHistory } from '../hooks/useMatchHistory';
import { LANE_LABEL, ago, duration, kdaRatio, queueName } from '../lib/matchFormat';
import { formatRank } from '../lib/rank';
import type { GameId, View } from '../types';
import { AGENTS } from '../valorant/catalog/agents';
import { useValAssets } from '../valorant/assets';

/**
 * v3.0 dashboard of the chosen game (the "Overview" entry of the sidebar): Riot account, a hero
 * that opens the game's main tool, four stat tiles, top picks and the latest matches. Numbers
 * come from the League client (rank, match history) or the app's own data; a value the client
 * can't give yet shows a dash instead of a made-up number.
 */

const W = '#2BD99F';
const L = '#FF6B78';
const N = '#9A97B8';

interface Stat {
  label: string;
  value: string;
  sub: string;
  color?: string;
}
interface Top {
  key: string;
  name: string;
  meta: string;
  badge: string;
  tag: string;
  bg: string;
  /** Wide picture of the tile; the game's key art shows until it loads. */
  image?: string;
  focus?: string;
  onOpen?: () => void;
}
interface Row {
  key: string;
  result: string;
  pick: string;
  mode: string;
  score: string;
  color: string;
  icon?: string;
}

const tile = (a: string, b: string) => `linear-gradient(135deg, ${a}, ${b})`;
const TILE_PAIRS: [string, string][] = [['#7B5CFA', '#C86BD8'], ['#3B6BD8', '#C04B8F'], ['#B8462E', '#E8A33C']];

function Panel({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-3.5">
      <div className="flex items-center justify-between">
        <h2 className="m-0 text-[16px] font-bold tracking-[0.04em]">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Nothing to list yet: says what to do, next to a picture of the game. */
function EmptyNote({ game, src, children }: { game: GameId; src?: string; children: ReactNode }) {
  return (
    <div className="relative isolate flex min-h-[148px] items-center overflow-hidden rounded-2xl border border-line bg-obsidian-card px-5 py-6">
      <div aria-hidden className="absolute inset-y-0 right-0 -z-10 w-[46%] [mask-image:linear-gradient(90deg,transparent,#000_45%)]">
        <SceneArt wide game={game} src={src} />
      </div>
      <p className="m-0 max-w-[58%] text-[14px] font-medium leading-normal text-ink-body">{children}</p>
    </div>
  );
}

interface Props {
  game: GameId;
  link: RiotLink | null;
  onNavigate: (view: View) => void;
  /** Change the Riot account linked to this game. */
  onChangeRiot: () => void;
}

/** The saved TFT matches, newest first, of the linked account (loaded in the Post-game Coach). */
function useTftRows(riotId: string | null): TftMatch[] {
  const [rows, setRows] = useState<TftMatch[]>([]);
  useEffect(() => {
    let on = true;
    setRows([]);
    if (!riotId) return;
    void import('../intelligence/app').then(async ({ data }) => {
      const mine = new Set((await data.players()).filter((p) => p.riotId?.toLowerCase() === riotId.toLowerCase()).map((p) => p.playerId));
      const all = (await data.matches(undefined, 'tft')).filter((m): m is TftMatch => m.stats.game === 'tft' && mine.has(m.playerId));
      if (on) setRows(all.sort((a, b) => (b.playedAt ?? 0) - (a.playedAt ?? 0)));
    }).catch((e) => console.warn('[tft dashboard]', e));
    return () => {
      on = false;
    };
  }, [riotId]);
  return rows;
}

export default function GameDashboard({ game, link, onNavigate, onChangeRiot }: Props) {
  const g = GAME_META[game];
  const { status, ranked } = useLcu();
  const dd = useDDragon();
  const history = useMatchHistory(20);
  const valAssets = useValAssets();
  const tftRows = useTftRows(game === 'tft' ? link?.riotId ?? null : null);
  const clientOn = status === 'connected';
  const navKey = game === 'valorant' ? 'valorant' : game === 'tft' ? 'tft' : 'lol';
  const open = (id: string) => {
    const it = GAME_NAV[navKey].find((x) => x.id === id);
    if (it) openNavItem(it, onNavigate);
  };

  const data = useMemo(() => {
    if (game === 'lol') {
      const games = history.matches.filter((m) => !m.remake);
      const wins = games.filter((m) => m.win).length;
      const wr = games.length ? Math.round((wins / games.length) * 100) : null;
      const kda = games.length
        ? (games.reduce((a, m) => a + m.kills + m.assists, 0) / Math.max(1, games.reduce((a, m) => a + m.deaths, 0))).toFixed(1)
        : null;
      const solo = ranked?.soloDuo ?? null;
      const stats: Stat[] = [
        { label: 'Rank', value: solo ? formatRank(solo).split(' • ')[0] : clientOn ? 'Unranked' : '—', sub: solo ? `${solo.leaguePoints} LP` : 'Ranked Solo/Duo' },
        { label: 'Win rate', value: wr == null ? '—' : `${wr}%`, sub: games.length ? `last ${games.length} matches` : 'no matches yet', color: wr == null ? N : wr >= 50 ? W : L },
        { label: 'KDA', value: kda ?? '—', sub: games.length ? `average, ${games.length} matches` : 'no matches yet' },
        { label: 'Matches', value: solo ? String(solo.wins + solo.losses) : String(games.length || '—'), sub: solo ? 'this season, ranked' : 'this season' },
      ];
      const byChamp = new Map<number, { n: number; w: number; lane: string }>();
      for (const m of games) {
        const c = byChamp.get(m.championId) ?? { n: 0, w: 0, lane: m.lane };
        c.n += 1;
        c.w += m.win ? 1 : 0;
        byChamp.set(m.championId, c);
      }
      const top: Top[] = [...byChamp.entries()]
        .sort((a, b) => b[1].n - a[1].n || b[1].w - a[1].w)
        .slice(0, 3)
        .map(([id, c], i) => {
          const champ = dd.champion(id);
          const name = champ?.name ?? dd.championName(id);
          return {
            key: String(id),
            name,
            meta: `${LANE_LABEL[c.lane] || 'Any role'} · ${c.n} ${c.n === 1 ? 'match' : 'matches'}`,
            badge: `${Math.round((c.w / c.n) * 100)}%`,
            tag: 'WR',
            bg: tile(...TILE_PAIRS[i % 3]),
            image: champ ? splashUrl(champ.id) : undefined,
            onOpen: () => open('champions'),
          };
        });
      const rows: Row[] = history.matches.slice(0, 4).map((m) => ({
        key: String(m.gameId),
        result: m.remake ? 'Remake' : m.win ? 'Victory' : 'Defeat',
        pick: `${dd.championName(m.championId)}${LANE_LABEL[m.lane] ? ` · ${LANE_LABEL[m.lane]}` : ''}`,
        mode: `${queueName(m)} · ${duration(m.durationSec)} · ${ago(m.createdAt)}`,
        score: `${m.kills}/${m.deaths}/${m.assists} · ${kdaRatio(m)}`,
        color: m.remake ? N : m.win ? W : L,
        icon: dd.champion(m.championId)?.iconUrl,
      }));
      return {
        stats, top, rows,
        topTitle: 'YOUR BEST CHAMPIONS',
        emptyTop: clientOn ? 'Play a few matches and your most played champions show up here.' : 'Start the League client to see your champions and matches.',
        emptyRows: clientOn ? 'No matches this season yet.' : 'Start the League client to see your latest matches.',
        hero: { kicker: 'LIVE DRAFT', title: 'PICK PHASE? YOU HAVE A PLAN.', text: 'When you enter champion select, RiftSense reads both teams and suggests picks, bans and runes in real time.', cta: 'Open Live draft', go: 'live' },
      };
    }
    if (game === 'tft') {
      const t = ranked?.tft ?? null;
      const played = t ? t.wins + t.losses : null;
      const set = tftRows[0]?.patch.tftSet;
      const season = tftRows.filter((m) => m.game.queueId === 1100 && m.patch.tftSet === set && m.stats.placement !== null);
      const top4 = season.length ? season.filter((m) => m.stats.placement! <= 4).length : null;
      const stats: Stat[] = [
        { label: 'Rank', value: t ? formatRank(t).split(' • ')[0] : clientOn ? 'Unranked' : '—', sub: t ? `${t.leaguePoints} LP` : 'Ranked TFT' },
        // The client counts only first places as wins, so the top four comes from the saved matches.
        { label: 'Top 4', value: top4 !== null ? `${Math.round((top4 / season.length) * 100)}%` : '—', sub: top4 !== null ? `${top4} of ${season.length} saved ranked` : 'from saved ranked matches', color: top4 !== null ? (top4 / season.length >= 0.5 ? W : L) : N },
        { label: 'Games', value: played != null ? String(played) : '—', sub: 'this season, ranked' },
        { label: 'Wins', value: t ? String(t.wins) : '—', sub: 'first places, ranked' },
      ];
      const top: Top[] = [...COMPS]
        .sort((a, b) => a.tier.localeCompare(b.tier))
        .slice(0, 3)
        .map((c, i) => ({
          key: c.id,
          name: c.name,
          meta: c.playstyle,
          badge: `Lvl ${c.level}`,
          tag: 'Example',
          bg: tile(...TILE_PAIRS[i % 3]),
          image: splashUrl(carrySlug(c.units)),
          onOpen: () => open('comps'),
        }));
      return {
        stats, top,
        rows: tftRows.slice(0, 4).map((m): Row => {
          const p = m.stats.placement;
          return {
            key: m.identity.matchId,
            result: p ? `#${p}` : '—',
            pick: m.stats.level ? `Lvl ${m.stats.level}` : '—',
            mode: [tftQueueName(m.game.queueId).en, m.patch.tftSet ? `Set ${m.patch.tftSet}` : null, m.playedAt ? ago(m.playedAt) : null].filter(Boolean).join(' · '),
            score: m.patch.patch ?? '',
            color: p ? (p <= 4 ? W : L) : N,
          };
        }),
        topTitle: 'EXAMPLE COMPS',
        emptyTop: '',
        emptyRows: 'No saved TFT matches yet. Load them in the Post-game Coach.',
        hero: { kicker: 'TFT', title: 'COMPS WITH POSITIONS AND ITEMS.', text: 'Example comps with positioning and items, plus the item calculator, your match review and the training lab.', cta: 'See the comps', go: 'comps' },
      };
    }
    // VALORANT: Riot's VALORANT data needs the production key, so the dashboard links the module.
    const stats: Stat[] = [
      { label: 'Riot ID', value: link?.riotId.split('#')[0] ?? '—', sub: link ? `#${link.riotId.split('#')[1] ?? ''} · ${link.region}` : 'not linked' },
      { label: 'Agents', value: String(AGENTS.length), sub: 'guides and abilities' },
      { label: 'Rank', value: '—', sub: 'in the Player profile' },
      { label: 'Leaderboard', value: link?.region ?? 'EU', sub: 'your region' },
    ];
    const top: Top[] = AGENTS.slice(0, 3).map((a, i) => {
      const art = valAssets.agents[a.id] ?? valAssets.agents[a.name.toLowerCase().replace(/[^a-z0-9]/g, '')];
      return {
        key: a.id,
        name: a.name,
        meta: a.tagline,
        badge: a.role,
        tag: 'Agent',
        bg: tile(a.hue, TILE_PAIRS[i % 3][1]),
        image: art?.portrait,
        focus: '50% 12%',
        onOpen: () => open('agents'),
      };
    });
    return {
      stats, top, rows: [] as Row[],
      topTitle: 'AGENTS',
      emptyTop: '',
      emptyRows: 'Your VALORANT matches show in the Player profile.',
      hero: { kicker: 'MAP STATISTICS', title: 'THE RIGHT AGENT FOR EVERY MAP.', text: 'See every agent by rank and map, then pick the one for your next match.', cta: 'Open statistics', go: 'stats' },
    };
  }, [game, history.matches, tftRows, ranked, clientOn, dd, link, valAssets]); // eslint-disable-line react-hooks/exhaustive-deps

  // LoL: the splash of your most played champion; VALORANT: a map; otherwise the game's key art.
  const heroArt = game === 'lol' ? data.top[0]?.image : game === 'valorant' ? valAssets.maps.ascent?.splash : undefined;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-6 px-8 pb-8 pt-4">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-3">
            <GameBadge game={game} size={40} />
            <div className="flex flex-col">
              <span className="text-[12px] font-bold tracking-[0.12em] text-ink-muted">DASHBOARD</span>
              <span data-no-i18n className="text-[18px] font-extrabold">{g.name}</span>
            </div>
          </div>
          <div className="ml-auto flex items-center gap-2.5 rounded-[10px] border border-line bg-obsidian-card py-[7px] pl-2.5 pr-2">
            <GameBadge game={game} size={28} />
            <span className="flex flex-col">
              <span data-no-i18n className="text-[14px] font-bold">{link?.riotId ?? '—'}</span>
              <span className="text-[12px] font-semibold text-status-success">Riot account linked</span>
            </span>
            <button type="button" onClick={onChangeRiot} className="ml-2 rounded-lg px-2.5 py-1.5 text-[13px] font-semibold text-[#B6A6FF] transition hover:bg-obsidian-raised hover:text-[#D3C9FF]">
              Change
            </button>
          </div>
        </div>

        <section className="relative flex min-h-[248px] shrink-0 items-center overflow-hidden rounded-[22px]" style={{ background: `linear-gradient(120deg, #6C4DF0 0%, #4A33C4 45%, ${g.accent} 100%)` }}>
          <div aria-hidden className="absolute inset-y-0 right-0 w-[52%] [mask-image:linear-gradient(90deg,transparent,#000_35%)]">
            <SceneArt wide game={game} src={heroArt} focus={game === 'valorant' ? '50% 40%' : undefined} />
          </div>
          <div className="relative ml-9 flex w-[min(540px,52%)] py-6 flex-col gap-3">
            <span className="self-start rounded-full bg-[rgba(14,13,25,0.35)] px-[11px] py-[5px] text-[12px] font-bold tracking-[0.12em]">{data.hero.kicker}</span>
            <h1 className="m-0 text-[30px] font-extrabold leading-[1.15]">{data.hero.title}</h1>
            <p className="m-0 text-[14px] leading-normal font-medium text-white">{data.hero.text}</p>
            <button type="button" onClick={() => open(data.hero.go)} className="mt-1 self-start rounded-[9px] bg-white px-5 py-[11px] text-[14px] font-bold text-[#2B1F70] transition hover:bg-[#ECE8FF]">
              {data.hero.cta}
            </button>
          </div>
        </section>

        <div className="grid grid-cols-2 gap-4 min-[1100px]:grid-cols-4">
          {data.stats.map((s) => (
            <div key={s.label} className="flex flex-col gap-1.5 rounded-2xl border border-line bg-obsidian-card px-5 py-[18px]">
              <span className="text-[13px] font-semibold text-ink-muted">{s.label}</span>
              <span data-no-i18n className="num truncate text-[27px] font-extrabold">{s.value}</span>
              <span className="text-[13px] font-semibold" style={{ color: s.color ?? N }}>{s.sub}</span>
            </div>
          ))}
        </div>

        <div className="flex flex-col gap-6 min-[1200px]:flex-row">
          <div className="min-w-0 min-[1200px]:flex-[1.35]">
            <Panel title={data.topTitle}>
              {data.top.length ? (
                <div className="grid grid-cols-3 gap-3.5">
                  {data.top.map((t) => (
                    <button key={t.key} type="button" onClick={t.onOpen} className="overflow-hidden rounded-2xl border border-line bg-obsidian-card text-left transition hover:-translate-y-0.5 hover:border-brand-primary/60">
                      <div className="relative h-36 overflow-hidden" style={{ background: t.bg }}>
                        <SceneArt game={game} src={t.image} focus={t.focus ?? '50% 20%'} cutout={game === 'valorant'} />
                        <span className="absolute left-2.5 top-2.5 rounded-md bg-brand-primary px-2 py-1 text-[12px] font-bold">{t.tag}</span>
                      </div>
                      <div className="flex items-center justify-between gap-2 px-3.5 py-3">
                        <span className="flex min-w-0 flex-col gap-0.5">
                          <span data-no-i18n className="truncate text-[14px] font-bold">{t.name}</span>
                          <span className="truncate text-[12px] text-ink-muted">{t.meta}</span>
                        </span>
                        <span data-no-i18n className="shrink-0 rounded-[7px] bg-brand-primary px-2 py-[5px] text-[13px] font-bold">{t.badge}</span>
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <EmptyNote game={game} src={game === 'lol' ? splashUrl('Lux') : undefined}>{data.emptyTop}</EmptyNote>
              )}
            </Panel>
          </div>
          <div className="min-w-0 min-[1200px]:flex-1">
            <Panel
              title="RECENT MATCHES"
              action={
                <button type="button" onClick={() => open(game === 'lol' ? 'history' : game === 'valorant' ? 'profile' : 'review')} className="text-[14px] font-semibold text-[#B6A6FF] hover:text-[#D3C9FF]">
                  {game === 'lol' ? 'All matches' : game === 'valorant' ? 'Player profile' : 'Post-game Coach'}
                </button>
              }
            >
              {data.rows.length ? (
                <ul className="m-0 flex list-none flex-col gap-2 p-0">
                  {data.rows.map((m) => (
                    <li key={m.key} className="flex items-center gap-3 rounded-xl border border-line bg-obsidian-card px-3.5 py-[9px]">
                      <i className="h-9 w-1 rounded-sm" style={{ background: m.color }} />
                      {m.icon && <img src={m.icon} alt="" draggable={false} className="h-9 w-9 rounded-lg object-cover" />}
                      <span className="w-[72px] text-[13px] font-bold" style={{ color: m.color }}>{m.result}</span>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span data-no-i18n className="truncate text-[14px] font-bold">{m.pick}</span>
                        <span className="truncate text-[12px] text-ink-muted">{m.mode}</span>
                      </span>
                      <span data-no-i18n className="num text-[14px] font-bold">{m.score}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyNote game={game} src={game === 'lol' ? splashUrl('Garen') : game === 'valorant' ? valAssets.maps.haven?.splash : splashUrl('Ekko')}>{data.emptyRows}</EmptyNote>
              )}
            </Panel>
          </div>
        </div>

        <p className="m-0 flex items-center gap-2 text-[13px] text-ink-muted">
          <RsIcon.shield size={14} className="text-status-success" />
          {g.name === 'VALORANT' ? 'VALORANT data from Riot and valorant-api.com.' : clientOn ? 'Live data from your League client.' : 'Start the League client for live rank and match data.'}
        </p>
      </div>
    </div>
  );
}
