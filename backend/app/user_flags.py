"""VIP / Tester flags from the website's Supabase table `public.user_flags`.

The site admin switches `vip` / `tester` on for a user (riftsense-web, supabase/admin.sql):

    user_flags(user_id uuid primary key -> auth.users.id, vip boolean, tester boolean, updated_at timestamptz)

A user with either flag set gets every Premium feature, whatever package the RiftSense database says.

The table is read server-side over Supabase REST with the service role key
(`SUPABASE_SERVICE_ROLE_KEY`), never shipped to the client. Fail-closed: no key, a network error,
a non-200 answer or an unexpected body all count as "no flag" (and are logged), so an outage can
never unlock Premium. Answers are cached in Redis for `user_flags_cache_ttl` seconds.
"""

from __future__ import annotations

import logging
import uuid

import httpx
from redis.asyncio import Redis

from app.cache import drop
from app.config import Settings

log = logging.getLogger("riftsense.user_flags")

# A failed lookup is cached for a short time only, so Supabase isn't hammered during an outage
# while a fixed outage is picked up quickly.
ERROR_CACHE_TTL = 10


def _key(user_id: uuid.UUID) -> str:
    return f"flags:{user_id}"


async def _fetch(user_id: uuid.UUID, settings: Settings, http: httpx.AsyncClient) -> bool:
    url = f"{settings.supabase_url.rstrip('/')}/rest/v1/user_flags"
    key = settings.supabase_service_role_key
    r = await http.get(
        url,
        params={"user_id": f"eq.{user_id}", "select": "vip,tester"},
        headers={"apikey": key, "Authorization": f"Bearer {key}", "Accept": "application/json"},
        timeout=settings.user_flags_timeout,
    )
    if r.status_code != 200:
        raise RuntimeError(f"supabase user_flags http {r.status_code}")
    rows = r.json()
    if not isinstance(rows, list):
        raise RuntimeError("supabase user_flags: unexpected body")
    return any(isinstance(row, dict) and (row.get("vip") is True or row.get("tester") is True) for row in rows)


async def has_vip_or_tester(
    user_id: uuid.UUID, settings: Settings, redis: Redis, http: httpx.AsyncClient
) -> bool:
    """True only when Supabase confirms `vip` or `tester` for this user."""
    if not settings.supabase_url or not settings.supabase_service_role_key:
        return False
    try:
        cached = await redis.get(_key(user_id))
    except Exception:  # noqa: BLE001 - a Redis hiccup must not break the paywall
        cached = None
    if cached in ("1", "0", b"1", b"0"):
        return cached in ("1", b"1")

    ttl = settings.user_flags_cache_ttl
    try:
        flagged = await _fetch(user_id, settings, http)
    except Exception as e:  # noqa: BLE001 - fail closed on anything
        log.warning("user_flags lookup failed for %s: %s", user_id, e)
        flagged, ttl = False, min(ttl, ERROR_CACHE_TTL)
    try:
        await redis.set(_key(user_id), "1" if flagged else "0", ex=max(ttl, 1))
    except Exception:  # noqa: BLE001
        pass
    return flagged


async def invalidate_user_flags(user_id: uuid.UUID, redis: Redis) -> None:
    await drop(redis, _key(user_id))
