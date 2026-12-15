"""v2.8.1 FOUNDER 100 activation (see app/founder.py for the rules).

POST /api/v1/founder/challenge  {"riot_id": "Name#TAG", "platform": "eun1"?}
     -> {"icon_id", "riot_id", "platform", "level", "expires_in"}
POST /api/v1/founder/verify
     -> {"number", "pro_until", "already"}

Errors (detail): founder_unavailable 503, too_many_attempts 429, bad_riot_id 422, riot_not_found 404,
riot_level_low 422 (+min_level), riot_used 409, riot_busy 503, challenge_expired 410,
icon_not_changed 409 (+icon_id), email_not_confirmed / email_blocked / banned / no_account 403, full 409.
"""

from __future__ import annotations

import logging
import uuid

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app import founder
from app.auth import current_user_id
from app.founder import FounderError
from app.riot import REGIONAL, RiotError, RiotNotConfigured, RiotNotFound, RiotRateLimited, regional_for

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1/founder", tags=["founder"])


class ChallengeIn(BaseModel):
    riot_id: str = Field(min_length=3, max_length=40)
    platform: str | None = Field(default=None, max_length=8)


class ChallengeOut(BaseModel):
    icon_id: int
    riot_id: str
    platform: str
    level: int
    expires_in: int


class VerifyOut(BaseModel):
    number: int
    pro_until: str
    already: bool = False


def _fail(e: FounderError) -> JSONResponse:
    headers = {"Retry-After": str(e.extra["retry_after"])} if "retry_after" in e.extra else None
    return JSONResponse({"detail": e.detail, **e.extra}, status_code=e.status, headers=headers)


def _riot_fail(e: RiotError) -> FounderError:
    if isinstance(e, RiotNotFound):
        return FounderError(404, "riot_not_found")
    if isinstance(e, RiotNotConfigured):
        return FounderError(503, "founder_unavailable")
    if isinstance(e, RiotRateLimited):
        return FounderError(503, "riot_busy", retry_after=e.retry_after)
    log.warning("founder: riot api error %s", e.status)
    return FounderError(503, "riot_busy")


async def _summoner(riot, platform: str, puuid: str) -> dict:
    s = await riot.summoner_by_puuid(platform, puuid)
    if not isinstance(s, dict):
        raise RiotError(502, "unexpected summoner body")
    return s


@router.post("/challenge", response_model=ChallengeOut)
async def challenge(body: ChallengeIn, request: Request, user_id: uuid.UUID = Depends(current_user_id)):
    st = request.app.state
    settings = st.settings
    try:
        if not founder.configured(settings):
            raise FounderError(503, "founder_unavailable")
        await founder.take_attempt(user_id, settings, st.redis)
        riot_id = founder.valid_riot_id(body.riot_id)
        if riot_id is None:
            raise FounderError(422, "bad_riot_id")
        given = (body.platform or "").lower()
        base = given if given in REGIONAL else settings.riot_platform
        try:
            account = await st.riot.account_by_riot_id(base, riot_id)
            puuid = str(account["puuid"])
            platform = await st.riot.active_platform(puuid, regional_for(base)) or base
            summ = await _summoner(st.riot, platform, puuid)
        except (KeyError, TypeError):
            raise FounderError(404, "riot_not_found") from None
        except RiotError as e:
            raise _riot_fail(e) from None
        level = int(summ.get("summonerLevel") or 0)
        if level < settings.founder_min_level:
            raise FounderError(422, "riot_level_low", min_level=settings.founder_min_level, level=level)
        if await founder.riot_taken(user_id, puuid, settings, st.http):
            raise FounderError(409, "riot_used")
        current = summ.get("profileIconId")
        icon = founder.pick_icon(current if isinstance(current, int) else None)
        canonical = f"{account.get('gameName') or riot_id.split('#')[0]}#{account.get('tagLine') or riot_id.split('#')[1]}"
        await founder.save_challenge(
            user_id, {"puuid": puuid, "platform": platform, "icon_id": icon, "riot_id": canonical}, settings, st.redis
        )
    except FounderError as e:
        return _fail(e)
    return ChallengeOut(icon_id=icon, riot_id=canonical, platform=platform, level=level,
                        expires_in=settings.founder_challenge_ttl)


@router.post("/verify", response_model=VerifyOut)
async def verify(request: Request, user_id: uuid.UUID = Depends(current_user_id)):
    st = request.app.state
    settings = st.settings
    try:
        if not founder.configured(settings):
            raise FounderError(503, "founder_unavailable")
        await founder.take_attempt(user_id, settings, st.redis)
        chal = await founder.load_challenge(user_id, st.redis)
        if chal is None:
            raise FounderError(410, "challenge_expired")
        try:
            summ = await _summoner(st.riot, chal["platform"], chal["puuid"])
        except RiotError as e:
            raise _riot_fail(e) from None
        if summ.get("profileIconId") != chal["icon_id"]:
            raise FounderError(409, "icon_not_changed", icon_id=chal["icon_id"])
        out = await founder.claim(user_id, chal["puuid"], chal["riot_id"], settings, st.http)
        await founder.drop_challenge(user_id, st.redis)
        await founder.invalidate_founder(user_id, st.redis)
    except FounderError as e:
        return _fail(e)
    log.info("founder: %s claimed #%s", user_id, out["number"])
    return VerifyOut(number=out["number"], pro_until=str(out.get("pro_until")), already=bool(out.get("already")))
