"""Minimal async Riot API + Data Dragon client. The API key never leaves the server."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from urllib.parse import quote

import httpx
from redis.asyncio import Redis

from app.cache import keep, peek

REGIONAL = {
    "euw1": "europe", "eun1": "europe", "tr1": "europe", "ru": "europe", "me1": "europe",
    "na1": "americas", "br1": "americas", "la1": "americas", "la2": "americas",
    "kr": "asia", "jp1": "asia",
    "oc1": "sea", "ph2": "sea", "sg2": "sea", "th2": "sea", "tw2": "sea", "vn2": "sea",
}


def _seconds(retry_after: str | None) -> int:
    """Retry-After may also be a date (a proxy in front of Riot): then the usual wait is used."""
    return int(retry_after) if retry_after and retry_after.strip().isdigit() else 10


class RiotError(Exception):
    def __init__(self, status: int, message: str = "") -> None:
        super().__init__(message or f"riot api error {status}")
        self.status = status


class RiotNotFound(RiotError):
    pass


class RiotRateLimited(RiotError):
    def __init__(self, retry_after: int) -> None:
        super().__init__(429, "rate limited")
        self.retry_after = retry_after


class RiotNotConfigured(RiotError):
    def __init__(self) -> None:
        super().__init__(503, "RIOT_API_KEY is not set")


def regional_for(platform: str) -> str:
    try:
        return REGIONAL[platform.lower()]
    except KeyError:
        raise ValueError(f"unknown platform {platform!r}") from None


class RiotClient:
    def __init__(self, http: httpx.AsyncClient, api_key: str | None) -> None:
        self.http = http
        self.api_key = api_key

    async def _get(self, host: str, path: str, params: dict | None = None):
        if not self.api_key:
            raise RiotNotConfigured()
        try:
            r = await self.http.get(
                f"https://{host}.api.riotgames.com{path}", params=params, headers={"X-Riot-Token": self.api_key}
            )
        except httpx.HTTPError as exc:
            raise RiotError(503, f"riot unreachable: {type(exc).__name__}") from exc
        if r.status_code == 404:
            raise RiotNotFound(404)
        if r.status_code == 429:
            raise RiotRateLimited(_seconds(r.headers.get("Retry-After")))
        if r.status_code >= 400:
            raise RiotError(r.status_code)
        return r.json()

    async def account_by_riot_id(self, platform: str, riot_id: str) -> dict:
        name, _, tag = riot_id.partition("#")
        return await self._get(
            regional_for(platform), f"/riot/account/v1/accounts/by-riot-id/{quote(name)}/{quote(tag)}"
        )

    async def active_platform(self, puuid: str, regional: str = "europe") -> str | None:
        """The LoL server this account currently plays on (account-v1 works from any regional host)."""
        data = await self._get(regional, f"/riot/account/v1/region/by-game/lol/by-puuid/{quote(puuid)}")
        region = str((data or {}).get("region") or "").lower()
        return region if region in REGIONAL else None

    async def summoner_by_puuid(self, platform: str, puuid: str) -> dict:
        """summoner-v4: profileIconId and summonerLevel of the account on that LoL server."""
        return await self._get(platform, f"/lol/summoner/v4/summoners/by-puuid/{quote(puuid)}")

    async def active_game(self, platform: str, puuid: str) -> dict:
        return await self._get(platform, f"/lol/spectator/v5/active-games/by-summoner/{puuid}")

    async def mastery(self, platform: str, puuid: str, champion_id: int) -> dict | None:
        try:
            return await self._get(
                platform, f"/lol/champion-mastery/v4/champion-masteries/by-puuid/{puuid}/by-champion/{champion_id}"
            )
        except RiotNotFound:
            return None

    async def league_entries(self, platform: str, puuid: str) -> list[dict]:
        return await self._get(platform, f"/lol/league/v4/entries/by-puuid/{puuid}")

    async def match_ids(self, platform: str, puuid: str, *, count: int = 20, queue: int | None = None,
                        match_type: str | None = "ranked") -> list[str]:
        params: dict = {"start": 0, "count": count}
        if queue is not None:
            params["queue"] = queue
        if match_type:
            params["type"] = match_type
        return await self._get(regional_for(platform), f"/lol/match/v5/matches/by-puuid/{quote(puuid)}/ids", params)

    async def match(self, platform: str, match_id: str) -> dict:
        return await self._get(regional_for(platform), f"/lol/match/v5/matches/{match_id}")

    async def timeline(self, platform: str, match_id: str) -> dict:
        return await self._get(regional_for(platform), f"/lol/match/v5/matches/{match_id}/timeline")

    async def apex_league(self, platform: str, tier: str, queue: str = "RANKED_SOLO_5x5") -> dict:
        """tier: challenger | grandmaster | master. Entries carry `puuid`."""
        return await self._get(platform, f"/lol/league/v4/{tier}leagues/by-queue/{queue}")

    async def division_entries(self, platform: str, tier: str, division: str, *, page: int = 1,
                               queue: str = "RANKED_SOLO_5x5") -> list[dict]:
        """League-V4 entries of one division (IRON..DIAMOND, I..IV). Entries carry `puuid`."""
        return await self._get(platform, f"/lol/league/v4/entries/{queue}/{tier.upper()}/{division}",
                               {"page": page})

    async def queue_match_ids(self, platform: str, puuid: str, *, queue: int = 420, count: int = 20,
                              start_time: int | None = None) -> list[str]:
        """Match ids of one queue (any match type: ARAM, URF and Arena are not "ranked")."""
        params: dict = {"queue": queue, "start": 0, "count": count}
        if start_time is not None:
            params["startTime"] = start_time
        return await self._get(regional_for(platform), f"/lol/match/v5/matches/by-puuid/{quote(puuid)}/ids", params)


@dataclass
class StaticData:
    version: str
    champions_by_key: dict[int, str]  # 103 -> "Ahri" (Data Dragon id == match-v5 championName)
    item_names: dict[int, str]
    tags: dict[str, list[str]] = field(default_factory=dict)  # "Zed" -> ["Assassin"] (Data Dragon class tags)
    ranges: dict[str, int] = field(default_factory=dict)  # "Zed" -> 125 (base attack range)
    names: dict[str, str] = field(default_factory=dict)  # "MonkeyKing" -> "Wukong" (display name)
    rune_names: dict[int, str] = field(default_factory=dict)  # 8112 -> "Electrocute", 8100 -> "Domination"
    spell_names: dict[int, str] = field(default_factory=dict)  # 4 -> "Flash"

    def champion(self, key: int) -> str:
        return self.champions_by_key.get(int(key), str(key))

    def item(self, item_id: int) -> str:
        return self.item_names.get(int(item_id), f"item {item_id}")

    def rune(self, rune_id: int) -> str:
        return self.rune_names.get(int(rune_id), f"runa {rune_id}")

    def spell(self, spell_id: int) -> str:
        return self.spell_names.get(int(spell_id), f"spell {spell_id}")

    def display(self, champion: str) -> str:
        return self.names.get(champion, champion)


class DataDragon:
    """Champion/item names from Data Dragon, cached in Redis for 6 hours."""

    KEY = "ddragon:static:v3"

    def __init__(self, http: httpx.AsyncClient, redis: Redis, base: str) -> None:
        self.http, self.redis, self.base = http, redis, base.rstrip("/")

    async def load(self) -> StaticData:
        cached = await peek(self.redis, self.KEY)
        if cached:
            d = json.loads(cached)
        else:
            version = (await self._json("/api/versions.json"))[0]
            champs = (await self._json(f"/cdn/{version}/data/en_US/champion.json"))["data"]
            items = (await self._json(f"/cdn/{version}/data/en_US/item.json"))["data"]
            d = {
                "version": version,
                "champions": {c["key"]: c["id"] for c in champs.values()},
                "items": {k: v["name"] for k, v in items.items()},
                "tags": {c["id"]: c.get("tags", []) for c in champs.values()},
                "ranges": {c["id"]: int(c.get("stats", {}).get("attackrange", 0)) for c in champs.values()},
                "names": {c["id"]: c.get("name", c["id"]) for c in champs.values()},
                "runes": await self._runes(version),
                "spells": await self._spells(version),
            }
            await keep(self.redis, self.KEY, json.dumps(d), 6 * 3600)
        return StaticData(
            d["version"], {int(k): v for k, v in d["champions"].items()}, {int(k): v for k, v in d["items"].items()},
            d.get("tags", {}), d.get("ranges", {}), d.get("names", {}),
            {int(k): v for k, v in d.get("runes", {}).items()}, {int(k): v for k, v in d.get("spells", {}).items()},
        )

    async def _runes(self, version: str) -> dict[str, str]:
        """Rune trees and runes by id. Optional: names are nice to have, the ids work without them."""
        try:
            trees = await self._json(f"/cdn/{version}/data/en_US/runesReforged.json")
        except Exception:  # noqa: BLE001
            return {}
        out = {}
        for tree in trees or []:
            out[str(tree["id"])] = tree.get("name", "")
            for slot in tree.get("slots") or []:
                for rune in slot.get("runes") or []:
                    out[str(rune["id"])] = rune.get("name", "")
        return out

    async def _spells(self, version: str) -> dict[str, str]:
        try:
            data = (await self._json(f"/cdn/{version}/data/en_US/summoner.json"))["data"]
        except Exception:  # noqa: BLE001
            return {}
        return {str(v["key"]): v.get("name", k) for k, v in data.items() if str(v.get("key", "")).isdigit()}

    async def _json(self, path: str):
        r = await self.http.get(self.base + path)
        r.raise_for_status()
        return r.json()
