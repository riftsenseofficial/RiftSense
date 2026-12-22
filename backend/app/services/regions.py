"""Statistics per Riot server, with a fallback when one server has too few games.

Every server plays differently, so the Coach's numbers come from the player's own server first.
A small server (or a rare champion) often has too few sampled games there, so the scope widens
step by step: the server -> its Riot region (the servers that share a Match-V5 routing value,
e.g. EUW + EUNE + TR + RU + ME) -> every collected server. The answer always says which scope
the numbers come from, so a fallback is never passed off as server data.
"""

from __future__ import annotations

from pydantic import BaseModel

from app.riot import REGIONAL

PLATFORM_NAMES = {
    "euw1": "EUW", "eun1": "EUNE", "tr1": "TR", "ru": "RU", "me1": "ME",
    "na1": "NA", "br1": "BR", "la1": "LAN", "la2": "LAS",
    "kr": "KR", "jp1": "JP",
    "oc1": "OCE", "ph2": "PH", "sg2": "SG", "th2": "TH", "tw2": "TW", "vn2": "VN",
}
REGION_NAMES = {"europe": "Evropa", "americas": "Amerike", "asia": "Koreja i Japan",
                "sea": "Jugoistočna Azija i Okeanija"}
LEVELS = ("platform", "region", "global")


class Scope(BaseModel):
    level: str  # platform | region | global
    platforms: list[str] | None  # None = every server
    label: str  # "EUW", "Evropa", "svi serveri"
    platform: str | None = None  # the server that was asked for

    @property
    def is_fallback(self) -> bool:
        return self.level != "platform"


def known(platform: str | None) -> str | None:
    p = str(platform or "").strip().lower()
    return p if p in REGIONAL else None


def region_of(platform: str) -> str | None:
    return REGIONAL.get(platform.lower())


def ladder(platform: str | None) -> list[Scope]:
    """The scopes to try, narrowest first. No (or an unknown) server = only the global scope."""
    p = known(platform)
    out: list[Scope] = []
    if p:
        out.append(Scope(level="platform", platforms=[p], label=PLATFORM_NAMES.get(p, p.upper()), platform=p))
        region = REGIONAL[p]
        members = sorted(k for k, v in REGIONAL.items() if v == region)
        out.append(Scope(level="region", platforms=members, label=REGION_NAMES.get(region, region), platform=p))
    out.append(Scope(level="global", platforms=None, label="svi serveri", platform=p))
    return out


def where(scope: Scope | None) -> str:
    """" na EUW" / " u regiji Evropa" / " (svi serveri)" for fact texts."""
    if scope is None:
        return ""
    if scope.level == "platform":
        return f" na {scope.label}"
    if scope.level == "region":
        return f" u regiji {scope.label}"
    return " (svi serveri)"
