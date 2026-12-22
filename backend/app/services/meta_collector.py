"""Background sampler for the public tier lists.

Every cycle it takes the next few Challenger / Grandmaster players of each configured
server (the ladder is cached for 6 h, a cursor in Redis walks through it), asks Match-V5
for their recent games of every configured mode (ranked solo, ARAM, ARAM Mayhem, URF,
Arena) and stores every game it has not seen yet: the patch, the queue, the bans and every
pick (champion, role, win, spells, runes, final items). Nothing about the players is stored.

Division sample (Coach "compare me with my division"): every cycle also takes a few players of
the next Iron ... Diamond / Master division and stores their ranked solo games in division_picks
(per-player K/D/A, CS, vision, gold; no names). Apex ranked games already fetched are added there
too as tier APEX. Same pacer, so the request rate stays the same; a cycle just takes longer.

All requests go through one pacer (one request every `meta_request_interval` seconds),
and a 429 pauses the collector for twice the Retry-After, so the shared development key
keeps enough room for the paid features.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from datetime import UTC, datetime, timedelta

from redis.asyncio import Redis
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.config import Settings
from app.models import DivisionPick, MetaGame, MetaPick
from app.riot import DataDragon, RiotClient, RiotError, RiotNotConfigured, RiotNotFound, RiotRateLimited

log = logging.getLogger(__name__)

ROLES = ("TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY")
MIN_DURATION = 300  # remakes
STATUS_KEY = "meta:collector:status"


def patch_of(game_version: str) -> str | None:
    """"16.23.735.1234" -> "16.23"."""
    parts = str(game_version or "").split(".")
    if len(parts) < 2 or not parts[0].isdigit() or not parts[1].isdigit():
        return None
    return f"{int(parts[0])}.{int(parts[1])}"


def queue_mode(queue_id: int, modes: dict[str, list[int]]) -> str | None:
    for mode, queues in modes.items():
        if queue_id in queues:
            return mode
    return None


def _perks(p: dict) -> tuple[list[int], int, int]:
    """Match-V5 perks -> ([6 runes + 3 shards], primary tree, secondary tree)."""
    perks = p.get("perks") or {}
    styles = perks.get("styles") or []
    runes = [int(sel.get("perk") or 0) for st in styles for sel in (st.get("selections") or [])]
    stat = perks.get("statPerks") or {}
    shards = [int(stat.get(k) or 0) for k in ("offense", "flex", "defense")]
    primary = int(styles[0].get("style") or 0) if styles else 0
    sub = int(styles[1].get("style") or 0) if len(styles) > 1 else 0
    full = runes + shards
    return (full if len(full) == 9 and all(full) else []), primary, sub


def parse_match(match: dict, platform: str, champion_ids: dict[int, str],
                modes: dict[str, list[int]] | None = None) -> tuple[dict, list[dict]] | None:
    """Match-V5 payload -> (meta_games row, meta_picks rows), or None if it doesn't count.

    Ranked solo (queue 420) keeps the 5 roles and needs all 10 players with a role. The other
    modes (ARAM, URF, Arena...) are stored with role "ALL"; Arena counts the top half of the
    placements as wins.
    """
    modes = modes or {"ranked": [420]}
    info = match.get("info") or {}
    meta = match.get("metadata") or {}
    match_id = meta.get("matchId")
    patch = patch_of(info.get("gameVersion", ""))
    duration = int(info.get("gameDuration") or 0)
    queue = int(info.get("queueId") or 0)
    mode = queue_mode(queue, modes)
    if not match_id or not patch or duration < MIN_DURATION or mode is None:
        return None
    participants = info.get("participants") or []
    ranked = queue == 420
    if (ranked and len(participants) != 10) or len(participants) < 2:
        return None
    if any(p.get("gameEndedInEarlySurrender") for p in participants):
        return None
    placements = [int(p.get("placement") or 0) for p in participants]
    arena = any(placements) and all(placements)
    cut = max(placements) / 2 if arena else 0
    picks = []
    for p in participants:
        if ranked:
            role = p.get("teamPosition") or ""
            if role not in ROLES:
                return None  # role assignment failed, can't attribute the pick
        else:
            role = "ALL"
        key = int(p.get("championId") or 0)
        perks, primary, sub = _perks(p)
        win = int(p.get("placement") or 0) <= cut if arena else bool(p.get("win"))
        picks.append({
            "match_id": match_id,
            "champion": champion_ids.get(key) or str(p.get("championName") or key),
            "champion_key": key,
            "role": role,
            "win": win,
            "spells": [int(p.get("summoner1Id") or 0), int(p.get("summoner2Id") or 0)],
            "perks": perks,
            "primary_style": primary,
            "sub_style": sub,
            "items": [int(p.get(f"item{i}") or 0) for i in range(6) if p.get(f"item{i}")],
        })
    bans = sorted({int(b.get("championId", -1)) for t in info.get("teams") or [] for b in t.get("bans") or []} - {-1})
    end_ms = info.get("gameEndTimestamp") or (info.get("gameStartTimestamp") or 0) + duration * 1000
    game = {
        "match_id": match_id,
        "platform": platform,
        "patch": patch,
        "queue_id": queue,
        "duration_seconds": duration,
        "bans": bans,
        "played_at": datetime.fromtimestamp(end_ms / 1000, UTC),
    }
    return game, picks


def division_rows(match: dict, platform: str, tier: str) -> list[dict]:
    """Match-V5 payload -> division_picks rows (ranked solo with 10 assigned roles only)."""
    info = match.get("info") or {}
    match_id = (match.get("metadata") or {}).get("matchId")
    patch = patch_of(info.get("gameVersion", ""))
    duration = int(info.get("gameDuration") or 0)
    parts = info.get("participants") or []
    if (not match_id or not patch or duration < MIN_DURATION or int(info.get("queueId") or 0) != 420
            or len(parts) != 10 or any(p.get("gameEndedInEarlySurrender") for p in parts)
            or any((p.get("teamPosition") or "") not in ROLES for p in parts)):
        return []
    end_ms = info.get("gameEndTimestamp") or (info.get("gameStartTimestamp") or 0) + duration * 1000
    played = datetime.fromtimestamp(end_ms / 1000, UTC)
    return [{
        "match_id": match_id, "slot": i, "platform": platform, "tier": tier, "patch": patch, "queue_id": 420,
        "role": p["teamPosition"], "champion": str(p.get("championName") or p.get("championId")),
        "win": bool(p.get("win")), "duration_seconds": duration,
        "kills": int(p.get("kills") or 0), "deaths": int(p.get("deaths") or 0), "assists": int(p.get("assists") or 0),
        "cs": int(p.get("totalMinionsKilled") or 0) + int(p.get("neutralMinionsKilled") or 0),
        "vision_score": int(p.get("visionScore") or 0), "gold_earned": int(p.get("goldEarned") or 0),
        "played_at": played,
    } for i, p in enumerate(parts)]


def division_buckets(tiers: list[str]) -> list[tuple[str, str]]:
    """(tier, division) pairs the division sampler walks through; Master has no divisions."""
    out = []
    for t in tiers:
        t = t.upper()
        if t == "MASTER":
            out.append((t, "I"))
        elif t in ("IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND"):
            out += [(t, d) for d in ("I", "II", "III", "IV")]
    return out


class Pacer:
    """At most one request every `interval` seconds, plus pauses after a 429."""

    def __init__(self, interval: float) -> None:
        self.interval = interval
        self._next = 0.0
        self._lock = asyncio.Lock()

    async def wait(self) -> None:
        async with self._lock:
            now = time.monotonic()
            if self._next > now:
                await asyncio.sleep(self._next - now)
            self._next = max(now, self._next) + self.interval

    def pause(self, seconds: float) -> None:
        self._next = max(self._next, time.monotonic() + seconds)


class MetaCollector:
    def __init__(self, settings: Settings, riot: RiotClient, ddragon: DataDragon, redis: Redis,
                 sessionmaker: async_sessionmaker) -> None:
        self.s, self.riot, self.ddragon, self.redis, self.sessionmaker = settings, riot, ddragon, redis, sessionmaker
        self.pacer = Pacer(settings.meta_request_interval)
        self.stored = 0

    async def _call(self, fn, *args, **kwargs):
        while True:
            await self.pacer.wait()
            try:
                return await fn(*args, **kwargs)
            except RiotRateLimited as exc:
                log.info("meta collector: rate limited, pausing %ss", exc.retry_after * 2)
                self.pacer.pause(exc.retry_after * 2)

    async def _ladder(self, platform: str) -> list[str]:
        key = f"meta:ladder:{platform}"
        cached = await self.redis.get(key)
        if cached:
            return json.loads(cached)
        puuids: list[str] = []
        for tier in self.s.meta_apex_tiers:
            try:
                league = await self._call(self.riot.apex_league, platform, tier)
            except RiotNotFound:
                continue
            entries = sorted(league.get("entries") or [], key=lambda e: -(e.get("leaguePoints") or 0))
            puuids += [e["puuid"] for e in entries if e.get("puuid")]
        await self.redis.set(key, json.dumps(puuids), ex=6 * 3600)
        return puuids

    async def _next_players(self, platform: str) -> list[str]:
        ladder = await self._ladder(platform)
        if not ladder:
            return []
        n = min(self.s.meta_players_per_cycle, len(ladder))
        start = int(await self.redis.incrby(f"meta:cursor:{platform}", n)) - n
        return [ladder[(start + i) % len(ladder)] for i in range(n)]

    async def _division_players(self, platform: str) -> list[tuple[str, str]]:
        """A few (puuid, tier) of the next division bucket. One League-V4 page per bucket, cached 6 h."""
        buckets = division_buckets(self.s.meta_division_tiers)
        n = self.s.meta_division_players_per_cycle
        if not buckets or n <= 0:
            return []
        step = int(await self.redis.incr(f"meta:divcursor:{platform}")) - 1
        tier, division = buckets[step % len(buckets)]
        key = f"meta:division:{platform}:{tier}:{division}"
        cached = await self.redis.get(key)
        if cached:
            puuids = json.loads(cached)
        else:
            try:
                if tier == "MASTER":
                    entries = (await self._call(self.riot.apex_league, platform, "master")).get("entries") or []
                else:
                    entries = await self._call(self.riot.division_entries, platform, tier, division)
            except RiotNotFound:
                entries = []
            puuids = [e["puuid"] for e in entries or [] if e.get("puuid")]
            await self.redis.set(key, json.dumps(puuids), ex=6 * 3600)
        if not puuids:
            return []
        # The same bucket comes back after a full round: start further down its page each time.
        rnd = step // len(buckets)
        start = (rnd * n) % len(puuids)
        return [(puuids[(start + i) % len(puuids)], tier) for i in range(min(n, len(puuids)))]

    async def _division_known(self, ids: list[str]) -> set[str]:
        if not ids:
            return set()
        async with self.sessionmaker() as session:
            rows = await session.scalars(select(DivisionPick.match_id).where(DivisionPick.match_id.in_(ids)).distinct())
            return set(rows)

    async def _store_division(self, rows: list[dict]) -> bool:
        if not rows:
            return False
        async with self.sessionmaker() as session:
            res = await session.execute(insert(DivisionPick).values(rows).on_conflict_do_nothing())
            await session.commit()
        return bool(res.rowcount)

    async def _sample_divisions(self, platform: str, since: int) -> int:
        new = 0
        for puuid, tier in await self._division_players(platform):
            try:
                ids = await self._call(self.riot.queue_match_ids, platform, puuid, queue=420,
                                       count=self.s.meta_division_matches_per_player, start_time=since)
            except RiotNotFound:
                continue
            known = await self._division_known(ids)
            for match_id in ids:
                if match_id in known:
                    continue
                try:
                    match = await self._call(self.riot.match, platform, match_id)
                except RiotNotFound:
                    continue
                if await self._store_division(division_rows(match, platform, tier)):
                    new += 1
        return new

    async def _known(self, ids: list[str]) -> set[str]:
        if not ids:
            return set()
        async with self.sessionmaker() as session:
            rows = await session.scalars(select(MetaGame.match_id).where(MetaGame.match_id.in_(ids)))
            return set(rows)

    async def _store(self, game: dict, picks: list[dict]) -> bool:
        async with self.sessionmaker() as session:
            inserted = (await session.execute(
                insert(MetaGame).values(**game).on_conflict_do_nothing(index_elements=["match_id"])
                .returning(MetaGame.match_id)
            )).scalar_one_or_none()
            if inserted is None:
                return False
            await session.execute(insert(MetaPick), picks)
            await session.commit()
        return True

    async def prune(self) -> None:
        cutoff = datetime.now(UTC) - timedelta(days=self.s.meta_retention_days)
        async with self.sessionmaker() as session:
            await session.execute(delete(MetaGame).where(MetaGame.played_at < cutoff))
            await session.execute(delete(DivisionPick).where(DivisionPick.played_at < cutoff))
            await session.commit()

    async def run_cycle(self) -> int:
        """One pass over every platform. Returns the number of new games stored."""
        static = await self.ddragon.load()
        champion_ids = static.champions_by_key
        since = int((datetime.now(UTC) - timedelta(days=self.s.meta_lookback_days)).timestamp())
        new = 0
        queues = [q for qs in self.s.meta_modes.values() for q in qs]
        for platform in self.s.meta_platforms:
            for puuid in await self._next_players(platform):
                ids: list[str] = []
                for queue in queues:
                    count = self.s.meta_matches_per_player if queue == 420 else self.s.meta_side_matches_per_player
                    try:
                        ids += await self._call(self.riot.queue_match_ids, platform, puuid, queue=queue,
                                                count=count, start_time=since)
                    except RiotNotFound:
                        continue
                ids = list(dict.fromkeys(ids))
                known = await self._known(ids)
                for match_id in ids:
                    if match_id in known:
                        continue
                    try:
                        match = await self._call(self.riot.match, platform, match_id)
                    except RiotNotFound:
                        continue
                    parsed = parse_match(match, platform, champion_ids, self.s.meta_modes)
                    if parsed and await self._store(*parsed):
                        new += 1
                    # Apex ranked games also feed the division sample (tier APEX), no extra request.
                    await self._store_division(division_rows(match, platform, "APEX"))
            new += await self._sample_divisions(platform, since)
        self.stored += new
        await self.redis.set(STATUS_KEY, json.dumps({
            "last_cycle_at": datetime.now(UTC).isoformat(), "last_cycle_new": new, "stored_since_start": self.stored,
        }))
        return new

    async def run_forever(self) -> None:
        log.info("meta collector: started for %s", ",".join(self.s.meta_platforms))
        cycles = 0
        while True:
            try:
                await self.run_cycle()
                if cycles % 50 == 0:
                    await self.prune()
                cycles += 1
            except asyncio.CancelledError:
                raise
            except RiotNotConfigured:
                log.warning("meta collector: RIOT_API_KEY missing, stopping")
                return
            except RiotError as exc:
                log.warning("meta collector: riot error %s, retrying later", exc.status)
                await asyncio.sleep(120)
            except Exception:  # keep the API up whatever happens here
                log.exception("meta collector: cycle failed")
                await asyncio.sleep(120)
            await asyncio.sleep(self.s.meta_cycle_pause)
