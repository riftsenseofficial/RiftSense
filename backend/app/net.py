"""Client address for per-IP rate limits, and log redaction of tokens.

Render (and most hosts) put one proxy in front of the app, which APPENDS the address it saw to
X-Forwarded-For. Everything to the left of that entry was written by the client and can be anything,
so the leftmost value (what uvicorn's --proxy-headers --forwarded-allow-ips=* also uses) is
spoofable: a new fake value per request would skip every per-IP limit. The address is taken
TRUSTED_PROXY_HOPS entries from the right instead (1 = the entry added by the host's proxy).
"""

import logging
import re

from fastapi import Request

TOKEN_IN_URL = re.compile(r"((?:access_)?token=)[^&\s\"']+", re.IGNORECASE)


def client_ip(request: Request) -> str:
    hops = max(int(getattr(request.app.state.settings, "trusted_proxy_hops", 1)), 0)
    fwd = request.headers.get("x-forwarded-for")
    if fwd and hops:
        hosts = [h.strip() for h in fwd.split(",") if h.strip()]
        if hosts:
            return hosts[-hops] if len(hosts) >= hops else hosts[0]
    # No proxy header: the TCP peer. (Behind a proxy without the header this is the proxy itself.)
    return request.client.host if request.client else "unknown"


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
