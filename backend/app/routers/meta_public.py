"""Public meta endpoints for the Home screen's Live Meta & Patch Highlights (no login, no paywall).

GET  /api/v1/meta/tierlist    tier list (per role for ranked, per mode otherwise) from sampled
                              Challenger / Grandmaster games: ?mode=ranked|aram|aram_mayhem|urf|arena|arena_3v3
GET  /api/v1/meta/modes       the modes and whether each one has a queue configured
GET  /api/v1/meta/builds      real spells / rune pages / finished items of one champion (ranked solo)
GET  /api/v1/meta/status      how much has been sampled so far
POST /api/v1/meta/smart-items v2.4.0 item ranking: Bayesian WR delta + enemy threat matrix
                              (+ live gold / KDA of the enemies when given)
POST /api/v1/meta/patch-tip   short AI tip for one patch change
"""

from __future__ import annotations

import json
from typing import Literal

from fastapi import APIRouter, Depends, Query, Request
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.cache import keep, peek
from app.deps import db_session
from app.models import MetaGame
from app.net import client_ip, over_limit
from app.services.allowance import for_purpose
from app.services.item_scoring import (
    EnemyComp,
    LiveEnemy,
    explain,
    live_threat_shares,
    live_weights,
    score_items,
    threat_weights,
)
from app.services.meta_collector import ROLES, STATUS_KEY
from app.services.patch_tips import patch_tip
from app.services.tierlist import build_stats, build_tierlist, display_patch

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
    tier: Literal["S+", "S", "A", "B", "C", "D"]


class TierList(BaseModel):
    mode: str = "ranked"
    available: bool = Field(True, description="False when the mode has no queue configured yet")
    patch: str | None = Field(description="Riot API patch, e.g. 16.23")
    display_patch: str | None = Field(description="Patch as players see it, e.g. 26.23")
    games: int = Field(description="Sampled games in this patch")
    platforms: list[str]
    sample_ok: bool = Field(description="False while the sample is still small")
    min_games: int
    source: str = "Riot Match-V5, Challenger + Grandmaster games"
    roles: dict[str, list[TierEntry]]
    champion_roles: dict[str, list[str]] = Field(description="Roles a champion is really played in")


Mode = Literal["ranked", "aram", "aram_mayhem", "urf", "arena", "arena_3v3"]


@router.get("/tierlist", response_model=TierList)
async def tierlist(
    request: Request,
    patch: str | None = Query(None, max_length=10, pattern=r"^\d+\.\d+$"),
    role: Role | None = None,
    mode: Mode = "ranked",
    session: AsyncSession = Depends(db_session),
) -> TierList:
    s = request.app.state.settings
    redis = request.app.state.redis
    key = f"meta:tierlist:{mode}:{patch or 'latest'}"
    cached = await peek(redis, key)
    if cached:
        data = json.loads(cached)
    else:
        ranked = mode == "ranked"
        data = await build_tierlist(session, patch=patch, mode=mode, queues=s.meta_modes.get(mode, []),
                                    min_games=s.meta_tier_min_games if ranked else s.meta_side_min_games,
                                    role_share=s.meta_role_share, sample_ok=s.meta_sample_ok if ranked else s.meta_sample_ok // 3)
        await keep(redis, key, json.dumps(data), s.meta_tierlist_cache_ttl)
    if role and mode == "ranked":
        data = {**data, "roles": {role: data["roles"].get(role, [])}}
    return TierList(**data)


@router.get("/modes")
async def modes(request: Request) -> dict:
    s = request.app.state.settings
    return {"modes": [{"id": m, "queues": q, "available": bool(q)} for m, q in s.meta_modes.items()]}


@router.get("/builds")
async def builds(
    request: Request,
    champion_key: int = Query(..., ge=1, le=100000),
    role: Role | None = None,
    patch: str | None = Query(None, max_length=10, pattern=r"^\d+\.\d+$"),
    session: AsyncSession = Depends(db_session),
) -> dict:
    s = request.app.state.settings
    redis = request.app.state.redis
    key = f"meta:builds:{champion_key}:{role or 'any'}:{patch or 'latest'}"
    cached = await peek(redis, key)
    if cached:
        return json.loads(cached)
    data = await build_stats(session, champion_key=champion_key, role=role, patch=patch,
                             min_games=s.meta_build_min_games, queues=s.meta_modes.get("ranked", [420]))
    await keep(redis, key, json.dumps(data), s.meta_tierlist_cache_ttl)
    return data


@router.get("/status")
async def status(request: Request, session: AsyncSession = Depends(db_session)) -> dict:
    s = request.app.state.settings
    rows = (await session.execute(
        select(MetaGame.patch, func.count()).group_by(MetaGame.patch).order_by(func.max(MetaGame.played_at).desc())
    )).all()
    raw = await peek(request.app.state.redis, STATUS_KEY)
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
                                    role_share=s.meta_role_share, sample_ok=s.meta_sample_ok,
                                    queues=s.meta_modes.get("ranked", [420]))
        want = _norm(body.name)
        for r in ROLES:
            for e in data["roles"][r]:
                if _norm(e["champion"]) == want:
                    stats.append({**e, "role": r})
    # Public, so one address must not use up the day's texts for everybody.
    many = await over_limit(request.app.state.redis, f"meta:tip:ip:{client_ip(request)}", s.meta_tip_per_ip, 600)
    out = await patch_tip(body.model_dump(), stats, redis=request.app.state.redis, llm=None if many else for_purpose(request.app.state.llm, "patch_tip"),
                          daily_limit=s.meta_tip_daily_limit, cache_days=s.meta_tip_cache_days)
    return TipOut(**out)


# ------------------------------------------------------------------------- v2.4.0 smart items


class EnemyCompIn(BaseModel):
    picked: int = Field(0, ge=0, le=5)
    ad_share: float = Field(50, ge=0, le=100)
    ap_share: float = Field(50, ge=0, le=100)
    tanks: int = Field(0, ge=0, le=5)
    healers: int = Field(0, ge=0, le=5)
    burst: int = Field(0, ge=0, le=5)
    mobile: int = Field(0, ge=0, le=5)


class LiveEnemyIn(BaseModel):
    champion: str = Field(min_length=1, max_length=40)
    gold: float = Field(0, ge=0, le=100000)
    kills: int = Field(0, ge=0, le=200)
    deaths: int = Field(0, ge=0, le=200)
    assists: int = Field(0, ge=0, le=200)
    ap_share: float = Field(50, ge=0, le=100)
    healer: bool = False
    tank: bool = False
    burst: bool = False
    mobile: bool = False


class SmartItemsIn(BaseModel):
    champion_key: int = Field(ge=1, le=100000)
    role: Role | None = None
    patch: str | None = Field(None, max_length=10, pattern=r"^\d+\.\d+$")
    enemy: EnemyCompIn = EnemyCompIn()
    live: list[LiveEnemyIn] = Field(default_factory=list, max_length=5)
    owned: list[int] = Field(default_factory=list, max_length=7)


@router.post("/smart-items")
async def smart_items(body: SmartItemsIn, request: Request, session: AsyncSession = Depends(db_session)) -> dict:
    """Meta items of one champion ranked by real contribution to winning, adapted to the enemy."""
    s = request.app.state.settings
    stats = await build_stats(session, champion_key=body.champion_key, role=body.role, patch=body.patch,
                              min_games=1, queues=s.meta_modes.get("ranked", [420]))
    base = stats["wins"] / stats["games"] if stats["games"] else 0.5
    if body.live:
        live = [LiveEnemy(**e.model_dump()) for e in body.live]
        weights, threats, layer = live_weights(live), live_threat_shares(live), "live"
    else:
        weights, threats, layer = threat_weights(EnemyComp(**body.enemy.model_dump())), [], "draft"
    owned = set(body.owned)
    rows = [r for r in score_items(stats["items"], base_wr=base, weights=weights) if r["id"] not in owned]
    for r in rows:
        r["reason"] = explain(r, weights)
    return {
        "champion_key": body.champion_key,
        "role": body.role,
        "patch": stats["patch"],
        "display_patch": stats["display_patch"],
        "games": stats["games"],
        "base_win_rate": round(base, 4),
        "source": "Riot Match-V5, Challenger + Grandmaster games (RiftSense sample)",
        "layer": layer,
        "weights": weights,
        "threats": threats,
        "items": rows[:15],
        "next_two": rows[:2],
    }
