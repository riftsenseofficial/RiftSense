"""AI Coach routes. Everything here sits behind PaywallMiddleware (/api/v1/coach)."""

import contextlib
import json
import logging
import uuid
from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel
from redis.asyncio import Redis
from redis.exceptions import RedisError
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.deps import db_session, paid_user_id, player_memory, redis_client
from app.models import MatchSummary, MetaGame, User
from app.schemas import ChampionMeta, ChampionStat, MistakeIn, MistakeOut
from app.services import divisions, game_modes, knowledge, lessons, meta, regions
from app.services.allowance import player_llm
from app.services.tierlist import latest_meta_patch
from app.services.memory import PlayerMemory, reminders

router = APIRouter(prefix="/api/v1/coach", tags=["coach"])

log = logging.getLogger(__name__)

PLATFORM = r"^[A-Za-z0-9]{2,5}$"
MODE = r"^[a-z_]{3,20}$"


async def _platform(session: AsyncSession, user_id: uuid.UUID, platform: str | None) -> str | None:
    """The server the statistics are scoped to: ?platform= first, else the one saved on the
    account. None (no server known) = every server. Unknown values are a 422."""
    if platform:
        p = regions.known(platform)
        if p is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "unknown_platform")
        return p
    user = await session.get(User, user_id)
    return regions.known(user.riot_platform) if user and user.riot_platform else None


def _mode(mode: str | None, queue_id: int | None) -> game_modes.Mode:
    """?queue_id= (from the lobby / LCU) or ?mode= (services.game_modes id); default the Rift."""
    if queue_id is not None:
        found = game_modes.detect(queue_id=queue_id)
        if found is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "unknown_queue")
        return found
    if mode:
        found = game_modes.get(mode)
        if found is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "unknown_mode")
        return found
    return game_modes.SUMMONERS_RIFT


async def _played(session: AsyncSession, user_id: uuid.UUID, gm: game_modes.Mode, champion: str | None = None,
                  limit: int = 200) -> list[tuple[str, str, datetime]]:
    """(match_id, champion, played_at) of the player's analysed games in one mode, newest first."""
    conds = [MatchSummary.user_id == user_id, meta.mode_filter(gm)]
    if champion:
        conds.append(MatchSummary.champion == champion)
    rows = (await session.execute(
        select(MatchSummary.match_id, MatchSummary.champion, MatchSummary.played_at)
        .where(*conds).order_by(MatchSummary.played_at.desc()).limit(limit)
    )).all()
    return [(m, c, at) for m, c, at in rows]


async def _cached(redis: Redis, key: str, ttl: int, build):
    try:
        hit = await redis.get(key)
    except RedisError:  # no cache: compute the answer
        hit = None
    if hit is not None:
        return json.loads(hit)
    value = await build()
    with contextlib.suppress(RedisError):
        await redis.set(key, json.dumps(value), ex=ttl)
    return value


@router.get("/meta/champions", response_model=list[ChampionStat])
async def meta_champions(
    request: Request,
    patch: str | None = None,
    role: str | None = None,
    min_games: int | None = Query(default=None, ge=1),
    session: AsyncSession = Depends(db_session),
    redis: Redis = Depends(redis_client),
):
    s = request.app.state.settings
    patch = patch or await meta.latest_patch(session)
    mg = min_games or s.meta_min_games

    async def build():
        rows = await meta.champion_stats(session, patch=patch, role=role, min_games=mg)
        return [r.model_dump() for r in rows]

    return await _cached(redis, f"meta:champs:{patch}:{role}:{mg}", s.meta_cache_ttl, build)


@router.get("/meta/champions/{champion}", response_model=ChampionMeta)
async def meta_champion(
    request: Request,
    champion: str,
    patch: str | None = None,
    opponent: str | None = None,
    min_games: int | None = Query(default=None, ge=1),
    session: AsyncSession = Depends(db_session),
    redis: Redis = Depends(redis_client),
):
    s = request.app.state.settings
    patch = patch or await meta.latest_patch(session)
    mg = min_games or s.meta_min_games

    async def build():
        res = await meta.champion_meta(session, champion, patch=patch, opponent=opponent, min_games=mg)
        return res.model_dump()

    return await _cached(redis, f"meta:champ:{champion}:{patch}:{opponent}:{mg}", s.meta_cache_ttl, build)


@router.get("/brief", response_model=knowledge.Brief)
async def coach_brief(
    request: Request,
    champion: str = Query(min_length=1, max_length=32, pattern=r"^[A-Za-z0-9' .&]+$"),
    role: str | None = Query(default=None, pattern=r"^(TOP|JUNGLE|MIDDLE|BOTTOM|UTILITY)$"),
    opponent: str | None = Query(default=None, max_length=32, pattern=r"^[A-Za-z0-9' .&]+$"),
    platform: str | None = Query(default=None, pattern=PLATFORM),
    mode: str | None = Query(default=None, pattern=MODE),
    queue_id: int | None = Query(default=None, ge=0, le=100000),
    session: AsyncSession = Depends(db_session),
    redis: Redis = Depends(redis_client),
    memory: PlayerMemory = Depends(player_memory),
    user_id: uuid.UUID = Depends(paid_user_id),
) -> knowledge.Brief:
    """Champ select / loading screen brief: verified facts from the Challenger/GM sample, the
    player's own past mistakes on this champion, and a short summary (Gemini wording only
    when every number in it is in the facts). Not meant for in-game notifications.

    Numbers are per server (`platform`, default the account's server), widened to the region and
    then to every server when the server has too few games; `scope` says which one was used.
    `mode` / `queue_id` pick the game mode: ARAM, Arena and URF get their own statistics and no
    role, lane opponent or Rift-only lessons."""
    s = request.app.state.settings
    gm = _mode(mode, queue_id)
    plat = await _platform(session, user_id, platform)
    patch = await latest_meta_patch(session)
    if not gm.roles:
        role, opponent = None, None

    try:
        static = await request.app.state.ddragon.load()
    except Exception:  # noqa: BLE001  item names and classes are nice to have, the facts work without them
        static = None

    async def build():
        res = await knowledge.champion_facts(session, champion, role=role, opponent=opponent, patch=patch,
                                             static=static, min_games=s.knowledge_min_games, mode=gm, platform=plat)
        return res.model_dump()

    key = f"brief:v2:{gm.id}:{plat}:{champion}:{role}:{opponent}:{patch}:{s.knowledge_min_games}"
    brief = knowledge.Brief(**await _cached(redis, key, s.meta_cache_ttl, build))
    mistakes = await reminders(memory, f"{champion} {opponent or ''}".strip(), limit=2, champion=champion, mode=gm.id)
    mistakes = [m for m in mistakes if game_modes.fits(m.text, gm)]
    brief.personal = [m.text for m in mistakes]
    try:
        remembered = await memory.recent(limit=500)
    except Exception as exc:  # noqa: BLE001  the statistics of the brief do not need the player's memory
        log.warning("brief: player memory unavailable (%s)", type(exc).__name__)
        remembered = []
    mine = [m for m in remembered if game_modes.same_mode(m.mode, gm) and m.champion == champion]
    tracked = knowledge.track(mine, played=await _played(session, user_id, gm, champion), limit=1)
    brief.recurring = [c.text for c in tracked[0].categories if c.streak >= 2][:2] if tracked else []
    vs = lessons.archetype_tags(opponent, tags=static.tags, ranges=static.ranges, role=role,
                                own=champion) if static and gm.roles else []
    brief.lessons = lessons.for_brief(role=role, categories=[m.category for m in mistakes],
                                      tags=knowledge.tags(brief) + vs, phase="loading", limit=3, mode=gm.id)
    return await knowledge.summarise(player_llm(request.app.state, request.state.subscription_tier, user_id, "champion_brief"), brief,
                                     timeout=s.gemini_question_timeout)


CHAMP = r"^[A-Za-z0-9' .&]+$"
ROLE = r"^(TOP|JUNGLE|MIDDLE|BOTTOM|UTILITY)$"


@router.get("/lessons", response_model=list[lessons.Lesson])
async def coach_lessons(
    request: Request,
    role: str | None = Query(default=None, pattern=ROLE),
    category: list[str] = Query(default=[]),
    tag: list[str] = Query(default=[]),
    phase: str | None = Query(default=None, pattern=r"^(champ_select|loading|death|postgame)$"),
    topic: str | None = Query(default=None, max_length=24),
    limit: int = Query(default=5, ge=1, le=50),
    champion: str | None = Query(default=None, max_length=32, pattern=CHAMP),
    opponent: str | None = Query(default=None, max_length=32, pattern=CHAMP),
    mode: str | None = Query(default=None, pattern=MODE),
    queue_id: int | None = Query(default=None, ge=0, le=100000),
) -> list[lessons.Lesson]:
    """The macro / micro textbook: lessons for a role, a mistake category, a measured tag
    (early, late, hard_matchup, easy_matchup, vs_*) and the screen they are shown on.
    With `opponent` the lesson for that opponent's type (assassin, mage, tank, ...) comes first.
    `mode` / `queue_id`: only lessons that are true in that mode (default Summoner's Rift)."""
    gm = _mode(mode, queue_id)
    tags = tag[:5]
    if not gm.roles:
        role, opponent = None, None
    if opponent:
        try:
            static = await request.app.state.ddragon.load()
            tags = lessons.archetype_tags(opponent, tags=static.tags, ranges=static.ranges, role=role,
                                          own=champion) + tags
        except Exception:  # noqa: BLE001  without Data Dragon the lessons still work, just not per opponent
            pass
        return lessons.for_brief(role=role, categories=category[:5], tags=tags, phase=phase or "champ_select",
                                 limit=limit, mode=gm.id)
    return lessons.pick(role=role, categories=category[:5], tags=tags, phase=phase, topic=topic, limit=limit,
                        mode=gm.id)


@router.get("/counters", response_model=knowledge.Counters)
async def coach_counters(
    request: Request,
    champion: str = Query(min_length=1, max_length=32, pattern=CHAMP),
    role: str = Query(pattern=ROLE),
    platform: str | None = Query(default=None, pattern=PLATFORM),
    session: AsyncSession = Depends(db_session),
    redis: Redis = Depends(redis_client),
    user_id: uuid.UUID = Depends(paid_user_id),
) -> knowledge.Counters:
    """Lane opponents the champion does worst and best against in the Challenger/GM sample
    (Summoner's Rift ranked), on the player's server or, with too few games there, its region
    or every server (`scope`)."""
    s = request.app.state.settings
    plat = await _platform(session, user_id, platform)

    async def build():
        return (await knowledge.counters(session, champion, role, min_games=s.knowledge_min_games,
                                         platform=plat)).model_dump()

    return knowledge.Counters(**await _cached(redis, f"counters:v2:{plat}:{champion}:{role}:{s.knowledge_min_games}",
                                              s.meta_cache_ttl, build))


@router.get("/matchup", response_model=knowledge.MatchupSetup)
async def coach_matchup(
    request: Request,
    champion: str = Query(min_length=1, max_length=32, pattern=CHAMP),
    role: str = Query(pattern=ROLE),
    opponent: str = Query(min_length=1, max_length=32, pattern=CHAMP),
    platform: str | None = Query(default=None, pattern=PLATFORM),
    session: AsyncSession = Depends(db_session),
    redis: Redis = Depends(redis_client),
    user_id: uuid.UUID = Depends(paid_user_id),
) -> knowledge.MatchupSetup:
    """Champ select / loading screen: runes (keystone + secondary tree), summoner spells and counter
    items against this lane opponent, counted from the Challenger/GM sample (Summoner's Rift ranked)
    and compared with the champion's games in general, plus hand-written lessons for this
    opponent's type, wards, map control and tactics. Not for in-game notifications."""
    s = request.app.state.settings
    plat = await _platform(session, user_id, platform)
    try:
        static = await request.app.state.ddragon.load()
    except Exception:  # noqa: BLE001  names are nice to have, the ids work without them
        static = None

    async def build():
        return (await knowledge.matchup_setup(session, champion, role, opponent, static=static,
                                              min_games=s.knowledge_min_games, platform=plat)).model_dump()

    res = knowledge.MatchupSetup(**await _cached(
        redis, f"matchup:v1:{plat}:{champion}:{role}:{opponent}:{s.knowledge_min_games}", s.meta_cache_ttl, build))
    tags = lessons.archetype_tags(opponent, tags=static.tags, ranges=static.ranges, role=role,
                                  own=champion) if static else []
    if res.diff is not None:
        tags += ["hard_matchup"] if res.diff <= -0.02 else ["easy_matchup"] if res.diff >= 0.02 else []
    picked = lessons.for_brief(role=role, categories=[], tags=tags, phase="champ_select", limit=2)
    for topic in ("vision", "map", "tactics"):
        for les in lessons.pick(role=role, topic=topic, tags=tags, phase="champ_select", limit=1):
            if les not in picked:
                picked.append(les)
    res.lessons = picked[:5]
    return res


@router.get("/counter-picks", response_model=list[knowledge.PoolPick])
async def coach_counter_picks(
    request: Request,
    enemy: str = Query(min_length=1, max_length=32, pattern=CHAMP),
    role: str = Query(pattern=ROLE),
    pool: str = Query(min_length=1, max_length=600, pattern=r"^[A-Za-z0-9' .&,]+$"),
    platform: str | None = Query(default=None, pattern=PLATFORM),
    session: AsyncSession = Depends(db_session),
    user_id: uuid.UUID = Depends(paid_user_id),
) -> list[knowledge.PoolPick]:
    """Which of the player's OWN champions (comma-separated `pool`, sent by the app) does best
    against `enemy` in this role. Nothing outside the pool is ever suggested. Per server first."""
    names = [c.strip() for c in pool.split(",") if c.strip()][:20]
    plat = await _platform(session, user_id, platform)
    return await knowledge.pool_vs(session, enemy, role, names, min_games=request.app.state.settings.knowledge_min_games,
                                   platform=plat)


@router.get("/progress", response_model=knowledge.Progress)
async def coach_progress(
    window: int = Query(default=5, ge=2, le=20),
    mode: str | None = Query(default=None, pattern=MODE),
    queue_id: int | None = Query(default=None, ge=0, le=100000),
    champion: str | None = Query(default=None, max_length=32, pattern=CHAMP),
    session: AsyncSession = Depends(db_session),
    memory: PlayerMemory = Depends(player_memory),
    user_id: uuid.UUID = Depends(paid_user_id),
) -> knowledge.Progress:
    """Tracks the player's progress: each mistake category in the last `window` analysed games
    against the `window` before, plus lessons for what keeps coming back. One mode at a time
    (default Summoner's Rift): ARAM games don't mix into the Rift trend. `champion` narrows it to
    one champion. Analysed games where post-game found nothing count as clean games."""
    gm = _mode(mode, queue_id)
    mine = [m for m in await memory.recent(limit=500) if game_modes.same_mode(m.mode, gm)
            and (champion is None or m.champion == champion)]
    played = [(mid, at) for mid, _, at in await _played(session, user_id, gm, champion)]
    res = knowledge.progress(mine, window=window, played=played)
    order = [t.category for t in res.categories if t.recent > 0]
    res.lessons = lessons.pick(categories=order, phase="postgame", limit=3, mode=gm.id) if order else []
    return res


@router.get("/mistakes/tracking", response_model=list[knowledge.ChampionTrack])
async def coach_mistake_tracking(
    window: int = Query(default=3, ge=2, le=10),
    mode: str | None = Query(default=None, pattern=MODE),
    queue_id: int | None = Query(default=None, ge=0, le=100000),
    champion: str | None = Query(default=None, max_length=32, pattern=CHAMP),
    session: AsyncSession = Depends(db_session),
    memory: PlayerMemory = Depends(player_memory),
    user_id: uuid.UUID = Depends(paid_user_id),
) -> list[knowledge.ChampionTrack]:
    """The same mistake from game to game, per champion and per mode: how many games in a row it
    came back (`streak`) and which ones stopped (`fixed`). Numbers are counts of the player's own
    analysed games, nothing else."""
    gm = _mode(mode, queue_id)
    mine = [m for m in await memory.recent(limit=500) if game_modes.same_mode(m.mode, gm)
            and (champion is None or m.champion == champion)]
    return knowledge.track(mine, played=await _played(session, user_id, gm, champion), window=window)


@router.get("/division", response_model=divisions.DivisionReport)
async def coach_division(
    request: Request,
    tier: str | None = Query(default=None, max_length=12, pattern=r"^[A-Za-z]+$"),
    role: str | None = Query(default=None, pattern=ROLE),
    champion: str | None = Query(default=None, max_length=32, pattern=CHAMP),
    platform: str | None = Query(default=None, pattern=PLATFORM),
    mode: str | None = Query(default=None, pattern=MODE),
    queue_id: int | None = Query(default=None, ge=0, le=100000),
    games: int = Query(default=20, ge=3, le=50),
    session: AsyncSession = Depends(db_session),
    redis: Redis = Depends(redis_client),
    user_id: uuid.UUID = Depends(paid_user_id),
) -> divisions.DivisionReport:
    """Advice by division: the player's last `games` analysed games against players of the SAME
    division (medians and the top quarter, per role and champion when there are enough games), the
    category to work on first, and lessons for that rank. `tier` (IRON..CHALLENGER) comes from the
    app; without it the rank is read from Riot (League-V4, cached 6 h). Ranked Summoner's Rift only."""
    s = request.app.state.settings
    gm = _mode(mode, queue_id)
    if tier and divisions.normalize(tier) is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "unknown_tier")
    report = divisions.DivisionReport(tier=None, mode=gm.id, role=role, champion=champion)
    if not gm.is_rift:
        report.note = f"{gm.name} nema divizije: poređenje po diviziji postoji samo za rangirani Summoner's Rift."
        return report
    plat = await _platform(session, user_id, platform)
    t, div = await divisions.player_tier(session=session, redis=redis, riot=getattr(request.app.state, "riot", None),
                                         user_id=user_id, platform=plat, given=tier)
    if t is None:
        report.note = "Rang nije poznat (nema rangiranih partija ili Riot nije odgovorio): pošalji tier iz aplikacije."
        return report
    group = divisions.group_of(t)
    report.tier, report.division, report.group = t, div, group
    report.focus_order = list(divisions.FOCUS_ORDER[group])

    async def build():
        b = await divisions.benchmark(session, t, role=role, champion=champion, platform=plat,
                                      min_games=s.knowledge_min_games)
        return b.model_dump() if b else None

    cached = await _cached(redis, f"division:v1:{plat}:{t}:{role}:{champion}:{s.knowledge_min_games}",
                           s.meta_cache_ttl, build)
    report.benchmark = divisions.Benchmark(**cached) if cached else None
    report.mine = await divisions.my_stats(session, user_id, mode=gm, role=role, champion=champion, limit=games)
    if report.benchmark and report.mine.games:
        report.comparisons = divisions.compare(report.mine, report.benchmark)
    elif not report.benchmark:
        report.note = (f"Za {divisions.TIER_NAMES[t]} još nema dovoljno partija u RiftSense uzorku; "
                       "savjeti su po onome što na tom rangu najčešće odlučuje partije.")
    elif not report.mine.games:
        report.note = "Još nema tvojih analiziranih partija za poređenje (analiza posle meča ih dodaje)."
    report.focus = divisions.focus(report.comparisons, t)
    tag = f"div_{group}"
    picked = lessons.pick(role=role, tags=[tag], phase="postgame", limit=2, mode=gm.id)
    picked = [les for les in picked if tag in les.tags]
    for les in lessons.pick(role=role, categories=[report.focus], phase="postgame", limit=3, mode=gm.id):
        if les not in picked:
            picked.append(les)
    report.lessons = picked[:3]
    report.summary = divisions.summary(report)
    return report


class CoverageRow(BaseModel):
    platform: str
    name: str
    mode: str
    games: int


class Coverage(BaseModel):
    days: int
    rows: list[CoverageRow]
    collecting: list[str]  # servers the meta collector samples now (META_PLATFORMS)


@router.get("/coverage", response_model=Coverage)
async def coach_coverage(
    request: Request,
    days: int = Query(default=30, ge=1, le=90),
    session: AsyncSession = Depends(db_session),
    redis: Redis = Depends(redis_client),
) -> Coverage:
    """How many sampled games every server has per mode: shows where the Coach's numbers are the
    server's own and where they fall back to the region or to every server."""
    s = request.app.state.settings
    since = datetime.now(UTC) - timedelta(days=days)
    by_queue = {q: m.id for m in game_modes.MODES.values() for q in m.stats_queues}

    async def build():
        rows = (await session.execute(
            select(MetaGame.platform, MetaGame.queue_id, func.count())
            .where(MetaGame.played_at >= since).group_by(MetaGame.platform, MetaGame.queue_id)
        )).all()
        agg: dict[tuple[str, str], int] = {}
        for plat, q, n in rows:
            m = by_queue.get(int(q))
            if m:
                agg[(plat, m)] = agg.get((plat, m), 0) + int(n)
        return Coverage(days=days, collecting=list(s.meta_platforms), rows=[
            CoverageRow(platform=p, name=regions.PLATFORM_NAMES.get(p, p.upper()), mode=m, games=n)
            for (p, m), n in sorted(agg.items(), key=lambda kv: (kv[0][0], -kv[1]))
        ]).model_dump()

    return Coverage(**await _cached(redis, f"coverage:{days}", s.meta_cache_ttl, build))


@router.post("/memory/mistakes", response_model=MistakeOut, status_code=status.HTTP_201_CREATED)
async def add_mistake(body: MistakeIn, memory: PlayerMemory = Depends(player_memory)) -> MistakeOut:
    return await memory.add_mistake(body)


@router.get("/memory/mistakes", response_model=list[MistakeOut])
async def list_mistakes(
    limit: int = Query(default=20, ge=1, le=100), memory: PlayerMemory = Depends(player_memory)
) -> list[MistakeOut]:
    return await memory.recent(limit=limit)


@router.get("/memory/search", response_model=list[MistakeOut])
async def search_mistakes(
    q: str = Query(min_length=2, max_length=500),
    champion: str | None = None,
    limit: int = Query(default=5, ge=1, le=50),
    memory: PlayerMemory = Depends(player_memory),
) -> list[MistakeOut]:
    return await memory.search(q, limit=limit, champion=champion)


@router.delete("/memory/mistakes", status_code=status.HTTP_204_NO_CONTENT)
async def clear_mistakes(memory: PlayerMemory = Depends(player_memory)) -> None:
    await memory.delete_all()
