import { SceneArt, splashUrl } from '../components/brand/SceneArt';
import { ChevronLeft, KeyRound, RotateCw, SearchX, TimerReset, TrendingDown, TrendingUp, WifiOff } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import DdIcon from '../components/DdIcon';
import AdvantageChart from '../components/profile/AdvantageChart';
import MatchBanner from '../components/profile/MatchBanner';
import MatchList from '../components/profile/MatchList';
import TurningPointCards from '../components/profile/TurningPointCards';
import WinRing from '../components/profile/WinRing';
import { playerInsights, type PlayerInsights } from '../engine/playerInsights';
import { analyzeMatch } from '../engine/postMatchEngine';
import { summarizeMatches } from '../engine/profileStats';
import { useDDragon } from '../hooks/useDDragon';
import { cx } from '../lib/cx';
import { LANE_LABEL } from '../lib/matchFormat';
import { MODE_FILTERS, matchesMode, type ModeFilter } from '../lib/matchModes';
import { DDRAGON_CDN } from '../services/ddragon';
import { matchPagePath, matchPath, playerLookupPath, riotCall, timelinePath } from '../services/playerApi';
import { openPlayer, useSearchNav, type PlayerQuery } from '../state/searchNav';
import type { MatchSummary, MatchTimeline } from '../types/match';

interface RankedEntry {
  queue: string;
  tier: string;
  division: string;
  leaguePoints: number;
  wins: number;
  losses: number;
}
/** One line of a match scoreboard (mirrors ScoreRow in src-tauri/src/riot.rs). */
interface ScoreRow {
  participantId: number;
  teamId: number;
  puuid: string;
  gameName: string;
  tagLine: string;
  championId: number;
  position: string;
  level: number;
  kills: number;
  deaths: number;
  assists: number;
  cs: number;
  gold: number;
  damage: number;
  damageTaken: number;
  vision: number;
  wardsPlaced: number;
  controlWards: number;
  items: number[];
  spells: number[];
  keystone: number;
  subStyle: number;
  /** Arena only: final placement and duo id (0 elsewhere). */
  placement: number;
  subteam: number;
  isMe: boolean;
}
/** A Match-V5 game in the app's MatchSummary shape + scoreboard. */
interface PlayerMatch extends MatchSummary {
  matchId: string;
  gameEnd: number;
  remake: boolean;
  players: ScoreRow[];
}
interface PlayerProfile {
  puuid: string;
  gameName: string;
  tagLine: string;
  platform: string;
  summonerLevel: number;
  profileIconId: number;
  ranked: RankedEntry[];
  matches: PlayerMatch[];
  matchesOk: boolean;
}

type ErrorCode = 'no_key' | 'invalid_key' | 'not_found' | 'rate_limited' | 'no_desktop' | 'network';
type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; profile: PlayerProfile }
  | { status: 'error'; code: ErrorCode; detail?: string };

const PLATFORM_LABEL: Record<string, string> = {
  euw1: 'EUW', eun1: 'EUNE', tr1: 'TR', ru: 'RU', me1: 'ME', na1: 'NA', br1: 'BR', la1: 'LAN', la2: 'LAS',
  kr: 'KR', jp1: 'JP', oc1: 'OCE', ph2: 'PH', sg2: 'SG', th2: 'TH', tw2: 'TW', vn2: 'VN',
};
const QUEUE_LABEL: Record<string, string> = { RANKED_SOLO_5x5: 'Ranked Solo/Duo', RANKED_FLEX_SR: 'Ranked Flex' };
const APEX = new Set(['MASTER', 'GRANDMASTER', 'CHALLENGER']);

const title = (s: string) => (s ? s[0] + s.slice(1).toLowerCase() : s);
const rankText = (r: RankedEntry) => `${title(r.tier)}${APEX.has(r.tier) ? '' : ` ${r.division}`} • ${r.leaguePoints} LP`;

// Same Riot ID looked up again within a few minutes (Back / Forward, re-picking it) doesn't spend API calls.
const CACHE_MS = 3 * 60 * 1000;
const cache = new Map<string, { at: number; profile: PlayerProfile }>();
const cacheKey = (p: PlayerQuery) => `${p.gameName}#${p.tagLine}`.toLowerCase();

const PAGE = 20;
interface MatchPage {
  matches: PlayerMatch[];
  fetched: number;
  allOk: boolean;
}
interface History {
  matches: PlayerMatch[];
  /** Matches already loaded per queue ('all' for no filter): the next page starts there. */
  offsets: Record<string, number>;
  more: boolean;
  loading: boolean;
  failed: boolean;
}

const mergeMatches = (a: PlayerMatch[], b: PlayerMatch[]) => {
  const seen = new Set(a.map((m) => m.matchId));
  return [...a, ...b.filter((m) => !seen.has(m.matchId))].sort((x, y) => y.gameEnd - x.gameEnd);
};

/**
 * Current-season match history of one player with "Load more" and a mode filter. The first page
 * of "All" comes with the lookup; every other page / filter is fetched on demand (cached per filter).
 */
function useMatchHistory(profile: PlayerProfile, filter: ModeFilter) {
  const initial = (): Record<string, History> => ({
    all: { matches: profile.matches, offsets: { all: profile.matches.length }, more: profile.matches.length >= PAGE, loading: false, failed: !profile.matchesOk },
  });
  const [byFilter, setByFilter] = useState<Record<string, History>>(initial);
  useEffect(() => setByFilter(initial()), [profile]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadMore = useCallback(
    async (f: ModeFilter) => {
      const cur = byFilter[f.id] ?? { matches: [], offsets: {}, more: true, loading: false, failed: false };
      if (cur.loading) return;
      setByFilter((b) => ({ ...b, [f.id]: { ...cur, loading: true } }));
      const keys = f.queues.length ? f.queues.map(String) : ['all'];
      try {
        const pages = await Promise.all(
          keys.map((k) =>
            riotCall<MatchPage>(
              matchPagePath(profile.puuid, profile.platform, cur.offsets[k] ?? 0, PAGE, k === 'all' ? null : [Number(k)]),
              'riot_match_page',
              {
                puuid: profile.puuid,
                platform: profile.platform,
                start: cur.offsets[k] ?? 0,
                count: PAGE,
                queues: k === 'all' ? null : [Number(k)],
              },
            ).then((page) => ({ k, page })),
          ),
        );
        setByFilter((b) => {
          const prev = b[f.id] ?? cur;
          const offsets = { ...prev.offsets };
          let matches = prev.matches;
          for (const { k, page } of pages) {
            offsets[k] = (offsets[k] ?? 0) + page.fetched;
            matches = mergeMatches(matches, page.matches);
          }
          return {
            ...b,
            [f.id]: { matches, offsets, more: pages.some(({ page }) => page.fetched >= PAGE), loading: false, failed: pages.some(({ page }) => !page.allOk) },
          };
        });
      } catch {
        setByFilter((b) => ({ ...b, [f.id]: { ...cur, loading: false, failed: true } }));
      }
    },
    [byFilter, profile.puuid, profile.platform],
  );

  // First visit of a filter: start with the "All" matches of that mode, then fetch its own page.
  const hist = byFilter[filter.id];
  useEffect(() => {
    if (!hist && filter.id !== 'all') void loadMore(filter);
  }, [filter, hist, loadMore]);

  const shown = hist ?? { matches: (byFilter.all?.matches ?? []).filter((m) => matchesMode(filter, m.queueId)), offsets: {}, more: true, loading: true, failed: false };
  return { ...shown, loadMore: () => void loadMore(filter) };
}

/** Match Insight of another participant: the same game, seen from their side. */
async function matchFor(matchId: string, puuid: string): Promise<PlayerMatch | null> {
  try {
    return await riotCall<PlayerMatch>(matchPath(matchId, puuid), 'riot_match', { matchId, puuid });
  } catch {
    return null;
  }
}

async function lookup(p: PlayerQuery, fresh: boolean): Promise<LoadState> {
  const hit = cache.get(cacheKey(p));
  if (!fresh && hit && Date.now() - hit.at < CACHE_MS) return { status: 'ready', profile: hit.profile };
  try {
    const profile = await riotCall<PlayerProfile>(playerLookupPath(p.gameName, p.tagLine, p.platform), 'riot_player_lookup', {
      gameName: p.gameName,
      tagLine: p.tagLine,
      platform: p.platform ?? null,
    });
    cache.set(cacheKey(p), { at: Date.now(), profile });
    return { status: 'ready', profile };
  } catch (e) {
    const raw = String(e);
    const code = (['no_key', 'invalid_key', 'not_found', 'rate_limited'] as const).find((c) => raw === c) ?? 'network';
    return { status: 'error', code, detail: code === 'network' ? raw.replace(/^network:\s*/, '') : undefined };
  }
}

/** Screen for a Riot ID searched from the title bar: identity, ranked queues and recent matches. */
export default function PlayerPage({ onBack }: { onBack: () => void }) {
  const nav = useSearchNav();
  const player = nav.player;
  const [state, setState] = useState<LoadState>({ status: 'loading' });
  // The RiftSense server sleeps when idle (Render free plan): after a few seconds say it is waking up.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (state.status !== 'loading') return;
    const t = window.setTimeout(() => setSlow(true), 6000);
    return () => window.clearTimeout(t);
  }, [state]);

  const load = useCallback(
    (fresh: boolean) => {
      if (!player) return () => {};
      let alive = true;
      setState({ status: 'loading' });
      void lookup(player, fresh).then((s) => alive && setState(s));
      return () => {
        alive = false;
      };
    },
    [player],
  );
  useEffect(() => load(false), [load, nav.playerToken]);

  return (
    <div className="h-full overflow-y-auto bg-hub-glow px-8 pb-6 pt-5">
      <div className="mx-auto flex w-full max-w-[1360px] flex-col gap-5">
        <div className="relative isolate flex min-h-[116px] items-center gap-4 overflow-hidden rounded-2xl border border-line bg-obsidian-card px-6 py-5">
          <div aria-hidden className="absolute inset-y-0 right-0 -z-10 w-[46%] [mask-image:linear-gradient(90deg,transparent,#000_40%)]">
            <SceneArt wide game="lol" src={splashUrl('Ezreal')} />
          </div>
          <button
            type="button"
            aria-label="Back"
            onClick={onBack}
            className="flex h-8 w-8 items-center justify-center rounded-lg border border-line text-ink-muted transition hover:bg-brand-primary/15 hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-accent"
          >
            <ChevronLeft size={18} />
          </button>
          <h1 className="font-display text-[26px] font-extrabold text-glow">
            {player ? (
              <>
                {player.gameName}
                <span className="font-normal text-ink-muted">#{player.tagLine}</span>
              </>
            ) : (
              'Player lookup'
            )}
          </h1>
          {state.status === 'ready' && (
            <span className="pill border border-line bg-obsidian-card text-ink-body">{PLATFORM_LABEL[state.profile.platform] ?? state.profile.platform.toUpperCase()}</span>
          )}
          {player && (
            <button
              type="button"
              onClick={() => load(true)}
              disabled={state.status === 'loading'}
              className="ml-auto flex h-8 items-center gap-1.5 rounded-lg border border-line px-3 text-[13px] font-semibold text-ink-muted transition hover:bg-brand-primary/15 hover:text-ink disabled:opacity-40"
            >
              <RotateCw size={13} className={cx(state.status === 'loading' && 'animate-spin')} />
              Update
            </button>
          )}
        </div>

        {!player ? (
          <Notice icon={<SearchX size={18} />} title="No player selected">
            Type a Riot ID like <b className="text-ink">Name#Tag</b> in the search bar (Ctrl + K).
          </Notice>
        ) : state.status === 'loading' ? (
          <div className="panel p-6 text-sm text-ink-muted">
            Looking up {player.gameName}#{player.tagLine}…{slow && ' Waking up the RiftSense server, this can take up to a minute.'}
          </div>
        ) : state.status === 'error' ? (
          <ErrorNotice code={state.code} detail={state.detail} player={player} onRetry={() => load(true)} />
        ) : (
          <Profile profile={state.profile} />
        )}
      </div>
    </div>
  );
}

function Notice({ icon, title, children, action }: { icon: ReactNode; title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="panel flex items-start gap-3 p-5">
      <span className="mt-0.5 text-brand-accent">{icon}</span>
      <div className="flex-1 text-[14px] leading-relaxed text-ink-body">
        <p className="mb-1 font-display text-[15px] font-bold text-ink">{title}</p>
        {children}
      </div>
      {action}
    </div>
  );
}

function ErrorNotice({ code, detail, player, onRetry }: { code: ErrorCode; detail?: string; player: PlayerQuery; onRetry: () => void }) {
  const retry = (
    <button type="button" onClick={onRetry} className="rounded-lg border border-line px-3 py-1.5 text-[13px] font-semibold text-ink-muted transition hover:bg-brand-primary/15 hover:text-ink">
      Try again
    </button>
  );
  switch (code) {
    case 'no_key':
      return (
        <Notice icon={<KeyRound size={18} />} title="Riot API key needed for player lookup" action={retry}>
          Champions, items and comps work without it. To search players, put your key from developer.riotgames.com in a file named{' '}
          <code className="text-ink">.env.local</code> in the project folder as <code className="text-ink">RIOT_API_KEY=RGAPI-…</code>, then press Try again.
          The key stays on this PC and is never built into the app.
        </Notice>
      );
    case 'invalid_key':
      return (
        <Notice icon={<KeyRound size={18} />} title="Riot API key rejected" action={retry}>
          Development keys expire every 24 hours. Regenerate it on developer.riotgames.com, update <code className="text-ink">.env.local</code> and press Try again.
        </Notice>
      );
    case 'not_found':
      return (
        <Notice icon={<SearchX size={18} />} title="Player not found" action={retry}>
          No account is called <b className="text-ink">{player.gameName}#{player.tagLine}</b>. Check the spelling and the tag after #.
        </Notice>
      );
    case 'rate_limited':
      return (
        <Notice icon={<TimerReset size={18} />} title="Too many lookups" action={retry}>
          Riot limits how often the API can be asked. Wait a minute and try again.
        </Notice>
      );
    case 'no_desktop':
      return (
        <Notice icon={<WifiOff size={18} />} title="Open RiftSense to search players">
          Player lookup runs in the desktop app, not in a browser tab.
        </Notice>
      );
    default:
      return (
        <Notice icon={<WifiOff size={18} />} title="Couldn't reach Riot" action={retry}>
          {detail || 'Check your internet connection and try again.'}
        </Notice>
      );
  }
}

// ------------------------------------------------------------------ profile

/** Summoner's Rift (normal / ranked / swiftplay / clash). The AI analysis and rank baselines only make sense here. */
const isRift = (m: MatchSummary) => m.gameMode === 'CLASSIC';
const isArena = (m: MatchSummary) => m.gameMode === 'CHERRY';

/** Arena teams are duos (playerSubteamId), not 100 / 200: re-key the roster so team numbers are right. */
function arenaView(m: PlayerMatch): PlayerMatch {
  const me = m.players.find((p) => p.isMe);
  if (!me) return m;
  const sub = new Map(m.players.map((p) => [p.participantId, p.subteam]));
  return { ...m, teamId: me.subteam, roster: m.roster.map((r) => ({ ...r, teamId: sub.get(r.participantId) ?? r.teamId })) };
}

/** Timelines don't change: keep them for the session so re-opening a match is free. */
const timelineCache = new Map<string, MatchTimeline | null>();

function useRiotTimeline(m: PlayerMatch | null): { timeline: MatchTimeline | null; loading: boolean } {
  const key = m ? `${m.matchId}:${m.participantId}` : '';
  const [state, setState] = useState<{ key: string; timeline: MatchTimeline | null; loading: boolean }>({ key: '', timeline: null, loading: false });
  useEffect(() => {
    if (!m) return;
    if (timelineCache.has(key)) {
      setState({ key, timeline: timelineCache.get(key) ?? null, loading: false });
      return;
    }
    let alive = true;
    setState({ key, timeline: null, loading: true });
    riotCall<MatchTimeline>(timelinePath(m.matchId, m.participantId), 'riot_match_timeline', { matchId: m.matchId, participantId: m.participantId })
      .then((t) => {
        timelineCache.set(key, t);
        if (alive) setState({ key, timeline: t, loading: false });
      })
      // Best effort: the engine falls back to its estimate (and labels it) without a timeline.
      .catch(() => {
        if (alive) setState({ key, timeline: null, loading: false });
      });
    return () => {
      alive = false;
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return state.key === key ? { timeline: state.timeline, loading: state.loading } : { timeline: null, loading: Boolean(m) };
}

function Profile({ profile }: { profile: PlayerProfile }) {
  const dd = useDDragon();
  const icon = dd.version && profile.profileIconId ? `${DDRAGON_CDN}/cdn/${dd.version}/img/profileicon/${profile.profileIconId}.png` : undefined;
  const solo = profile.ranked.find((r) => r.queue === 'RANKED_SOLO_5x5') ?? null;
  const tier = solo ? title(solo.tier) : null;
  const [filterId, setFilterId] = useState('all');
  const filter = MODE_FILTERS.find((f) => f.id === filterId) ?? MODE_FILTERS[0]!;
  const history = useMatchHistory(profile, filter);
  // Remakes say nothing about the player: keep them out of the list and every number.
  const games = useMemo(() => history.matches.filter((m) => !m.remake), [history.matches]);
  const rift = useMemo(() => games.filter(isRift), [games]);
  // Champion pool + record from Summoner's Rift (ARAM / Arena picks are random or a different game).
  const stats = useMemo(() => summarizeMatches(rift.length ? rift : games, 5), [rift, games]);
  const insights = useMemo(() => playerInsights(rift, tier), [rift, tier]);
  const wins = solo ? solo.wins : stats.wins;
  const losses = solo ? solo.losses : stats.losses;

  const [gameId, setGameId] = useState<number | null>(null);
  useEffect(() => setGameId(null), [profile.puuid]);
  const selected = games.find((m) => m.gameId === gameId) ?? games[0] ?? null;
  // Match Insight opened for another participant of the selected game.
  const [focus, setFocus] = useState<{ match: PlayerMatch | null; name: string; loading: boolean } | null>(null);
  useEffect(() => setFocus(null), [selected?.matchId]);
  const openInsight = (p: ScoreRow) => {
    if (!selected) return;
    setFocus({ match: null, name: p.gameName, loading: true });
    void matchFor(selected.matchId, p.puuid).then((m) => setFocus((f) => (f && f.name === p.gameName ? { ...f, match: m, loading: false } : f)));
  };

  return (
    <div className="grid grid-cols-[26fr_74fr] items-start gap-5">
      <aside className="flex flex-col gap-4">
        <div className="panel flex flex-col items-center gap-3 px-4 py-5 text-center">
          <DdIcon src={icon} alt="Profile icon" size={84} rounded="full" className="border-2 border-brand-active shadow-glow-accent" />
          <div>
            <h2 className="font-display text-[17px] font-bold text-ink">
              {profile.gameName}
              <span className="font-normal text-ink-muted">#{profile.tagLine}</span>
            </h2>
            <p className="num text-[13px] text-ink-muted">{profile.summonerLevel ? `Level ${profile.summonerLevel}` : 'No League profile on this server'}</p>
          </div>
          <span className="pill border border-brand-accent/40 bg-brand-primary/20 text-brand-soft" title="Ranked Solo/Duo">
            {solo ? rankText(solo) : 'Unranked'}
          </span>
          {wins + losses > 0 && <WinRing wins={wins} losses={losses} />}
          <p className="text-[12px] text-ink-muted">{solo ? 'Ranked Solo/Duo record' : `Last ${stats.games} ${rift.length ? "Summoner's Rift " : ''}games`}</p>
        </div>

        {profile.ranked.length > 0 && (
          <div className="panel px-4 py-4">
            <h3 className="mb-3 text-[13px] font-semibold uppercase tracking-wide text-ink-muted">Ranked</h3>
            <ul className="flex flex-col gap-2.5">
              {profile.ranked.map((r) => {
                const total = r.wins + r.losses;
                return (
                  <li key={r.queue} className="row-surface flex items-center justify-between gap-3 px-3 py-2">
                    <div className="min-w-0">
                      <p className="truncate text-[13px] text-ink-muted">{QUEUE_LABEL[r.queue] ?? title(r.queue.replace(/_/g, ' '))}</p>
                      <p className="truncate text-[14px] font-semibold text-ink">{rankText(r)}</p>
                    </div>
                    <div className="text-right">
                      <p className="num text-[14px] font-bold text-ink">{total ? Math.round((100 * r.wins) / total) : 0}%</p>
                      <p className="num text-[11px] text-ink-muted">{r.wins}W {r.losses}L</p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        <div className="panel px-4 py-4">
          <h3 className="mb-3 text-[13px] font-semibold uppercase tracking-wide text-ink-muted">Top champions · last {stats.games}</h3>
          <ul className="flex flex-col gap-2.5">
            {stats.top.map((c) => (
              <li key={c.championId} className="row-surface flex items-center gap-3 px-3 py-2">
                <DdIcon src={dd.champion(c.championId)?.iconUrl} alt={dd.championName(c.championId)} size={38} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] font-semibold text-ink">{dd.championName(c.championId)}</p>
                  <p className="num text-[12px] text-ink-muted">{c.kda} KDA · {c.csPerMin} CS/m</p>
                </div>
                <div className="text-right">
                  <p className="num text-[14px] font-bold text-ink">{c.winRate}%</p>
                  <p className="num text-[11px] text-ink-muted">{c.games} {c.games === 1 ? 'game' : 'games'}</p>
                </div>
              </li>
            ))}
            {stats.top.length === 0 && <li className="text-[13px] text-ink-muted">No games yet.</li>}
          </ul>
        </div>
      </aside>

      <div className="flex min-w-0 flex-col gap-4">
        {insights ? (
          <InsightsPanel insights={insights} />
        ) : (
          games.length > 0 && <p className="panel px-5 py-4 text-[13px] text-ink-muted">No Summoner's Rift games in the last {games.length} matches, so there is no player analysis (ARAM and Arena aren't rated).</p>
        )}

        <ModeChips value={filter.id} onChange={setFilterId} />
        {games.length === 0 ? (
          <p className="panel p-6 text-sm text-ink-muted">
            {history.loading
              ? 'Loading matches…'
              : history.failed
                ? "Match history couldn't be loaded right now (Riot rate limit). Press Update in a minute."
                : filter.id === 'all'
                  ? 'No League matches this season.'
                  : `No ${filter.label} matches this season.`}
          </p>
        ) : (
          <>
            <MatchList matches={games} selectedId={selected?.gameId ?? null} onSelect={setGameId} />
            <LoadMore loading={history.loading} more={history.more} count={games.length} onClick={history.loadMore} />
            {history.failed && <p className="text-[12px] text-ink-muted">Some matches were skipped (Riot rate limit).</p>}
            {focus && (
              <div className="panel flex items-center justify-between gap-3 px-4 py-2.5 text-[13px] text-ink-muted">
                <span>
                  Match Insight for <b className="text-ink">{focus.name}</b>
                  {focus.loading ? ' · loading…' : focus.match ? '' : " · couldn't load this game for them"}
                </span>
                <button type="button" onClick={() => setFocus(null)} className="font-semibold text-ink-body hover:text-ink">
                  Back to {profile.gameName}
                </button>
              </div>
            )}
            {focus?.match ? (
              <MatchDetail key={`${focus.match.matchId}-${focus.match.participantId}`} match={focus.match} tier={null} onInsight={openInsight} />
            ) : (
              selected && <MatchDetail key={selected.matchId} match={selected} tier={tier} onInsight={openInsight} />
            )}
          </>
        )}
      </div>
    </div>
  );
}

function ModeChips({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Game mode">
      {MODE_FILTERS.map((f) => (
        <button
          key={f.id}
          type="button"
          role="tab"
          aria-selected={value === f.id}
          onClick={() => onChange(f.id)}
          className={cx(
            'rounded-full border px-3 py-1 text-[12.5px] font-semibold transition',
            value === f.id ? 'border-brand-accent bg-brand-primary/25 text-ink' : 'border-line bg-obsidian-raised text-ink-muted hover:text-ink',
          )}
        >
          {f.label}
        </button>
      ))}
    </div>
  );
}

function LoadMore({ loading, more, count, onClick }: { loading: boolean; more: boolean; count: number; onClick: () => void }) {
  if (!more && !loading) return <p className="text-center text-[12px] text-ink-muted">All {count} matches of this season are loaded.</p>;
  return (
    <button
      type="button"
      disabled={loading}
      onClick={onClick}
      className="panel w-full py-2.5 text-[13.5px] font-semibold text-ink-body transition hover:text-ink disabled:opacity-60"
    >
      {loading ? 'Loading matches…' : 'Load more matches'}
    </button>
  );
}

// ------------------------------------------------------------------ deep analysis across games

function InsightsPanel({ insights: x }: { insights: PlayerInsights }) {
  const winRate = Math.round((100 * x.wins) / x.games);
  return (
    <section className="panel flex flex-col gap-4 px-5 py-4" aria-label="Player analysis">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">Player analysis · last {x.games} Summoner's Rift games</p>
          <p className="font-display text-[20px] font-bold leading-tight text-ink">
            {winRate}% <span className="text-[14px] font-semibold text-ink-muted">win rate</span>
          </p>
          <p className="text-[13px] text-ink-muted">
            Main role: {LANE_LABEL[x.mainLane] || 'Mixed'}
            {x.streak ? ` · ${x.streak.count} ${x.streak.win ? 'win' : 'loss'} streak` : ''}
          </p>
        </div>
        <div className="flex gap-1" aria-label="Recent form, newest first">
          {x.form.slice(0, 10).map((w, i) => (
            <span key={i} className={cx('flex h-6 w-6 items-center justify-center rounded-md text-[12px] font-bold', w ? 'bg-status-success/15 text-status-success-text' : 'bg-status-danger/15 text-status-danger-text')}>
              {w ? 'W' : 'L'}
            </span>
          ))}
        </div>
        <div
          className="ml-auto flex items-center gap-2.5 rounded-xl border border-brand-accent/50 bg-brand-accent/10 px-4 py-2.5"
          title={`MVP ${x.badges.MVP} · Carry ${x.badges.Carry} · Solid ${x.badges.Solid} · Needs Review ${x.badges['Needs Review']}`}
        >
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-brand-soft">Avg RiftSense Score</p>
            <p className="num font-display text-[22px] font-extrabold leading-none text-brand-accent">{x.avgScore}</p>
          </div>
          <p className="text-[12px] leading-snug text-ink-muted">
            {x.badges.MVP + x.badges.Carry} carry games
            <br />
            {x.badges['Needs Review']} to review
          </p>
        </div>
      </div>

      <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2.5">
        {x.metrics.map((m) => (
          <div key={m.key} className="row-surface px-3 py-2">
            <p className="text-[12px] uppercase tracking-wide text-ink-muted">{m.label}</p>
            <p className="num text-[16px] font-bold text-ink">{m.text}</p>
            {m.avgText !== null ? (
              <>
                <div className="relative mt-1 h-1.5 rounded-full bg-obsidian-slate">
                  <span className="absolute inset-y-0 left-1/2 w-px bg-ink-muted/60" />
                  <span
                    className={cx('absolute inset-y-0 rounded-full', m.rel >= 0 ? 'left-1/2 bg-status-success' : 'right-1/2 bg-status-danger')}
                    style={{ width: `${Math.abs(m.rel) * 50}%` }}
                  />
                </div>
                <p className="num mt-1 text-[12px] text-ink-muted">
                  {x.tier} avg {m.avgText}
                </p>
              </>
            ) : (
              <p className="mt-1 text-[12px] text-ink-muted">Not rated for supports</p>
            )}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="row-surface px-3 py-2.5">
          <p className="mb-1.5 flex items-center gap-1.5 text-[13px] font-semibold text-status-success-text">
            <TrendingUp size={14} /> Strengths
          </p>
          <ul className="flex flex-col gap-1 text-[13px] text-ink-body">
            {x.strengths.length ? x.strengths.map((t) => <li key={t}>• {t}</li>) : <li className="text-ink-muted">Nothing stands out above the average yet.</li>}
          </ul>
        </div>
        <div className="row-surface px-3 py-2.5">
          <p className="mb-1.5 flex items-center gap-1.5 text-[13px] font-semibold text-status-danger-text">
            <TrendingDown size={14} /> To improve
          </p>
          <ul className="flex flex-col gap-1 text-[13px] text-ink-body">
            {x.weaknesses.length ? x.weaknesses.map((t) => <li key={t}>• {t}</li>) : <li className="text-ink-muted">No clear weak spot in these games.</li>}
          </ul>
        </div>
      </div>
      <p className="text-[12px] text-ink-muted">
        Match numbers (KDA, CS, gold, damage, vision) are exact, straight from Riot. The RiftSense Score and the {x.tier} averages for the player's main role are RiftSense estimates, not official Riot numbers.
      </p>
    </section>
  );
}

// ------------------------------------------------------------------ one match

function MatchDetail({ match, tier, onInsight }: { match: PlayerMatch; tier: string | null; onInsight?: (p: ScoreRow) => void }) {
  if (!isRift(match)) {
    const m = isArena(match) ? arenaView(match) : match;
    return (
      <>
        <MatchBanner match={m} analysis={null} />
        <p className="text-[12.5px] text-ink-muted">RiftSense Score, turning points and the gold chart are only calculated for Summoner's Rift games.</p>
        <Scoreboard match={m} onInsight={onInsight} />
      </>
    );
  }
  return <RiftMatchDetail match={match} tier={tier} onInsight={onInsight} />;
}

function RiftMatchDetail({ match, tier, onInsight }: { match: PlayerMatch; tier: string | null; onInsight?: (p: ScoreRow) => void }) {
  const { timeline, loading } = useRiotTimeline(match);
  const analysis = useMemo(() => analyzeMatch(match, { timeline, tier }), [match, timeline, tier]);
  const [tpId, setTpId] = useState<string | null>(null);
  const selectedTp = tpId ?? analysis.turningPoints[0]?.id ?? null;
  return (
    <>
      <MatchBanner match={match} analysis={analysis} />
      {loading && <p className="text-[13px] text-ink-muted">Loading timeline…</p>}
      <TurningPointCards points={analysis.turningPoints} selectedId={selectedTp} onSelect={setTpId} estimated={analysis.source === 'estimate'} />
      <AdvantageChart analysis={analysis} selectedTpId={selectedTp} onSelectTp={setTpId} />
      <Scoreboard match={match} onInsight={onInsight} />
    </>
  );
}

function Scoreboard({ match, onInsight }: { match: PlayerMatch; onInsight?: (p: ScoreRow) => void }) {
  if (isArena(match)) return <ArenaBoard match={match} onInsight={onInsight} />;
  const teams = [100, 200].map((id) => ({
    id,
    line: match.teams.find((t) => t.teamId === id),
    players: match.players.filter((p) => p.teamId === id),
  }));
  const maxDamage = Math.max(1, ...match.players.map((p) => p.damage));
  const minutes = Math.max(1, match.durationSec / 60);
  return (
    <section className="panel flex flex-col gap-4 px-4 py-4" aria-label="Scoreboard">
      {teams.map((t) => {
        const kills = t.players.reduce((s, p) => s + p.kills, 0);
        const gold = t.players.reduce((s, p) => s + p.gold, 0);
        return (
          <div key={t.id}>
            <div className="mb-2 flex flex-wrap items-center gap-3 text-[13px]">
              <span className={cx('font-display text-[14px] font-bold', t.line?.win ? 'text-status-success-text' : 'text-status-danger-text')}>
                {t.line?.win ? 'Victory' : 'Defeat'}
              </span>
              <span className="text-ink-muted">{t.id === 100 ? 'Blue side' : 'Red side'}</span>
              <span className="num ml-auto text-ink-muted">
                {kills} kills · {(gold / 1000).toFixed(1)}k gold · {t.line?.towers ?? 0} towers · {t.line?.dragons ?? 0} dragons · {t.line?.barons ?? 0} barons
              </span>
            </div>
            <ul className="flex flex-col gap-1.5">
              {t.players.map((p) => (
                <ScoreLine key={p.participantId} p={p} maxDamage={maxDamage} minutes={minutes} teamKills={kills} onInsight={onInsight} />
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

function ScoreLine({ p, maxDamage, minutes, teamKills, onInsight }: { p: ScoreRow; maxDamage: number; minutes: number; teamKills: number; onInsight?: (p: ScoreRow) => void }) {
  const dd = useDDragon();
  const kp = teamKills ? Math.round((100 * (p.kills + p.assists)) / teamKills) : 0;
  const canOpen = !p.isMe && Boolean(p.gameName && p.tagLine);
  return (
    <li className={cx('row-surface flex items-center gap-2.5 px-2.5 py-1.5', p.isMe && 'border border-brand-active/60')}>
      <DdIcon src={dd.champion(p.championId)?.iconUrl} alt={dd.championName(p.championId)} size={32} />
      <div className="flex shrink-0 flex-col gap-0.5">
        {p.spells.map((id, i) => (
          <DdIcon key={i} src={dd.spell(id)?.iconUrl} alt={dd.spell(id)?.name ?? 'Spell'} size={15} />
        ))}
      </div>
      <div className="flex shrink-0 flex-col gap-0.5">
        <DdIcon src={dd.perk(p.keystone)?.iconUrl} alt={dd.perk(p.keystone)?.name ?? 'Keystone'} size={15} rounded="full" />
        <DdIcon src={dd.style(p.subStyle)?.iconUrl} alt={dd.style(p.subStyle)?.name ?? 'Secondary'} size={15} rounded="full" />
      </div>
      <div className="w-[150px] min-w-0">
        {canOpen ? (
          <button
            type="button"
            onClick={() => openPlayer({ gameName: p.gameName, tagLine: p.tagLine })}
            title={`Look up ${p.gameName}#${p.tagLine}`}
            className="block max-w-full truncate text-left text-[13.5px] font-semibold text-ink hover:text-brand-accent"
          >
            {p.gameName}
          </button>
        ) : (
          <p className="truncate text-[13.5px] font-semibold text-brand-soft">{p.gameName}</p>
        )}
        <p className="num truncate text-[12px] text-ink-muted">
          Lvl {p.level}
          {LANE_LABEL[p.position] ? ` · ${LANE_LABEL[p.position]}` : ''}
          {onInsight && !p.isMe && p.puuid && (
            <>
              {' · '}
              <button type="button" onClick={() => onInsight(p)} title={`Match Insight for ${p.gameName}`} className="font-semibold text-brand-soft hover:text-brand-accent">
                Insight
              </button>
            </>
          )}
        </p>
      </div>
      <div className="w-[84px]">
        <p className="num text-[13.5px] font-semibold text-ink">
          {p.kills}/<span className="text-status-danger-text">{p.deaths}</span>/{p.assists}
        </p>
        <p className="num text-[12px] text-ink-muted">
          {((p.kills + p.assists) / Math.max(1, p.deaths)).toFixed(1)} KDA · {kp}%
        </p>
      </div>
      <div className="w-[110px]">
        <p className="num text-[12.5px] text-ink-body">{(p.damage / 1000).toFixed(1)}k dmg</p>
        <div className="mt-1 h-1 rounded-full bg-obsidian-slate">
          <span className="block h-full rounded-full bg-brand-accent" style={{ width: `${(100 * p.damage) / maxDamage}%` }} />
        </div>
      </div>
      <div className="w-[70px]">
        <p className="num text-[12.5px] text-ink-body">{p.cs} CS</p>
        <p className="num text-[12px] text-ink-muted">{(p.cs / minutes).toFixed(1)}/m</p>
      </div>
      <div className="w-[64px]">
        <p className="num text-[12.5px] text-ink-body">{(p.gold / 1000).toFixed(1)}k</p>
        <p className="num text-[12px] text-ink-muted" title={`${p.wardsPlaced} wards placed · ${p.controlWards} control wards`}>
          {p.vision} vis
        </p>
      </div>
      <div className="flex flex-1 justify-end gap-0.5">
        {p.items.map((id, i) => (
          <DdIcon key={i} src={id ? dd.item(id)?.iconUrl : undefined} alt={id ? (dd.item(id)?.name ?? `Item ${id}`) : 'Empty slot'} size={22} />
        ))}
      </div>
    </li>
  );
}


/** Arena: duos ordered by final placement. */
function ArenaBoard({ match, onInsight }: { match: PlayerMatch; onInsight?: (p: ScoreRow) => void }) {
  const duos = new Map<number, ScoreRow[]>();
  match.players.forEach((p) => duos.set(p.subteam, [...(duos.get(p.subteam) ?? []), p]));
  const ordered = [...duos.values()].sort((a, b) => (a[0].placement || 99) - (b[0].placement || 99));
  const maxDamage = Math.max(1, ...match.players.map((p) => p.damage));
  const minutes = Math.max(1, match.durationSec / 60);
  return (
    <section className="panel flex flex-col gap-3 px-4 py-4" aria-label="Arena placements">
      {ordered.map((duo) => {
        const kills = duo.reduce((s, p) => s + p.kills, 0);
        const place = duo[0].placement;
        return (
          <div key={duo[0].subteam}>
            <p className={cx('mb-1.5 font-display text-[14px] font-bold', place && place <= 4 ? 'text-status-success-text' : 'text-ink-muted')}>
              {place ? `#${place}` : 'Unplaced'}
            </p>
            <ul className="flex flex-col gap-1.5">
              {duo.map((p) => (
                <ScoreLine key={p.participantId} p={p} maxDamage={maxDamage} minutes={minutes} teamKills={kills} onInsight={onInsight} />
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}
