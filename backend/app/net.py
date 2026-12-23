"""Client address for per-IP rate limits, and log redaction of tokens.

Render (and most hosts) put one proxy in front of the app, which APPENDS the address it saw to
X-Forwarded-For. Everything to the left of that entry was written by the client and can be anything,
so the leftmost value (what uvicorn's --proxy-headers --forwarded-allow-ips=* also uses) is
spoofable: a new fake value per request would skip every per-IP limit. The address is taken
TRUSTED_PROXY_HOPS entries from the right instead (1 = the entry added by the host's proxy),
unless the host has a header for it (see _ip_header: Render).
"""

import logging
import os
import re

from fastapi import Request

TOKEN_IN_URL = re.compile(r"((?:access_)?token=)[^&\s\"']+", re.IGNORECASE)


def _ip_header(settings) -> str | None:
    """Header that holds the real client address, set by the host's edge and not by the client.

    Render traffic passes Cloudflare and then Render's own proxy, so the rightmost X-Forwarded-For
    entry is a Cloudflare address shared by many players: one per-IP limit would then block all of
    them together. Cloudflare always overwrites CF-Connecting-IP. Elsewhere a client could send that
    header itself, so it is used only on Render (RENDER is set by the host) or when CLIENT_IP_HEADER
    names it."""
    name = getattr(settings, "client_ip_header", None)
    if name:
        return name
    return "cf-connecting-ip" if os.getenv("RENDER") else None


def client_ip(request: Request) -> str:
    header = _ip_header(request.app.state.settings)
    if header and (value := request.headers.get(header, "").strip()):
        return value
    hops = max(int(getattr(request.app.state.settings, "trusted_proxy_hops", 1)), 0)
    fwd = request.headers.get("x-forwarded-for")
    if fwd and hops:
        hosts = [h.strip() for h in fwd.split(",") if h.strip()]
        if hosts:
            return hosts[-hops] if len(hosts) >= hops else hosts[0]
    # No proxy header: the TCP peer. (Behind a proxy without the header this is the proxy itself.)
    return request.client.host if request.client else "unknown"


async def bump(redis, key: str, seconds: int) -> int:
    """Counts one call in a window that starts with the first call. A counter that lost its expiry (the connection
    broke between the two steps) gets it here: without one it would lock its player out for good."""
    n = int(await redis.incr(key))
    if n == 1 or await redis.ttl(key) < 0:
        await redis.expire(key, seconds)
    return n


async def over_limit(redis, key: str, limit: int, seconds: int) -> bool:
    """Counts one call and says whether there were too many in this window. 0 = no limit. Without Redis
    nobody is refused: this is a brake, the monthly allowances do not depend on it."""
    if limit <= 0:
        return False
    try:
        n = await bump(redis, key, seconds)
    except Exception as exc:  # noqa: BLE001
        logging.getLogger(__name__).warning("rate limit unavailable (%s)", type(exc).__name__)
        return False
    return n > limit


def redact(text: str) -> str:
    return TOKEN_IN_URL.sub(r"\1[redacted]", text)


class RedactTokens(logging.Filter):
    """Removes `?token=...` from log lines. Browser WebSockets send the Supabase access token in the
    URL (/api/v1/coach/live?token=...), and uvicorn logs that URL on every connect."""

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            msg = record.getMessage()
        except Exception:  # noqa: BLE001 - never break logging
            return True
        if "token=" in msg.lower():
            record.msg, record.args = redact(msg), ()
        return True


def install_log_redaction() -> None:
    f = RedactTokens()
    for name in ("uvicorn.access", "uvicorn.error", "uvicorn", "gunicorn.access", "gunicorn.error"):
        logger = logging.getLogger(name)
        if not any(isinstance(x, RedactTokens) for x in logger.filters):
            logger.addFilter(f)
    # Handlers too, so records that propagate from child loggers are covered as well.
    for logger in (logging.getLogger(), logging.getLogger("uvicorn"), logging.getLogger("uvicorn.access")):
        for h in logger.handlers:
            if not any(isinstance(x, RedactTokens) for x in h.filters):
                h.addFilter(f)
