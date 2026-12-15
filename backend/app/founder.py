"""FOUNDER 100 (v2.8.1): server side of the spot claim, and the 30 days of Premium it gives.

A spot is never claimed by the app itself. The flow:

  1. POST /api/v1/founder/challenge {riot_id}: the server looks the Riot ID up with the Riot API,
     checks the account level (FOUNDER_MIN_LEVEL) and that the Riot account isn't already used for a
     spot, then picks a free starter profile icon (ids 0-28, every account owns them) that the player
     must set in the League client. Kept in Redis for FOUNDER_CHALLENGE_TTL seconds.
  2. POST /api/v1/founder/verify: the server reads the account again; when the icon is the asked one,
     the player owns that Riot account, and Supabase `claim_founder_verified()` (service role only)
     checks the e-mail (confirmed, not a throwaway domain), the one-Riot-account-one-spot rule and
     hands out the first free number 1..100.

Both steps share one attempt counter per user (FOUNDER_ATTEMPTS_PER_HOUR).

`founder_pro_until()` reads founder_claims.pro_until for the paywall (fail-closed, cached like the
VIP flags), so the 30 days of Premium also unlock the server features, not only the app.
"""

from __future__ import annotations

import json
import logging
import re
import secrets
import uuid
from datetime import UTC, datetime

import httpx
from redis.asyncio import Redis

from app.config import Settings

log = logging.getLogger("riftsense.founder")

STARTER_ICONS = tuple(range(0, 29))  # owned by every League account
ERROR_CACHE_TTL = 10
RIOT_ID = re.compile(r"^[^#]{3,16}#[A-Za-z0-9]{2,5}$")

# Reasons from claim_founder_verified() -> HTTP status for the app.
CLAIM_REASONS = {
    "bad_request": 400,
    "no_account": 403,
    "email_not_confirmed": 403,
    "email_blocked": 403,
    "banned": 403,
    "riot_used": 409,
    "full": 409,
}


class FounderError(Exception):
    def __init__(self, status: int, detail: str, **extra) -> None:
        super().__init__(detail)
        self.status = status
        self.detail = detail
        self.extra = extra


def configured(settings: Settings) -> bool:
    return bool(settings.supabase_url and settings.supabase_service_role_key)


def valid_riot_id(riot_id: str) -> str | None:
    rid = " ".join(riot_id.split())
    return rid if RIOT_ID.match(rid) else None


def pick_icon(current: int | None) -> int:
    return secrets.choice([i for i in STARTER_ICONS if i != current])


# --- attempts -----------------------------------------------------------------------------------

async def take_attempt(user_id: uuid.UUID, settings: Settings, redis: Redis) -> None:
    """One more try for this user; raises 429 past the hourly limit. Fail-closed if Redis is down."""
    key = f"founder:tries:{user_id}"
    try:
        n = await redis.incr(key)
        if n == 1:
            await redis.expire(key, 3600)
        ttl = await redis.ttl(key)
    except Exception as e:  # noqa: BLE001
        log.warning("founder attempt counter unavailable: %s", e)
        raise FounderError(503, "founder_unavailable") from None
    if n > settings.founder_attempts_per_hour:
        raise FounderError(429, "too_many_attempts", retry_after=max(int(ttl or 0), 60))


# --- challenge in Redis -------------------------------------------------------------------------

def _chal_key(user_id: uuid.UUID) -> str:
    return f"founder:chal:{user_id}"


async def save_challenge(user_id: uuid.UUID, data: dict, settings: Settings, redis: Redis) -> None:
    await redis.set(_chal_key(user_id), json.dumps(data), ex=settings.founder_challenge_ttl)


async def load_challenge(user_id: uuid.UUID, redis: Redis) -> dict | None:
    raw = await redis.get(_chal_key(user_id))
    if not raw:
        return None
    try:
        data = json.loads(raw)
    except ValueError:
        return None
    return data if isinstance(data, dict) and {"puuid", "platform", "icon_id", "riot_id"} <= data.keys() else None


async def drop_challenge(user_id: uuid.UUID, redis: Redis) -> None:
    await redis.delete(_chal_key(user_id))


# --- Supabase (service role) --------------------------------------------------------------------

def _headers(settings: Settings) -> dict[str, str]:
    key = settings.supabase_service_role_key or ""
    return {"apikey": key, "Authorization": f"Bearer {key}", "Accept": "application/json",
            "Content-Type": "application/json"}


async def _rpc(name: str, body: dict, settings: Settings, http: httpx.AsyncClient):
    url = f"{settings.supabase_url.rstrip('/')}/rest/v1/rpc/{name}"
    try:
        r = await http.post(url, json=body, headers=_headers(settings), timeout=settings.user_flags_timeout)
    except httpx.HTTPError as e:
        log.warning("founder rpc %s unreachable: %s", name, type(e).__name__)
        raise FounderError(503, "founder_unavailable") from None
    if r.status_code != 200:
        log.warning("founder rpc %s http %s: %s", name, r.status_code, r.text[:200])
        raise FounderError(503, "founder_unavailable")
    return r.json()


async def riot_taken(user_id: uuid.UUID, puuid: str, settings: Settings, http: httpx.AsyncClient) -> bool:
    return (await _rpc("founder_riot_taken", {"p_user": str(user_id), "p_puuid": puuid}, settings, http)) is True


async def claim(user_id: uuid.UUID, puuid: str, riot_id: str, settings: Settings, http: httpx.AsyncClient) -> dict:
    out = await _rpc("claim_founder_verified", {"p_user": str(user_id), "p_puuid": puuid, "p_riot_id": riot_id},
                     settings, http)
    if not isinstance(out, dict):
        log.warning("founder claim: unexpected body %r", out)
        raise FounderError(503, "founder_unavailable")
    if out.get("ok") is True and isinstance(out.get("number"), int):
        return out
    reason = str(out.get("reason") or "founder_unavailable")
    raise FounderError(CLAIM_REASONS.get(reason, 503), reason if reason in CLAIM_REASONS else "founder_unavailable")


# --- 30 days of Premium for the paywall ---------------------------------------------------------

def _pro_key(user_id: uuid.UUID) -> str:
    return f"founder:pro:{user_id}"


def _parse_ts(v) -> datetime | None:
    if not isinstance(v, str) or not v:
        return None
    try:
        ts = datetime.fromisoformat(v.replace("Z", "+00:00"))
    except ValueError:
        return None
    return ts if ts.tzinfo else ts.replace(tzinfo=UTC)


async def _fetch_pro_until(user_id: uuid.UUID, settings: Settings, http: httpx.AsyncClient) -> datetime | None:
    r = await http.get(
        f"{settings.supabase_url.rstrip('/')}/rest/v1/founder_claims",
        params={"user_id": f"eq.{user_id}", "select": "pro_until"},
        headers=_headers(settings),
        timeout=settings.user_flags_timeout,
    )
    if r.status_code != 200:
        raise RuntimeError(f"supabase founder_claims http {r.status_code}")
    rows = r.json()
    if not isinstance(rows, list):
        raise RuntimeError("supabase founder_claims: unexpected body")
    return next((ts for row in rows if isinstance(row, dict) and (ts := _parse_ts(row.get("pro_until")))), None)


async def founder_pro_until(
    user_id: uuid.UUID, settings: Settings, redis: Redis, http: httpx.AsyncClient
) -> datetime | None:
    """End of the founder's free Premium (may be in the past), None when not a founder or unknown."""
    if not configured(settings):
        return None
    try:
        cached = await redis.get(_pro_key(user_id))
    except Exception:  # noqa: BLE001
        cached = None
    if isinstance(cached, bytes):
        cached = cached.decode()
    if cached is not None:
        return _parse_ts(cached) if cached != "-" else None

    ttl = settings.user_flags_cache_ttl
    try:
        until = await _fetch_pro_until(user_id, settings, http)
    except Exception as e:  # noqa: BLE001 - fail closed
        log.warning("founder_claims lookup failed for %s: %s", user_id, e)
        until, ttl = None, min(ttl, ERROR_CACHE_TTL)
    try:
        await redis.set(_pro_key(user_id), until.isoformat() if until else "-", ex=max(ttl, 1))
    except Exception:  # noqa: BLE001
        pass
    return until


async def has_founder_pro(user_id: uuid.UUID, settings: Settings, redis: Redis, http: httpx.AsyncClient) -> bool:
    """True only while Supabase confirms an unexpired founder month (checked against now on every call)."""
    until = await founder_pro_until(user_id, settings, redis, http)
    return until is not None and until > datetime.now(UTC)


async def invalidate_founder(user_id: uuid.UUID, redis: Redis) -> None:
    try:
        await redis.delete(_pro_key(user_id))
    except Exception:  # noqa: BLE001
        pass
