"""Game data updates (docs/PATCH_UPDATE_SYSTEM.md).

  GET  /api/v1/gamedata/manifest            public: what is out, for the app
  GET  /api/v1/gamedata/packs/{sha256}      public: one published pack (gzip, never changes)
  ...  /api/v1/gamedata/worker/*            the update job (X-Worker-Key): reads the state, hands in releases
  ...  /api/v1/admin/gamedata/*             a person (X-Admin-Key): review, publish, roll back
  GET  /admin/gamedata                      the dashboard (an empty page until the key is typed in)
"""

import hashlib
import json
import logging
from pathlib import Path
from typing import Literal

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi import Path as PathParam
from pydantic import BaseModel, ConfigDict, Field
from redis.exceptions import RedisError
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import undefer

from app.auth import require_admin, require_gamedata_worker
from app.cache import drop, keep, peek
from app.deps import db_session
from app.models import GameDataEvent, GameDataRelease
from app.services import gamedata as gd

log = logging.getLogger(__name__)
router = APIRouter(tags=["gamedata"])
MANIFEST_KEY = "gamedata:manifest"
MANIFEST_SECONDS = 60
VERSIONS_KEY = "gamedata:ddragon-versions"
#: The largest request of the update job: a packed file and its report.
MAX_BODY = 8 * 1024 * 1024
STATIC = Path(__file__).resolve().parent.parent / "static"


def _http(exc: gd.GameDataError) -> HTTPException:
    return HTTPException(exc.status, {"code": exc.code, "detail": exc.detail})


# ------------------------------------------------------------------ the app


@router.get("/api/v1/gamedata/manifest")
async def get_manifest(request: Request, s: AsyncSession = Depends(db_session)) -> Response:
    redis = request.app.state.redis
    body = await peek(redis, MANIFEST_KEY)
    if body is None:
        body = json.dumps(await gd.manifest(s), separators=(",", ":"))
        await keep(redis, MANIFEST_KEY, body, MANIFEST_SECONDS)
    tag = f'"{hashlib.sha256(body.encode()).hexdigest()[:32]}"'
    headers = {"ETag": tag, "Cache-Control": "public, max-age=300"}
    if request.headers.get("if-none-match") == tag:
        return Response(status_code=304, headers=headers)
    return Response(body, media_type="application/json", headers=headers)


@router.get("/api/v1/gamedata/packs/{sha256}")
async def get_pack(sha256: str = PathParam(pattern=r"^[0-9a-f]{64}$"), s: AsyncSession = Depends(db_session)) -> Response:
    r = await s.scalar(select(GameDataRelease).options(undefer(GameDataRelease.pack)).where(GameDataRelease.sha256 == sha256, GameDataRelease.status.in_(("published", "superseded"))).limit(1))
    if r is None or r.pack is None:
        raise HTTPException(404, "not_found")
    return Response(r.pack, media_type="application/json", headers={"Content-Encoding": "gzip", "ETag": f'"{sha256}"', "Cache-Control": "public, max-age=86400"})


# ------------------------------------------------------------------ the update job

worker = APIRouter(prefix="/api/v1/gamedata/worker", dependencies=[Depends(require_gamedata_worker)])


class HandIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    ddragon: str = Field(max_length=32)
    report: dict
    pack_gz: str = Field(max_length=MAX_BODY)


class CheckIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    patch: str = Field(max_length=16)
    ddragon: str = Field(max_length=32)
    build: str | None = Field(default=None, max_length=200)
    note: str = Field(max_length=300)
    run_url: str | None = Field(default=None, max_length=300, pattern=r"^https://github\.com/")
    bundled: dict[str, str] = Field(default_factory=dict, max_length=20)
    lines: dict[str, str] = Field(default_factory=dict, max_length=20)


async def _small_enough(request: Request) -> None:
    size = request.headers.get("content-length", "")
    if not size.isdigit() or int(size) > MAX_BODY:
        raise HTTPException(413, "too_large")


@worker.get("/state")
async def worker_state(s: AsyncSession = Depends(db_session)) -> dict:
    last = await s.scalar(select(GameDataEvent).where(GameDataEvent.action == "checked").order_by(GameDataEvent.id.desc()).limit(1))
    return {"releases": [gd.brief(r) for r in await gd.releases(s)], "last_check": last.detail if last else None}


@worker.get("/packs/{release_id}")
async def worker_pack(release_id: int, s: AsyncSession = Depends(db_session)) -> Response:
    r = await s.get(GameDataRelease, release_id, options=[undefer(GameDataRelease.pack)])
    if r is None or r.pack is None:
        raise HTTPException(404, "not_found")
    return Response(r.pack, media_type="application/json", headers={"Content-Encoding": "gzip"})


@worker.post("/releases", status_code=201, dependencies=[Depends(_small_enough)])
async def worker_hand_in(body: HandIn, s: AsyncSession = Depends(db_session)) -> dict:
    try:
        return gd.brief(await gd.take_in(s, sha256=body.sha256, ddragon=body.ddragon, report=body.report, pack_gz=body.pack_gz))
    except gd.GameDataError as exc:
        raise _http(exc) from exc


@worker.post("/checkins", status_code=201, dependencies=[Depends(_small_enough)])
async def worker_check_in(body: CheckIn, s: AsyncSession = Depends(db_session)) -> dict:
    s.add(GameDataEvent(actor="worker", action="checked", detail=body.model_dump()))
    await s.commit()
    return {"ok": True}


# ------------------------------------------------------------------ a person

admin = APIRouter(prefix="/api/v1/admin/gamedata", dependencies=[Depends(require_admin)])


class Publish(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    acknowledged: int = Field(ge=0)
    note: str | None = Field(default=None, max_length=500)


class Note(BaseModel):
    model_config = ConfigDict(extra="forbid")
    note: str | None = Field(default=None, max_length=500)


class Rollback(Note):
    to: int | None = None


class Mechanic(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(max_length=100)
    action: Literal["approve", "disable", "clear"]


async def _changed(request: Request) -> None:
    """After every decision: the app sees it at once, and answers about "the newest patch" are made new. The decision
    is already stored, so a Redis error only means that the old answers live until they expire (a minute, for the manifest)."""
    if not await drop(request.app.state.redis, MANIFEST_KEY):
        return
    try:
        n = await gd.clear_caches(request.app.state.redis)
    except RedisError as exc:
        log.warning("gamedata: cached answers not cleared (%s)", type(exc).__name__)
        return
    log.info("gamedata: %s cached answers cleared", n)


async def _newest(request: Request) -> str | None:
    """Newest Data Dragon version, so a new patch shows here before the update job has run."""
    redis = request.app.state.redis
    v = await peek(redis, VERSIONS_KEY)
    if v is None:
        try:
            r = await request.app.state.http.get(f"{request.app.state.settings.ddragon_base.rstrip('/')}/api/versions.json", timeout=8)
            r.raise_for_status()
            v = str(r.json()[0])
        except (httpx.HTTPError, ValueError, LookupError) as exc:
            log.warning("gamedata: version list not available (%s)", type(exc).__name__)
            return None
        await keep(redis, VERSIONS_KEY, v, 600)
    return v


@admin.get("/overview")
async def overview(request: Request, s: AsyncSession = Depends(db_session)) -> dict:
    settings = request.app.state.settings
    found = await gd.releases(s)
    events = list(await s.scalars(select(GameDataEvent).where(GameDataEvent.action != "checked").order_by(GameDataEvent.id.desc()).limit(40)))
    last = await s.scalar(select(GameDataEvent).where(GameDataEvent.action == "checked").order_by(GameDataEvent.id.desc()).limit(1))
    check = {"at": last.at.isoformat(), **last.detail} if last else None
    newest = await _newest(request)
    patch = ".".join(newest.split(".")[:2]) if newest else None
    lines = []
    for line in sorted({r.line for r in found} | set((check or {}).get("bundled", {})), key=lambda x: (x != "lol", x)):
        out = sorted((r for r in found if r.line == line and r.status == "published"), key=lambda r: gd.patch_key(r.patch), reverse=True)
        bundled = (check or {}).get("bundled", {}).get(line)
        current = out[0] if out else None
        now = current.patch if current else bundled
        lines.append({
            "line": line, "current": gd.brief(current) if current else None, "bundled": bundled,
            "waiting": [gd.brief(r) for r in found if r.line == line and r.status in ("ready", "failed")],
            "newer": patch if patch and now and gd.PATCH.match(patch) and gd.patch_key(patch) > gd.patch_key(now) else None,
            "targets": [gd.brief(r) for r in found if r.line == line and r.status in gd.OUT and r is not current],
        })
    lol = next((x["current"]["patch"] if x["current"] else x["bundled"] for x in lines if x["line"] == "lol"), None) or patch
    return {
        "lines": lines, "newest": newest, "last_check": check, "worker_ready": bool(settings.gamedata_worker_key),
        "statistics": await gd.statistics(s, lol, settings.gamedata_min_patch_games) if lol else [],
        "events": [{"at": e.at.isoformat(), "actor": e.actor, "action": e.action, "line": e.line, "release_id": e.release_id, "detail": e.detail} for e in events],
    }


async def _detail(s: AsyncSession, release_id: int) -> dict:
    r = await s.get(GameDataRelease, release_id, options=[undefer(GameDataRelease.report)], populate_existing=True)
    if r is None:
        raise HTTPException(404, "not_found")
    return {**gd.brief(r), "report": r.report, "open": gd.open_points(r.report, r.approved, r.disabled)}


@admin.get("/releases/{release_id}")
async def release(release_id: int, s: AsyncSession = Depends(db_session)) -> dict:
    return await _detail(s, release_id)


@admin.post("/releases/{release_id}/publish")
async def publish(release_id: int, body: Publish, request: Request, s: AsyncSession = Depends(db_session)) -> dict:
    try:
        r = await gd.publish(s, release_id, sha256=body.sha256, acknowledged=body.acknowledged, note=body.note)
    except gd.GameDataError as exc:
        raise _http(exc) from exc
    await _changed(request)
    return gd.brief(r)


@admin.post("/releases/{release_id}/reject")
async def reject(release_id: int, body: Note, s: AsyncSession = Depends(db_session)) -> dict:
    try:
        return gd.brief(await gd.reject(s, release_id, body.note))
    except gd.GameDataError as exc:
        raise _http(exc) from exc


@admin.post("/releases/{release_id}/mechanics")
async def mechanic(release_id: int, body: Mechanic, request: Request, s: AsyncSession = Depends(db_session)) -> dict:
    try:
        await gd.review_mechanic(s, release_id, body.id, body.action)
    except gd.GameDataError as exc:
        raise _http(exc) from exc
    await _changed(request)
    return await _detail(s, release_id)


@admin.post("/lines/{line}/rollback")
async def rollback(body: Rollback, request: Request, line: str = PathParam(pattern=gd.LINE.pattern), s: AsyncSession = Depends(db_session)) -> dict:
    try:
        r = await gd.roll_back(s, line, body.to, body.note)
    except gd.GameDataError as exc:
        raise _http(exc) from exc
    await _changed(request)
    return {"line": line, "current": gd.brief(r) if r else None}


router.include_router(worker)
router.include_router(admin)

# ------------------------------------------------------------------ dashboard

FILES = {"gamedata.html": "text/html; charset=utf-8", "gamedata.js": "text/javascript; charset=utf-8", "gamedata.css": "text/css; charset=utf-8"}
PAGE_HEADERS = {
    "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex", "Cache-Control": "no-cache",
}


@router.get("/admin/gamedata", include_in_schema=False)
async def page() -> Response:
    return Response((STATIC / "gamedata.html").read_bytes(), media_type=FILES["gamedata.html"], headers=PAGE_HEADERS)


@router.get("/admin/{name}", include_in_schema=False)
async def asset(name: Literal["gamedata.js", "gamedata.css"]) -> Response:
    return Response((STATIC / name).read_bytes(), media_type=FILES[name], headers=PAGE_HEADERS)
