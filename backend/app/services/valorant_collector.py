"""Background sampler for the real VALORANT agent statistics (v2.9.0).

Every cycle, for each configured region, it asks val-match-v1 which competitive matches ended
in the last ~10 minutes (`recent-matches/by-queue/competitive`), loads the ones it has not seen
yet and stores the match facts: act, map, rounds, and for each of the 10 players the agent, the
rank tier, the result and the match totals (score, K/D/A, damage, hit locations). Nothing that
identifies a player (name, tag, PUUID) is stored.

`agent_stats()` turns the stored picks into the shape of /api/v1/valorant/agents/stats for the
current act, filtered by rank and map. All requests go through one pacer and a 429 pauses the
collector, like the League collector in meta_collector.py.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
from redis.asyncio import Redis
from sqlalchemy import Integer, cast, delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.config import Settings
from app.models import ValGame, ValPick
from app.riot import RiotError, RiotNotFound, RiotRateLimited
from app.services.meta_collector import Pacer

log = logging.getLogger(__name__)

STATUS_KEY = "val:collector:status"
ACT_NAME_KEY = "val:act-name:"
MIN_ROUNDS = 13  # a finished competitive match has at least 13 rounds; shorter ones were remakes / surrenders

# competitiveTier -> rank filter (app ids in src/valorant/types.ts)
_TIER_NAMES = ["Iron", "Bronze", "Silver", "Gold", "Platinum", "Diamond", "Ascendant", "Immortal"]
TIER_RANGES: dict[str, tuple[int, int]] = {name: (3 + i * 3, 5 + i * 3) for i, name in enumerate(_TIER_NAMES)}
TIER_RANGES["Radiant"] = (27, 27)
TIER_RANGES["immortal+"] = (24, 27)


def app_id(name: str) -> str:
    """"KAY/O" -> "kayo", "Ascent" -> "ascent"."""
    return re.sub(r"[^a-z0-9]", "", str(name or "").lower())


class ValorantApi:
    """Small val-match-v1 / val-content-v1 client with the production key."""

    def __init__(self, http: httpx.AsyncClient, api_key: str) -> None:
        self.http, self.key = http, api_key

    async def _get(self, region: str, path: str) -> Any:
        res = await self.http.get(f"https://{region}.api.riotgames.com{path}", headers={"X-Riot-Token": self.key})
        if res.status_code == 404:
            raise RiotNotFound(404)
        if res.status_code == 429:
            raise RiotRateLimited(int(res.headers.get("Retry-After") or 10))
        if res.status_code >= 400:
            raise RiotError(res.status_code, res.text[:200])
        return res.json()

    async def content(self, region: str) -> dict:
        return await self._get(region, "/val/content/v1/contents")

    async def recent_matches(self, region: str, queue: str = "competitive") -> list[str]:
        data = await self._get(region, f"/val/match/v1/recent-matches/by-queue/{queue}")
        return [str(m) for m in data.get("matchIds") or []]

    async def match(self, region: str, match_id: str) -> dict:
        return await self._get(region, f"/val/match/v1/matches/{match_id}")


class Catalog:
    """Riot ids -> app ids, from val-content-v1 (agents by uuid, maps by asset path, act names)."""

    def __init__(self, content: dict) -> None:
        self.agents = {str(c.get("id", "")).lower(): app_id(c.get("name", "")) for c in content.get("characters") or []}
        self.maps: dict[str, str] = {}
        for m in content.get("maps") or []:
            mid = app_id(m.get("name", ""))
            for k in (m.get("assetPath"), m.get("id")):
                if k:
                    self.maps[str(k).lower()] = mid
        self.acts = {str(a.get("id", "")).lower(): a.get("name") or "" for a in content.get("acts") or []}


def parse_val_match(match: dict, region: str, catalog: Catalog) -> tuple[dict, list[dict]] | None:
    """val-match-v1 MatchDto -> (val_games row, val_picks rows), or None if it doesn't count."""
    info = match.get("matchInfo") or {}
    match_id = info.get("matchId")
    if not match_id or str(info.get("queueId") or "").lower() != "competitive" or info.get("isCompleted") is False:
        return None
    map_id = catalog.maps.get(str(info.get("mapId") or "").lower())
    players = [p for p in match.get("players") or [] if p.get("characterId")]
    if not map_id or len(players) != 10:
        return None
    teams = {t.get("teamId"): t for t in match.get("teams") or []}
    rounds = max((int(t.get("roundsPlayed") or 0) for t in teams.values()), default=0)
    if rounds < MIN_ROUNDS or not any(t.get("won") for t in teams.values()):
        return None  # remake, early surrender or a draw: no winner to credit

    # Damage and hit locations per player, summed over every round.
    hits: dict[str, list[int]] = {}
    for rnd in match.get("roundResults") or []:
        for ps in rnd.get("playerStats") or []:
            acc = hits.setdefault(ps.get("puuid") or "", [0, 0, 0, 0])
            for d in ps.get("damage") or []:
                acc[0] += int(d.get("damage") or 0)
                acc[1] += int(d.get("headshots") or 0)
                acc[2] += int(d.get("bodyshots") or 0)
                acc[3] += int(d.get("legshots") or 0)

    picks = []
    for p in players:
        agent = catalog.agents.get(str(p["characterId"]).lower())
        if not agent:
            return None  # new agent the content endpoint doesn't know yet: skip the match
        st = p.get("stats") or {}
        dmg, hs, bs, ls = hits.get(p.get("puuid") or "", [0, 0, 0, 0])
        picks.append({
            "match_id": match_id,
            "agent": agent,
            "tier": int(p.get("competitiveTier") or 0),
            "won": bool((teams.get(p.get("teamId")) or {}).get("won")),
            "rounds": int(st.get("roundsPlayed") or rounds),
            "score": int(st.get("score") or 0),
            "kills": int(st.get("kills") or 0),
            "deaths": int(st.get("deaths") or 0),
            "assists": int(st.get("assists") or 0),
            "damage": dmg, "headshots": hs, "bodyshots": bs, "legshots": ls,
        })
    start = int(info.get("gameStartMillis") or 0) + int(info.get("gameLengthMillis") or 0)
    game = {
        "match_id": match_id,
        "region": region,
        "act_id": str(info.get("seasonId") or "").lower(),
        "map_id": map_id,
        "rounds": rounds,
        "played_at": datetime.fromtimestamp(start / 1000, UTC) if start else datetime.now(UTC),
    }
    return game, picks


class ValorantCollector:
    def __init__(self, settings: Settings, api: ValorantApi, redis: Redis, sessionmaker: async_sessionmaker) -> None:
        self.s, self.api, self.redis, self.sessionmaker = settings, api, redis, sessionmaker
        self.pacer = Pacer(settings.valorant_request_interval)
        self._catalogs: dict[str, tuple[float, Catalog]] = {}
        self.stored = 0

    async def _call(self, fn, *args):
        while True:
            await self.pacer.wait()
            try:
                return await fn(*args)
            except RiotRateLimited as exc:
                log.info("valorant collector: rate limited, pausing %ss", exc.retry_after * 2)
                self.pacer.pause(exc.retry_after * 2)

    async def _catalog(self, region: str) -> Catalog:
        hit = self._catalogs.get(region)
        if hit and time.monotonic() - hit[0] < 6 * 3600:
            return hit[1]
        cat = Catalog(await self._call(self.api.content, region))
        self._catalogs[region] = (time.monotonic(), cat)
        for act_id, name in cat.acts.items():
            if name:
                await self.redis.set(ACT_NAME_KEY + act_id, name, ex=30 * 86400)
        return cat

    async def _known(self, ids: list[str]) -> set[str]:
        if not ids:
            return set()
        async with self.sessionmaker() as session:
            return set(await session.scalars(select(ValGame.match_id).where(ValGame.match_id.in_(ids))))

    async def _store(self, game: dict, picks: list[dict]) -> bool:
        async with self.sessionmaker() as session:
            inserted = (await session.execute(
                insert(ValGame).values(**game).on_conflict_do_nothing(index_elements=["match_id"]).returning(ValGame.match_id)
            )).scalar_one_or_none()
            if inserted is None:
                return False
            await session.execute(insert(ValPick), picks)
            await session.commit()
        return True

    async def prune(self) -> None:
        cutoff = datetime.now(UTC) - timedelta(days=self.s.valorant_retention_days)
        async with self.sessionmaker() as session:
            await session.execute(delete(ValGame).where(ValGame.played_at < cutoff))
            await session.commit()

    async def run_cycle(self) -> int:
        new = 0
        for region in self.s.valorant_regions:
            catalog = await self._catalog(region)
            ids = await self._call(self.api.recent_matches, region)
            known = await self._known(ids)
            fresh = [m for m in ids if m not in known][: self.s.valorant_matches_per_cycle]
            for match_id in fresh:
                try:
                    match = await self._call(self.api.match, region, match_id)
                except RiotNotFound:
                    continue
                parsed = parse_val_match(match, region, catalog)
                if parsed and await self._store(*parsed):
                    new += 1
        self.stored += new
        await self.redis.set(STATUS_KEY, json.dumps({
            "last_cycle_at": datetime.now(UTC).isoformat(), "last_cycle_new": new, "stored_since_start": self.stored,
        }))
        return new

    async def run_forever(self) -> None:
        log.info("valorant collector: started for %s", ",".join(self.s.valorant_regions))
        cycles = 0
        while True:
            try:
                await self.run_cycle()
                if cycles % 50 == 0:
                    await self.prune()
                cycles += 1
            except asyncio.CancelledError:
                raise
            except RiotError as exc:
                if exc.status in (401, 403):
                    log.warning("valorant collector: key refused (%s), stopping", exc.status)
                    return
                log.warning("valorant collector: riot error %s, retrying later", exc.status)
                await asyncio.sleep(120)
            except Exception:  # keep the API up whatever happens here
                log.exception("valorant collector: cycle failed")
                await asyncio.sleep(120)
            await asyncio.sleep(self.s.valorant_cycle_pause)


# ---------------------------------------------------------------- aggregation

def _tier(score: float) -> str:
    return "S" if score >= 0.78 else "A" if score >= 0.58 else "B" if score >= 0.38 else "C" if score >= 0.2 else "D"


async def current_act(sessionmaker: async_sessionmaker) -> str | None:
    """The act of the newest stored match."""
    async with sessionmaker() as session:
        return await session.scalar(select(ValGame.act_id).order_by(ValGame.played_at.desc()).limit(1))


async def agent_stats(sessionmaker: async_sessionmaker, redis: Redis | None, rank: str, map_id: str,
                      min_matches: int) -> dict[str, Any] | None:
    """Real agent statistics for the current act, or None while there are fewer than `min_matches` matches."""
    act = await current_act(sessionmaker)
    if not act:
        return None
    filters = [ValGame.act_id == act]
    if map_id != "all":
        filters.append(ValGame.map_id == map_id)
    if rank in TIER_RANGES:
        lo, hi = TIER_RANGES[rank]
        filters.append(ValPick.tier.between(lo, hi))
    async with sessionmaker() as session:
        rows = (await session.execute(
            select(
                ValPick.agent,
                func.count(), func.count(func.distinct(ValPick.match_id)), func.sum(cast(ValPick.won, Integer)),
                func.sum(ValPick.rounds), func.sum(ValPick.score), func.sum(ValPick.kills), func.sum(ValPick.deaths),
                func.sum(ValPick.assists), func.sum(ValPick.damage), func.sum(ValPick.headshots),
                func.sum(ValPick.bodyshots), func.sum(ValPick.legshots),
            ).join(ValGame, ValGame.match_id == ValPick.match_id).where(*filters).group_by(ValPick.agent)
        )).all()
        matches = int(await session.scalar(
            select(func.count(func.distinct(ValPick.match_id))).join(ValGame, ValGame.match_id == ValPick.match_id).where(*filters)
        ) or 0)
    if matches < min_matches:
        return None
    total_picks = sum(int(r[1]) for r in rows) or 1
    out = []
    for agent, picks, games, wins, rounds, score, kills, deaths, assists, dmg, hs, bs, ls in rows:
        picks, wins, rounds = int(picks), int(wins or 0), int(rounds or 0) or 1
        deaths = int(deaths or 0) or 1
        shots = int(hs or 0) + int(bs or 0) + int(ls or 0)
        out.append({
            "agentId": agent,
            "pickRate": round(picks / total_picks * 100, 1),
            "winRate": round(wins / picks * 100, 1),
            "avgScore": round(int(score or 0) / rounds),
            "avgDamage": round(int(dmg or 0) / rounds),
            "headshot": round(int(hs or 0) / shots * 100, 1) if shots else 0.0,
            "kd": round(int(kills or 0) / deaths, 2),
            "kda": round((int(kills or 0) + int(assists or 0)) / deaths, 2),
            "matches": int(games),
            "tier": "B",
            "_wins": wins, "_picks": picks,
        })
    max_pick = max((r["pickRate"] for r in out), default=1) or 1
    for r in out:
        # Shrink small samples toward 50% so a 3-0 agent doesn't top the list.
        wr = (r.pop("_wins") + 10) / (r.pop("_picks") + 20) * 100
        r["tier"] = _tier(min(1.0, max(0.0, (wr - 47.5) / 5)) * 0.75 + r["pickRate"] / max_pick * 0.25)
    out.sort(key=lambda x: -x["pickRate"])
    name = await redis.get(ACT_NAME_KEY + act) if redis is not None else None
    return {"rank": rank, "map": map_id, "patch": name or "Current act", "matches": matches, "source": "riot", "rows": out}
