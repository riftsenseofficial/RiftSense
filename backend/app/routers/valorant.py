"""VALORANT module of the desktop app (v2.8.0). Public, no login: the data carries no user secrets.

GET /api/v1/valorant/status                  which source answers (preview / riot), the catalog sizes and the match sampler's last cycle
GET /api/v1/valorant/agents/stats            ?rank=all|immortal+|Iron..Radiant &map=all|<map id>
GET /api/v1/valorant/leaderboard             ?region=eu|na|ap|kr|latam|br &act=Current act|...
GET /api/v1/valorant/players/{name}/{tag}    ?region=...   player profile (overview, matches, agents, maps, weapons)
GET /api/v1/valorant/tactical/plan           ?agent=&map=&side=   extension point for the Tactical Advisor

The VALORANT production key stays server-side (VALORANT_API_KEY). Without it every answer is the
built-in preview, marked `source: "preview"`; see app/services/valorant.py.
"""

from __future__ import annotations

import json
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Path, Query, Request

from app.services.valorant import (
    ACTS,
    AGENTS,
    MAPS,
    RANK_FILTERS,
    REGIONS,
    WEAPONS,
    NullTacticalAdvisor,
    TacticalAdvisor,
    ValorantProvider,
    make_provider,
)
from app.services.valorant_collector import STATUS_KEY as VAL_STATUS_KEY

router = APIRouter(prefix="/api/v1/valorant", tags=["valorant"])

Region = Literal["eu", "na", "ap", "kr", "latam", "br"]


def _provider(request: Request) -> ValorantProvider:
    state = request.app.state
    provider = getattr(state, "valorant", None)
    if provider is None:
        settings = state.settings
        provider = make_provider(
            getattr(state, "http", None), settings.valorant_api_key, getattr(state, "sessionmaker", None),
            getattr(state, "redis", None), settings.valorant_min_matches, settings.valorant_stats_cache_ttl,
        )
        state.valorant = provider
    return provider


def _advisor(request: Request) -> TacticalAdvisor:
    return getattr(request.app.state, "valorant_advisor", None) or NullTacticalAdvisor()


@router.get("/status")
async def status(request: Request) -> dict[str, Any]:
    p = _provider(request)
    collector = None
    redis = getattr(request.app.state, "redis", None)
    if redis is not None:
        raw = await redis.get(VAL_STATUS_KEY)
        collector = json.loads(raw) if raw else None
    return {
        "source": p.source,
        "agents": len(AGENTS),
        "maps": len(MAPS),
        "weapons": len(WEAPONS),
        "acts": ACTS,
        "regions": REGIONS,
        "tacticalAdvisor": _advisor(request).available,
        "collector": collector,
    }


@router.get("/agents/stats")
async def agent_stats(request: Request, rank: str = Query("all"), map: str = Query("all")) -> dict[str, Any]:  # noqa: A002
    if rank not in RANK_FILTERS:
        raise HTTPException(422, "unknown rank")
    if map != "all" and map not in MAPS:
        raise HTTPException(422, "unknown map")
    return await _provider(request).agent_stats(rank, map)


@router.get("/leaderboard")
async def leaderboard(request: Request, region: Region = "eu", act: str = Query(ACTS[0])) -> dict[str, Any]:
    if act not in ACTS:
        raise HTTPException(422, "unknown act")
    return await _provider(request).leaderboard(region, act)


@router.get("/players/{name}/{tag}")
async def player(
    request: Request,
    name: str = Path(min_length=3, max_length=16),
    tag: str = Path(min_length=2, max_length=5, pattern=r"^[A-Za-z0-9]+$"),
    region: Region = "eu",
) -> dict[str, Any]:
    return await _provider(request).profile(name, tag, region)


@router.get("/tactical/plan")
async def tactical_plan(request: Request, agent: str, map: str, side: Literal["attack", "defense"] = "attack") -> dict[str, Any]:  # noqa: A002
    if agent not in AGENTS or map not in MAPS:
        raise HTTPException(422, "unknown agent or map")
    return await _advisor(request).plan(agent, map, side)
