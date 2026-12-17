"""AI Coach routes. Everything here sits behind PaywallMiddleware (/api/v1/coach)."""

import json

from fastapi import APIRouter, Depends, Query, Request, status
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.deps import db_session, player_memory, redis_client
from app.schemas import ChampionMeta, ChampionStat, MistakeIn, MistakeOut
from app.services import knowledge, meta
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

    async def build():
        try:
            static = await request.app.state.ddragon.load()
        except Exception:  # noqa: BLE001  item names are nice to have, the facts work without them
            static = None
        res = await knowledge.champion_facts(session, champion, role=role, opponent=opponent, patch=patch,
                                             static=static, min_games=s.knowledge_min_games)
        return res.model_dump()

    brief = knowledge.Brief(**await _cached(redis, f"brief:{champion}:{role}:{opponent}:{patch}:{s.knowledge_min_games}",
                                            s.meta_cache_ttl, build))
    mistakes = await memory.search(f"{champion} {opponent or ''}".strip(), limit=2, champion=champion)
    brief.personal = [m.text for m in mistakes]
    return await knowledge.summarise(getattr(request.app.state, "llm", None), brief,
                                     timeout=s.gemini_question_timeout)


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
