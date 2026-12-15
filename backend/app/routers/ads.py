"""v2.7.1 promotion banners for the desktop app (public, no login).

GET /api/v1/ads   {"rotate_seconds": 15, "ads": [ {id, kind, title, text, cta, url, image_url, sponsor}, ... ]}

The app shows these only to Free (Starter) players, on Home and the match review, never in a match
or in the overlay; every paid package (and VIP / tester flags) sees no ads at all. That rule lives in
the app: this list is the same for everyone and carries no user data.

Until outside sponsors are added the list is RiftSense's own: Pro, Discord and FOUNDER 100.
Sponsors come from the ADS_SPONSORS setting (a JSON list of the same fields); a bad entry is skipped,
and only https links / images are ever returned.
"""

from __future__ import annotations

import logging
import re
from typing import Literal

from fastapi import APIRouter, Request, Response
from pydantic import BaseModel, Field, ValidationError, field_validator

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1", tags=["ads"])

DISCORD_URL = "https://discord.gg/fED4kQzA6"
ROTATE_SECONDS = 15
MAX_SPONSORS = 6
_HTTPS = re.compile(r"^https://[^\s<>\"']+$")


class Ad(BaseModel):
    id: str = Field(min_length=1, max_length=40)
    # pro / founder open the package window and the Founder card in the app; discord / sponsor open `url`.
    kind: Literal["pro", "discord", "founder", "sponsor"]
    title: str = Field(min_length=1, max_length=60)
    text: str = Field(default="", max_length=140)
    cta: str = Field(default="Learn more", min_length=1, max_length=24)
    url: str | None = None
    image_url: str | None = None
    sponsor: str | None = Field(default=None, max_length=40)

    @field_validator("url", "image_url")
    @classmethod
    def _https_only(cls, v: str | None) -> str | None:
        if v is not None and not _HTTPS.match(v):
            raise ValueError("only https links")
        return v


class AdsOut(BaseModel):
    rotate_seconds: int
    ads: list[Ad]


DEFAULT_ADS: list[Ad] = [
    Ad(id="pro", kind="pro", title="RiftSense Pro",
       text="Live Coach, Voice Coach (HD) and every overlay module, without ads.", cta="See the packages"),
    Ad(id="discord", kind="discord", title="RiftSense Discord",
       text="Find teammates, share ideas and meet other RiftSense players.", cta="Join the Discord", url=DISCORD_URL),
    Ad(id="founder", kind="founder", title="FOUNDER 100",
       text="The first 100 players get 30 days of Pro, a gold badge and a Discord role.", cta="Claim your spot"),
]


def sponsor_ads(raw: list[dict]) -> list[Ad]:
    out: list[Ad] = []
    for entry in raw[:MAX_SPONSORS]:
        try:
            ad = Ad.model_validate({**entry, "kind": "sponsor"})
        except (ValidationError, TypeError) as e:
            log.warning("ads: skipped a sponsor entry: %s", e)
            continue
        if ad.url:  # a sponsor banner without a link has nothing to open
            out.append(ad)
    return out


@router.get("/ads", response_model=AdsOut)
async def list_ads(request: Request, response: Response) -> AdsOut:
    settings = request.app.state.settings
    ads = [*DEFAULT_ADS, *sponsor_ads(list(getattr(settings, "ads_sponsors", []) or []))]
    response.headers["Cache-Control"] = "public, max-age=300"
    return AdsOut(rotate_seconds=ROTATE_SECONDS, ads=ads)
