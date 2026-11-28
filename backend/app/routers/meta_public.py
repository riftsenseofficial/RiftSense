"""Public meta endpoints for the Home screen's Live Meta & Patch Highlights (no login, no paywall).

GET  /api/v1/meta/tierlist    tier list per role from sampled Challenger / Grandmaster games
GET  /api/v1/meta/status      how much has been sampled so far
POST /api/v1/meta/patch-tip   short AI tip for one patch change
"""

from __future__ import annotations

import json
from typing import Literal

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.deps import db_session
from app.models import MetaGame
from app.services.meta_collector import ROLES, STATUS_KEY
from app.services.patch_tips import patch_tip
from app.services.tierlist import build_tierlist, display_patch

router = APIRouter(prefix="/api/v1/meta", tags=["meta"])

Role = Literal["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"]


class TierEntry(BaseModel):
    champion: str
    champion_key: int
    games: int
    wins: int
    win_rate: float
    pick_rate: float
    ban_rate: float
    score: float
    tier: Literal["S+", "S", "A", "B"]


class TierList(BaseModel):
    patch: str | None = Field(description="Riot API patch, e.g. 16.23")
    display_patch: str | None = Field(description="Patch as players see it, e.g. 26.23")
    games: int = Field(description="Sampled games in this patch")
    platforms: list[str]
    sample_ok: bool = Field(description="False while the sample is still small")
    min_games: int
    source: str = "Riot Match-V5, ranked solo, Challenger + Grandmaster"
    roles: dict[str, list[TierEntry]]
    champion_roles: dict[str, list[str]] = Field(description="Roles a champion is really played in")


@router.get("/tierlist", response_model=TierList)
async def tierlist(
    request: Request,
    patch: str | None = Query(None, max_length=10, pattern=r"^\d+\.\d+$"),
    role: Role | None = None,
    session: AsyncSession = Depends(db_session),
) -> TierList:
    s = request.app.state.settings
    redis = request.app.state.redis
    key = f"meta:tierlist:{patch or 'latest'}"
    cached = await redis.get(key)
    if cached:
        data = json.loads(cached)
    else:
        data = await build_tierlist(session, patch=patch, min_games=s.meta_tier_min_games,
                                    role_share=s.meta_role_share, sample_ok=s.meta_sample_ok)
        await redis.set(key, json.dumps(data), ex=s.meta_tierlist_cache_ttl)
    if role:
        data = {**data, "roles": {role: data["roles"].get(role, [])}}
    return TierList(**data)


@router.get("/status")
async def status(request: Request, session: AsyncSession = Depends(db_session)) -> dict:
    s = request.app.state.settings
    rows = (await session.execute(
        select(MetaGame.patch, func.count()).group_by(MetaGame.patch).order_by(func.max(MetaGame.played_at).desc())
    )).all()
    raw = await request.app.state.redis.get(STATUS_KEY)
    return {
        "collector_enabled": bool(s.meta_collector_enabled and s.riot_api_key),
        "platforms": s.meta_platforms,
        "patches": [{"patch": p, "display_patch": display_patch(p), "games": n} for p, n in rows],
        "collector": json.loads(raw) if raw else None,
    }


class ChangeLine(BaseModel):
    group: str | None = Field(None, max_length=80)
    attr: str = Field("", max_length=100)
    before: str | None = Field(None, max_length=160)
    after: str | None = Field(None, max_length=160)


class TipIn(BaseModel):
    game: Literal["lol", "tft"] = "lol"
    patch: str = Field(max_length=10, pattern=r"^\d+\.\d+$")
    name: str = Field(min_length=1, max_length=40)
    kind: Literal["champion", "item", "unit", "trait", "augment", "other"] = "champion"
    tag: Literal["buff", "nerf", "adjusted", "new"]
    changes: list[ChangeLine] = Field(min_length=1, max_length=15)


class TipOut(BaseModel):
    title: str
    text: str
    source: Literal["gemini", "rules"]


def _norm(name: str) -> str:
    return "".join(ch for ch in name.lower() if ch.isalnum())


@router.post("/patch-tip", response_model=TipOut)
async def tip(body: TipIn, request: Request, session: AsyncSession = Depends(db_session)) -> TipOut:
    s = request.app.state.settings
    stats: list[dict] = []
    if body.game == "lol" and body.kind == "champion":
        data = await build_tierlist(session, patch=None, min_games=s.meta_tier_min_games,
                                    role_share=s.meta_role_share, sample_ok=s.meta_sample_ok)
        want = _norm(body.name)
        for r in ROLES:
            for e in data["roles"][r]:
                if _norm(e["champion"]) == want:
                    stats.append({**e, "role": r})
    out = await patch_tip(body.model_dump(), stats, redis=request.app.state.redis, llm=request.app.state.llm,
                          daily_limit=s.meta_tip_daily_limit, cache_days=s.meta_tip_cache_days)
    return TipOut(**out)
