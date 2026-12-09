"""v2.5.0 welcome e-mail after the first sign-up in the desktop app.

POST /api/v1/welcome-email  {"full_name": "...", "lang": "sr" | "en"}   (Bearer: Supabase access token)

The e-mail always goes to the address inside the signed token, never to an address from the body,
so the endpoint can't be used to send mail to strangers. Once per account: a Redis key
`welcome:<user id>` (kept 90 days) makes repeated calls answer {"sent": false, "reason": "already_sent"}.

Sent through Resend (RESEND_API_KEY). Without the key nothing is sent and the answer is
{"sent": false, "reason": "email_not_configured"}: the app treats that as fine, sign-up never waits on it.
"""

from __future__ import annotations

import html
import logging
from typing import Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from app.auth import current_claims

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1", tags=["users"])

RESEND_URL = "https://api.resend.com/emails"
ONCE_TTL = 90 * 24 * 3600


class WelcomeRequest(BaseModel):
    full_name: str | None = Field(default=None, max_length=120)
    lang: Literal["sr", "en"] = "sr"


class WelcomeResult(BaseModel):
    sent: bool
    reason: str | None = None


def render(name: str | None, lang: str) -> tuple[str, str, str]:
    """(subject, html, text) of the welcome e-mail. The name is escaped: it comes from the user."""
    first = (name or "").strip().split(" ")[0][:60]
    if lang == "en":
        subject = "Welcome to RiftSense"
        hello = f"Hi {first}," if first else "Hi,"
        body = ("Your RiftSense account is ready. Start League of Legends and RiftSense recognises your Riot ID "
                "by itself: live scouting, builds and in-game overlays are one click away.")
        bye = "See you on the Rift,<br>the RiftSense team"
    else:
        subject = "Dobrodošao u RiftSense"
        hello = f"Zdravo {first}," if first else "Zdravo,"
        body = ("Tvoj RiftSense nalog je spreman. Pokreni League of Legends i RiftSense će sam prepoznati tvoj "
                "Riot ID: scouting, buildovi i overlay u igri su na jedan klik.")
        bye = "Vidimo se na Riftu,<br>RiftSense tim"
    text = f"{hello}\n\n{body}\n\n{bye.replace('<br>', chr(10))}"
    page = (
        '<div style="font-family:Segoe UI,Arial,sans-serif;background:#0B0F19;color:#E5E7EB;padding:32px">'
        '<div style="max-width:520px;margin:0 auto;background:#111622;border:1px solid rgba(255,255,255,0.1);'
        'border-radius:14px;padding:28px">'
        '<p style="margin:0 0 6px;color:#10B981;font-weight:700;letter-spacing:.12em;font-size:11px">RIFTSENSE</p>'
        f'<h1 style="margin:0 0 16px;font-size:20px;color:#fff">{html.escape(subject)}</h1>'
        f'<p style="margin:0 0 12px">{html.escape(hello)}</p>'
        f'<p style="margin:0 0 20px;line-height:1.55">{html.escape(body)}</p>'
        f'<p style="margin:0;color:#9CA3AF">{bye}</p>'
        "</div></div>"
    )
    return subject, page, text


@router.post("/welcome-email", response_model=WelcomeResult)
async def welcome_email(body: WelcomeRequest, request: Request, claims: dict = Depends(current_claims)) -> WelcomeResult:
    st = request.app.state
    settings = st.settings
    to = claims.get("email")
    if not isinstance(to, str) or "@" not in to:
        return WelcomeResult(sent=False, reason="no_email_in_token")
    if not settings.resend_api_key:
        return WelcomeResult(sent=False, reason="email_not_configured")

    key = f"welcome:{claims['sub']}"
    if not await st.redis.set(key, "1", nx=True, ex=ONCE_TTL):
        return WelcomeResult(sent=False, reason="already_sent")

    subject, page, text = render(body.full_name, body.lang)
    try:
        r = await st.http.post(
            RESEND_URL,
            headers={"Authorization": f"Bearer {settings.resend_api_key}"},
            json={"from": settings.welcome_email_from, "to": [to], "subject": subject, "html": page, "text": text},
            timeout=settings.welcome_email_timeout,
        )
    except Exception as exc:  # noqa: BLE001  (network error: let the next sign-in try again)
        await st.redis.delete(key)
        log.warning("welcome e-mail: Resend unreachable (%s)", type(exc).__name__)
        return WelcomeResult(sent=False, reason="email_provider_unreachable")
    if r.status_code >= 300:
        await st.redis.delete(key)
        log.warning("welcome e-mail: Resend answered %s", r.status_code)
        return WelcomeResult(sent=False, reason="email_provider_error")
    return WelcomeResult(sent=True)
