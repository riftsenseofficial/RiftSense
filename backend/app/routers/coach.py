"""AI Coach routes. Everything here sits behind PaywallMiddleware (/api/v1/coach)."""

import json

from fastapi import APIRouter, Depends, Query, Request, status
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.deps import db_session, player_memory, redis_client
from app.schemas import ChampionMeta, ChampionStat, MistakeIn, MistakeOut
from app.services import knowledge, lessons, meta
from app.services.tierlist import latest_meta_patch
from app.services.memory import PlayerMemory

router = APIRouter(prefix="/api/v1/coach", tags=["coach"])


async def _cached(redis: Redis, key: str, ttl: int, build):
    hit = await redis.get(key)
    if hit is not None:
        return json.loads(hit)
    value = await build()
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
    session: AsyncSession = Depends(db_session),
    redis: Redis = Depends(redis_client),
    memory: PlayerMemory = Depends(player_memory),
) -> knowledge.Brief:
    """Champ select / loading screen brief: verified facts from the Challenger/GM sample, the
    player's own past mistakes on this champion, and a short summary (Gemini wording only
    when every number in it is in the facts). Not meant for in-game notifications."""
    s = request.app.state.settings
    patch = await latest_meta_patch(session)

    try:
        static = await request.app.state.ddragon.load()
    except Exception:  # noqa: BLE001  item names and classes are nice to have, the facts work without them
        static = None

    async def build():
        res = await knowledge.champion_facts(session, champion, role=role, opponent=opponent, patch=patch,
                                             static=static, min_games=s.knowledge_min_games)
        return res.model_dump()

    brief = knowledge.Brief(**await _cached(redis, f"brief:{champion}:{role}:{opponent}:{patch}:{s.knowledge_min_games}",
                                            s.meta_cache_ttl, build))
    mistakes = await memory.search(f"{champion} {opponent or ''}".strip(), limit=2, champion=champion)
    brief.personal = [m.text for m in mistakes]
    vs = lessons.archetype_tags(opponent, tags=static.tags, ranges=static.ranges, role=role,
                                own=champion) if static else []
    brief.lessons = lessons.for_brief(role=role, categories=[m.category for m in mistakes],
                                      tags=knowledge.tags(brief) + vs, phase="loading", limit=3)
    return await knowledge.summarise(getattr(request.app.state, "llm", None), brief,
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
) -> list[lessons.Lesson]:
    """The macro / micro textbook: lessons for a role, a mistake category, a measured tag
    (early, late, hard_matchup, easy_matchup, vs_*) and the screen they are shown on.
    With `opponent` the lesson for that opponent's type (assassin, mage, tank, ...) comes first."""
    tags = tag[:5]
    if opponent:
        try:
            static = await request.app.state.ddragon.load()
            tags = lessons.archetype_tags(opponent, tags=static.tags, ranges=static.ranges, role=role,
                                          own=champion) + tags
        except Exception:  # noqa: BLE001  without Data Dragon the lessons still work, just not per opponent
            pass
        return lessons.for_brief(role=role, categories=category[:5], tags=tags, phase=phase or "champ_select",
                                 limit=limit)
    return lessons.pick(role=role, categories=category[:5], tags=tags, phase=phase, topic=topic, limit=limit)


@router.get("/counters", response_model=knowledge.Counters)
async def coach_counters(
    request: Request,
    champion: str = Query(min_length=1, max_length=32, pattern=CHAMP),
    role: str = Query(pattern=ROLE),
    session: AsyncSession = Depends(db_session),
    redis: Redis = Depends(redis_client),
) -> knowledge.Counters:
    """Lane opponents the champion does worst and best against in the Challenger/GM sample."""
    s = request.app.state.settings

    async def build():
        return (await knowledge.counters(session, champion, role, min_games=s.knowledge_min_games)).model_dump()

    return knowledge.Counters(**await _cached(redis, f"counters:{champion}:{role}:{s.knowledge_min_games}",
                                              s.meta_cache_ttl, build))


@router.get("/counter-picks", response_model=list[knowledge.PoolPick])
async def coach_counter_picks(
    request: Request,
    enemy: str = Query(min_length=1, max_length=32, pattern=CHAMP),
    role: str = Query(pattern=ROLE),
    pool: str = Query(min_length=1, max_length=600, pattern=r"^[A-Za-z0-9' .&,]+$"),
    session: AsyncSession = Depends(db_session),
) -> list[knowledge.PoolPick]:
    """Which of the player's OWN champions (comma-separated `pool`, sent by the app) does best
    against `enemy` in this role. Nothing outside the pool is ever suggested."""
    names = [c.strip() for c in pool.split(",") if c.strip()][:20]
    return await knowledge.pool_vs(session, enemy, role, names, min_games=request.app.state.settings.knowledge_min_games)


@router.get("/progress", response_model=knowledge.Progress)
async def coach_progress(
    window: int = Query(default=5, ge=2, le=20),
    memory: PlayerMemory = Depends(player_memory),
) -> knowledge.Progress:
    """Tracks the player's progress: each mistake category in the last `window` analysed games
    against the `window` before, plus lessons for what keeps coming back."""
    res = knowledge.progress(await memory.recent(limit=500), window=window)
    order = [t.category for t in res.categories if t.recent > 0]
    res.lessons = lessons.pick(categories=order, phase="postgame", limit=3) if order else []
    return res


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
