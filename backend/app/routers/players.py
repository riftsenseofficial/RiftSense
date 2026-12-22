"""Public player profiles for the app's Player page (title bar search, loading screen, post-game).

GET /api/v1/players/lookup?game_name=&tag_line=[&platform=]   account, rank, first 20 season matches
GET /api/v1/players/matches?puuid=&platform=&start=[&count=][&queue=..]   "Load more" / mode filter
GET /api/v1/players/match/{match_id}?puuid=                   one game seen from another participant
GET /api/v1/players/match/{match_id}/timeline?participant_id=   gold / kill timeline for Match Insight
GET /api/v1/players/match/{match_id}/full                     all ten players (no names) + raw timeline, LoL coach
GET /api/v1/players/tft/matches?game_name=&tag_line=[&platform=][&start=][&count=]   own finished TFT matches

No login: the Riot key stays on the server. A light per-IP limit keeps one client from spending
the whole Riot rate limit. Error `detail` codes match the ones the Rust commands return
(not_found, rate_limited, no_key), so the UI shows the same messages.
"""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Path, Query, Request, status

from app.net import client_ip
from app.riot import RiotError, RiotNotConfigured, RiotNotFound, RiotRateLimited
from app.services import player_profile as pp

router = APIRouter(prefix="/api/v1/players", tags=["players"])

LIMIT_WINDOW = 600
LIMIT_LOOKUPS = 40
LIMIT_PAGES = 120
MATCH_ID = Path(..., pattern=r"^[A-Za-z0-9]{2,5}_[0-9]{1,15}$")


def _client_ip(request: Request) -> str:
    return client_ip(request)  # not the spoofable leftmost X-Forwarded-For (app/net.py)


async def _limit(request: Request, bucket: str, max_calls: int) -> None:
    redis = request.app.state.redis
    key = f"player:rl:{bucket}:{_client_ip(request)}"
    n = await redis.incr(key)
    if n == 1:
        await redis.expire(key, LIMIT_WINDOW)
    if n > max_calls:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "rate_limited", headers={"Retry-After": "60"})


def _http(exc: RiotError) -> HTTPException:
    if isinstance(exc, RiotNotFound):
        return HTTPException(status.HTTP_404_NOT_FOUND, "not_found")
    if isinstance(exc, RiotRateLimited):
        return HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "rate_limited",
                             headers={"Retry-After": str(exc.retry_after)})
    if isinstance(exc, RiotNotConfigured) or exc.status in (401, 403):
        # The server has no (valid) Riot key: the desktop app may still use a local one.
        return HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "no_key")
    return HTTPException(status.HTTP_502_BAD_GATEWAY, "riot_error")


def _platform(platform: str | None) -> str | None:
    if not platform:
        return None
    p = platform.strip().lower()
    return p if p in pp.REGIONAL else None


@router.get("/lookup")
async def lookup(
    request: Request,
    game_name: str = Query(..., min_length=1, max_length=32),
    tag_line: str = Query(..., min_length=1, max_length=8),
    platform: str | None = None,
) -> dict:
    await _limit(request, "lookup", LIMIT_LOOKUPS)
    try:
        return await pp.lookup(request.app.state.riot, request.app.state.redis, game_name, tag_line, _platform(platform))
    except RiotError as exc:
        raise _http(exc) from None


@router.get("/matches")
async def matches(
    request: Request,
    puuid: str = Query(..., min_length=10, max_length=100),
    platform: str = Query(..., max_length=8),
    start: int = Query(0, ge=0, le=1000),
    count: int | None = Query(None, ge=1, le=pp.MAX_PAGE),
    queue: list[int] = Query(default_factory=list),
) -> dict:
    await _limit(request, "pages", LIMIT_PAGES)
    try:
        return await pp.match_page(request.app.state.riot, request.app.state.redis, puuid, platform, start, count,
                                   queue[:4])
    except RiotError as exc:
        raise _http(exc) from None


@router.get("/match/{match_id}")
async def match(request: Request, match_id: str = MATCH_ID, puuid: str = Query(..., min_length=10, max_length=100)) -> dict:
    await _limit(request, "pages", LIMIT_PAGES)
    try:
        return await pp.single_match(request.app.state.riot, request.app.state.redis, match_id, puuid)
    except RiotError as exc:
        raise _http(exc) from None


@router.get("/match/{match_id}/timeline")
async def timeline(request: Request, match_id: str = MATCH_ID, participant_id: int = Query(..., ge=1, le=16)) -> dict:
    await _limit(request, "pages", LIMIT_PAGES)
    try:
        return await pp.match_timeline(request.app.state.riot, request.app.state.redis, match_id, participant_id)
    except RiotError as exc:
        raise _http(exc) from None


@router.get("/match/{match_id}/full")
async def full_match(request: Request, match_id: str = MATCH_ID) -> dict:
    await _limit(request, "pages", LIMIT_PAGES)
    try:
        return await pp.full_match(request.app.state.riot, request.app.state.redis, match_id)
    except RiotError as exc:
        raise _http(exc) from None


@router.get("/tft/matches")
async def tft_matches(
    request: Request,
    game_name: str = Query(..., min_length=1, max_length=32),
    tag_line: str = Query(..., min_length=1, max_length=8),
    platform: str | None = None,
    start: int = Query(0, ge=0, le=1000),
    count: int = Query(pp.MATCH_COUNT, ge=1, le=pp.MAX_PAGE),
) -> dict:
    await _limit(request, "tft", LIMIT_LOOKUPS)
    try:
        return await pp.tft_matches(request.app.state.riot, request.app.state.redis, game_name, tag_line,
                                    _platform(platform), start, count)
    except RiotError as exc:
        raise _http(exc) from None
