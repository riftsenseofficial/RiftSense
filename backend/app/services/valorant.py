"""VALORANT data service (v2.8.0).

The desktop app's VALORANT module reads everything through /api/v1/valorant/* (routers/valorant.py),
which asks one `ValorantProvider`:

  PreviewProvider  realistic, stable data generated from a seed (same filter -> same numbers), so
                   every screen works before the VALORANT production API key is connected
  RiotProvider     the VALORANT API with VALORANT_API_KEY (server-side only): the ranked leaderboard
                   comes from val-ranked-v1, and agent statistics from the competitive matches that
                   services/valorant_collector.py samples from val-match-v1 (v2.9.0). Until enough
                   matches are stored, or on any error, that request falls back to the preview, and
                   every response says which `source` it is. Player profiles stay preview: Riot only
                   allows a player's VALORANT match history after that player signs in with RSO.

Responses use the same camelCase shapes as src/valorant/types.ts in the app.

The Tactical Advisor and the Lineup Overlay of the next update plug in through `TacticalAdvisor`
(see `NullTacticalAdvisor`): the router already exposes /api/v1/valorant/tactical/plan.
"""

from __future__ import annotations

import json
import logging
import random
import time
import zlib
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Protocol

import httpx

log = logging.getLogger(__name__)

# ---------------------------------------------------------------- catalog (ids match the app)

ROLES = {
    "Duelist": ["jett", "reyna", "raze", "phoenix", "yoru", "neon", "iso", "waylay"],
    "Initiator": ["sova", "breach", "skye", "kayo", "fade", "gekko", "tejo"],
    "Controller": ["omen", "brimstone", "viper", "astra", "harbor", "clove"],
    "Sentinel": ["sage", "killjoy", "cypher", "chamber", "deadlock", "vyse", "veto"],
}
AGENT_ROLE = {a: r for r, agents in ROLES.items() for a in agents}
AGENTS = list(AGENT_ROLE)
MAPS = ["ascent", "haven", "bind", "split", "breeze", "icebox", "lotus", "sunset", "pearl", "fracture", "abyss", "corrode"]
MAP_POOL = MAPS[:7]
WEAPONS = {
    "classic": "Sidearm", "shorty": "Sidearm", "frenzy": "Sidearm", "ghost": "Sidearm", "sheriff": "Sidearm",
    "stinger": "SMG", "spectre": "SMG", "bucky": "Shotgun", "judge": "Shotgun", "bulldog": "Rifle",
    "guardian": "Rifle", "phantom": "Rifle", "vandal": "Rifle", "marshal": "Sniper", "outlaw": "Sniper",
    "operator": "Sniper", "ares": "Machine Gun", "odin": "Machine Gun", "melee": "Melee",
}
RANK_TIERS = ["Iron", "Bronze", "Silver", "Gold", "Platinum", "Diamond", "Ascendant", "Immortal", "Radiant"]
RANK_FILTERS = ["all", "immortal+", *RANK_TIERS]
REGIONS = ["eu", "na", "ap", "kr", "latam", "br"]
QUEUES = ["competitive", "unrated", "swiftplay", "spikerush", "deathmatch"]
ACTS = ["Current act", "Previous act", "Two acts ago"]

BASE = {
    "jett": (14, 49.6), "reyna": (10, 48.9), "raze": (9, 50.1), "phoenix": (4, 49.2), "yoru": (3, 48.7),
    "neon": (5, 49.5), "iso": (3, 48.5), "waylay": (4, 49.1), "sova": (12, 50.4), "breach": (4, 50.8),
    "skye": (7, 50.2), "kayo": (6, 50.6), "fade": (8, 50.0), "gekko": (6, 50.9), "tejo": (6, 50.7),
    "omen": (14, 50.3), "brimstone": (5, 51.1), "viper": (8, 50.5), "astra": (3, 49.4), "harbor": (2, 49.0),
    "clove": (9, 50.2), "sage": (8, 50.8), "killjoy": (9, 50.9), "cypher": (6, 50.1), "chamber": (3, 49.3),
    "deadlock": (2, 49.6), "vyse": (7, 51.2), "veto": (4, 50.4),
}
ROLE_LINE = {
    "Duelist": (248, 162, 24, 1.10),
    "Initiator": (214, 140, 22, 1.01),
    "Controller": (202, 133, 21, 0.96),
    "Sentinel": (208, 136, 22, 0.99),
}
MAP_FIT = {
    "ascent": ["sova", "killjoy", "omen", "jett", "kayo"],
    "haven": ["sova", "breach", "killjoy", "jett", "omen"],
    "bind": ["brimstone", "viper", "raze", "skye", "cypher"],
    "split": ["raze", "omen", "sage", "cypher", "skye"],
    "breeze": ["viper", "sova", "chamber", "jett", "kayo"],
    "icebox": ["viper", "sova", "killjoy", "sage", "jett"],
    "lotus": ["fade", "omen", "viper", "raze", "killjoy"],
    "sunset": ["omen", "cypher", "neon", "gekko", "breach"],
    "pearl": ["astra", "fade", "killjoy", "jett", "harbor"],
    "fracture": ["brimstone", "breach", "neon", "fade", "chamber"],
    "abyss": ["omen", "sova", "jett", "vyse", "tejo"],
    "corrode": ["clove", "waylay", "tejo", "vyse", "sova"],
}
HIGH_ELO = {"jett", "omen", "sova", "viper", "fade", "chamber", "astra", "yoru", "neon"}
LOW_ELO = {"reyna", "phoenix", "sage", "brimstone", "gekko", "clove", "iso"}

# Riot routing for val-ranked-v1 / val-content-v1.
SHARD = {"eu": "eu", "na": "na", "ap": "ap", "kr": "kr", "latam": "latam", "br": "br"}


def _rng(seed: str) -> random.Random:
    return random.Random(seed)


def _r1(v: float, d: int = 1) -> float:
    return round(v, d)


def _rank_level(rank: str) -> float:
    if rank == "all":
        return 0.5
    if rank == "immortal+":
        return 1.0
    return RANK_TIERS.index(rank) / (len(RANK_TIERS) - 1)


def _tier(score: float) -> str:
    return "S" if score >= 0.78 else "A" if score >= 0.58 else "B" if score >= 0.38 else "C" if score >= 0.2 else "D"


# ---------------------------------------------------------------- preview generator

def preview_agent_stats(rank: str = "all", map_id: str = "all") -> dict[str, Any]:
    r = _rng(f"agents:{rank}:{map_id}")
    lvl = _rank_level(rank)
    fit = MAP_FIT.get(map_id, []) if map_id != "all" else []
    raw = []
    for a in AGENTS:
        w, win = BASE[a]
        elo = 0.6 + lvl * 0.8 if a in HIGH_ELO else 1.4 - lvl * 0.8 if a in LOW_ELO else 1.0
        on_map = 1.9 - fit.index(a) * 0.12 if a in fit else (1.0 if map_id == "all" else 0.8)
        weight = w * elo * on_map * r.uniform(0.85, 1.15)
        wr = win + (1.1 if a in fit else 0) + ((lvl - 0.5) * 1.6 if a in HIGH_ELO else 0) + r.uniform(-1.2, 1.2)
        raw.append((a, weight, wr))
    total = sum(x[1] for x in raw)
    base_matches = 1_840_000 if rank == "all" else 96_000 if rank == "immortal+" else 210_000
    matches = round(base_matches * (1 if map_id == "all" else 0.14) * r.uniform(0.92, 1.08))
    rows = []
    for a, weight, wr in raw:
        score, dmg, hs, kd_line = ROLE_LINE[AGENT_ROLE[a]]
        skill = 0.9 + lvl * 0.22
        kd = kd_line * r.uniform(0.95, 1.05) * (0.97 + (wr - 50) / 60)
        assist = {"Initiator": 0.62, "Controller": 0.55, "Sentinel": 0.45}.get(AGENT_ROLE[a], 0.32)
        pick = weight / total * 100
        rows.append({
            "agentId": a,
            "pickRate": _r1(pick),
            "winRate": _r1(wr),
            "avgScore": round(score * r.uniform(0.96, 1.05) * skill),
            "avgDamage": round(dmg * r.uniform(0.95, 1.05) * skill),
            "headshot": _r1(hs * r.uniform(0.92, 1.08) * (0.85 + lvl * 0.35)),
            "kd": _r1(kd, 2),
            "kda": _r1(kd + assist * r.uniform(0.9, 1.1), 2),
            "matches": round(matches * pick / 10),
            "tier": "B",
        })
    max_pick = max(x["pickRate"] for x in rows) or 1
    for row in rows:
        s = min(1.0, max(0.0, (row["winRate"] - 47.5) / 5)) * 0.75 + row["pickRate"] / max_pick * 0.25
        row["tier"] = _tier(s)
    rows.sort(key=lambda x: -x["pickRate"])
    return {"rank": rank, "map": map_id, "patch": ACTS[0], "matches": matches, "source": "preview", "rows": rows}


_NAME_A = ["Night", "Echo", "Vanta", "Hex", "Cold", "Aero", "Rune", "Flux", "Nova", "Ghost", "Kairo", "Lumen",
           "Sable", "Zeph", "Onyx", "Riven", "Static", "Volt", "Mira", "Talon", "Juno", "Kite", "Sol", "Drift"]
_NAME_B = ["fall", "shot", "line", "byte", "wave", "peak", "mark", "fox", "glass", "core", "hush", "zero",
           "lynx", "tide", "bloom", "craft", "arc", "vow", "dash", "veil"]
_TAGS = {
    "eu": ["EUW", "EUNE", "0001", "GG", "SRB", "DE1"], "na": ["NA1", "USA", "777", "WEST", "EAST"],
    "ap": ["APAC", "SG2", "PH1", "JP1", "AU"], "kr": ["KR1", "KOR", "1004"], "latam": ["LAS", "LAN", "MX1"],
    "br": ["BR1", "BRA", "011"],
}


def preview_leaderboard(region: str = "eu", act: str = ACTS[0], size: int = 200) -> dict[str, Any]:
    r = _rng(f"lb:{region}:{act}")
    used: set[str] = set()
    players = []
    rating = round(r.uniform(1080, 1240))
    for i in range(1, size + 1):
        while True:
            name = f"{r.choice(_NAME_A)}{r.choice(_NAME_B)}{r.randint(1, 99) if r.random() < 0.25 else ''}"
            if name not in used:
                break
        used.add(name)
        players.append({
            "position": i,
            "gameName": name,
            "tagLine": r.choice(_TAGS.get(region, _TAGS["eu"])),
            "rating": rating,
            "wins": round(r.uniform(70, 210) * (1 - i / (size * 2.2))),
            "tier": "Radiant" if i <= round(size * 0.6) else "Immortal",
            "topAgent": r.choices(AGENTS, weights=[3 if a in HIGH_ELO else 1 for a in AGENTS])[0],
            "winRate": _r1(r.uniform(54, 66) - i / 40),
        })
        rating -= round(r.uniform(4, 22) if i < 10 else r.uniform(1, 6))
    return {"region": region, "act": act, "source": "preview", "players": players}


_MODE_WEIGHT = {"competitive": 0.62, "unrated": 0.14, "swiftplay": 0.1, "spikerush": 0.06, "deathmatch": 0.08}
_WEAPON_SHARE = {
    "vandal": 0.46, "phantom": 0.16, "operator": 0.06, "sheriff": 0.07, "spectre": 0.05, "ghost": 0.05,
    "classic": 0.03, "guardian": 0.03, "marshal": 0.02, "outlaw": 0.015, "judge": 0.015, "bulldog": 0.012,
    "stinger": 0.008, "frenzy": 0.006, "odin": 0.004, "ares": 0.003, "bucky": 0.003, "shorty": 0.002, "melee": 0.002,
}


def preview_profile(game_name: str, tag_line: str, region: str = "eu", now: datetime | None = None) -> dict[str, Any]:
    key = f"{game_name.lower()}#{tag_line.lower()}"
    r = _rng(f"profile:{key}")
    skill = r.uniform(0.35, 0.92)
    mains = r.sample(AGENTS, 5)
    main_w = [0.38, 0.24, 0.16, 0.12, 0.1]
    pool = [m for m in MAPS if m in MAP_POOL or r.random() < 0.3]
    t = (now or datetime.now(UTC)) - timedelta(hours=r.uniform(1, 5))
    matches = []
    for i in range(48):
        mode = r.choices(list(_MODE_WEIGHT), weights=list(_MODE_WEIGHT.values()))[0]
        agent = r.choices(mains, weights=main_w)[0]
        role = AGENT_ROLE[agent]
        won = r.random() < 0.43 + skill * 0.15
        draw = mode == "competitive" and r.random() < 0.03
        if mode == "spikerush":
            rounds = [4, r.randint(0, 3)]
        elif mode == "swiftplay":
            rounds = [5, r.randint(1, 4)]
        elif mode == "deathmatch":
            rounds = [0, 0]
        else:
            rounds = [13, 11 if r.random() < 0.18 else r.randint(4, 11)]
        total_rounds = 1 if mode == "deathmatch" else sum(rounds)
        duel = 1.15 if role == "Duelist" else 1.0 if role == "Initiator" else 0.92
        if mode == "deathmatch":
            kills, deaths, assists = r.randint(18, 40), r.randint(14, 32), 0
        else:
            kills = max(2, round(total_rounds * r.uniform(0.55, 1.15) * duel * (0.8 + skill * 0.5)))
            deaths = max(3, round(total_rounds * r.uniform(0.55, 0.85)))
            assists = round(total_rounds * r.uniform(0.12, 0.4) * (0.7 if role == "Duelist" else 1.2))
        acs = round(kills * r.uniform(8, 11)) if mode == "deathmatch" else round(kills / max(1, total_rounds) * 220 + r.uniform(25, 70))
        rr = None
        if mode == "competitive":
            rr = r.randint(-2, 3) if draw else r.randint(14, 27) if won else -r.randint(10, 22)
        matches.append({
            "id": f"m{i}-{zlib.crc32(f'{key}:{i}'.encode()):x}",
            "playedAt": t.isoformat().replace("+00:00", "Z"),
            "mode": mode,
            "mapId": r.choice(pool),
            "agentId": agent,
            "won": False if draw else won,
            "draw": draw,
            "roundsWon": 12 if draw else rounds[0] if won else rounds[1],
            "roundsLost": 12 if draw else rounds[1] if won else rounds[0],
            "kills": kills, "deaths": deaths, "assists": assists, "acs": acs,
            "headshot": _r1(r.uniform(14, 30) * (0.8 + skill * 0.4)),
            "adr": round(acs * r.uniform(0.6, 0.7)),
            "rrDelta": rr,
            "placement": r.randint(1, 10),
        })
        t -= timedelta(hours=r.uniform(0.6, 1.1) if r.random() < 0.75 else r.uniform(14, 40))

    ranked = [m for m in matches if m["mode"] != "deathmatch"]

    def agg(lst: list[dict], f: str) -> float:
        return sum(m[f] for m in lst)

    kills, deaths, assists = agg(ranked, "kills"), agg(ranked, "deaths") or 1, agg(ranked, "assists")
    wins = sum(1 for m in ranked if m["won"])
    rounds_played = sum(m["roundsWon"] + m["roundsLost"] for m in ranked) or 1
    hs = _r1(agg(ranked, "headshot") / max(1, len(ranked)))

    agents = []
    for a in mains:
        lst = [m for m in ranked if m["agentId"] == a]
        if lst:
            agents.append({
                "agentId": a, "matches": len(lst),
                "winRate": _r1(sum(1 for m in lst if m["won"]) / len(lst) * 100),
                "kd": _r1(agg(lst, "kills") / (agg(lst, "deaths") or 1), 2),
                "acs": round(agg(lst, "acs") / len(lst)), "adr": round(agg(lst, "adr") / len(lst)),
                "headshot": _r1(agg(lst, "headshot") / len(lst)),
            })
    agents.sort(key=lambda x: -x["matches"])

    maps = []
    for mp in pool:
        lst = [m for m in ranked if m["mapId"] == mp]
        if lst:
            w = sum(1 for m in lst if m["won"])
            wr = w / len(lst) * 100
            maps.append({
                "mapId": mp, "matches": len(lst), "wins": w, "losses": len(lst) - w, "winRate": _r1(wr),
                "avgScore": round(agg(lst, "acs") / len(lst)), "avgDamage": round(agg(lst, "adr") / len(lst)),
                "kd": _r1(agg(lst, "kills") / (agg(lst, "deaths") or 1), 2),
                "attackWin": _r1(min(80, max(20, wr + r.uniform(-9, 7)))),
                "defenseWin": _r1(min(80, max(20, wr + r.uniform(-6, 9)))),
            })
    maps.sort(key=lambda x: -x["matches"])

    all_kills = agg(matches, "kills")
    weapons = []
    for wid, cls in WEAPONS.items():
        k = round(all_kills * _WEAPON_SHARE.get(wid, 0) * r.uniform(0.8, 1.2))
        base = 0.08 if cls == "Sniper" else 0.55 if wid == "sheriff" else 0.12 if cls == "Shotgun" else 0.3
        hs_rate = 0.0 if wid == "melee" else _r1(min(78, base * 100 * (0.75 + skill * 0.5) * r.uniform(0.85, 1.15)))
        dmg = {"Sniper": 135, "Rifle": 128, "Shotgun": 112}.get(cls, 96)
        if k > 0:
            weapons.append({
                "weaponId": wid, "kills": k, "headshots": round(k * hs_rate / 100), "headshotRate": hs_rate,
                "avgDamage": round(dmg * r.uniform(0.9, 1.08)), "killsPerRound": _r1(k / rounds_played, 2),
            })
    weapons.sort(key=lambda x: -x["kills"])

    tier_idx = min(8, max(1, round(1 + skill * 7.2)))
    tier = RANK_TIERS[tier_idx]
    division = None if tier == "Radiant" else r.randint(1, 3)
    rr_now = r.randint(450, 900) if tier == "Radiant" else r.randint(4, 96)
    peak_idx = min(8, tier_idx + (1 if r.random() < 0.6 else 0))
    comp = [m for m in matches if m["mode"] == "competitive"][:20][::-1]
    rating = tier_idx * 300 + (division or 3) * 100 + rr_now - sum(m["rrDelta"] or 0 for m in comp)
    history = []
    for m in comp:
        rating += m["rrDelta"] or 0
        history.append(rating)
    legs = _r1(r.uniform(2.5, 6.5))

    return {
        "gameName": game_name, "tagLine": tag_line, "region": region, "level": r.randint(60, 480),
        "rank": {"tier": tier, "division": division, "rr": rr_now},
        "peak": {"tier": RANK_TIERS[peak_idx], "division": None if peak_idx == 8 else r.randint(1, 3), "act": r.choice(ACTS)},
        "rrHistory": history,
        "overview": {
            "matches": len(ranked), "winRate": _r1(wins / max(1, len(ranked)) * 100),
            "kd": _r1(kills / deaths, 2), "kda": _r1((kills + assists) / deaths, 2),
            "acs": round(agg(ranked, "acs") / max(1, len(ranked))), "adr": round(agg(ranked, "adr") / max(1, len(ranked))),
            "headshot": hs, "clutches": r.randint(4, 22), "firstBloods": r.randint(20, 90), "hours": r.randint(120, 1600),
        },
        "hitDistribution": {"head": hs, "body": _r1(100 - hs - legs), "legs": legs},
        "matches": matches, "agents": agents, "maps": maps, "weapons": weapons, "source": "preview",
    }


# ---------------------------------------------------------------- providers

class ValorantProvider(Protocol):
    source: str

    async def agent_stats(self, rank: str, map_id: str) -> dict[str, Any]: ...
    async def leaderboard(self, region: str, act: str) -> dict[str, Any]: ...
    async def profile(self, game_name: str, tag_line: str, region: str) -> dict[str, Any]: ...


class PreviewProvider:
    source = "preview"

    async def agent_stats(self, rank: str, map_id: str) -> dict[str, Any]:
        return preview_agent_stats(rank, map_id)

    async def leaderboard(self, region: str, act: str) -> dict[str, Any]:
        return preview_leaderboard(region, act)

    async def profile(self, game_name: str, tag_line: str, region: str) -> dict[str, Any]:
        return preview_profile(game_name, tag_line, region)


@dataclass
class _Cached:
    at: float
    value: Any


class RiotProvider(PreviewProvider):
    """VALORANT API with the production key: live leaderboards and sampled agent statistics."""

    source = "riot"
    TTL = 300.0

    def __init__(self, http: httpx.AsyncClient, api_key: str, sessionmaker: Any = None, redis: Any = None,
                 min_matches: int = 200, stats_ttl: int = 600) -> None:
        self._http = http
        self._key = api_key
        self._cache: dict[str, _Cached] = {}
        self._sessionmaker = sessionmaker
        self._redis = redis
        self._min_matches = min_matches
        self._stats_ttl = stats_ttl

    async def agent_stats(self, rank: str, map_id: str) -> dict[str, Any]:
        if self._sessionmaker is None:
            return await super().agent_stats(rank, map_id)
        from app.services.valorant_collector import agent_stats as real_stats  # avoid a circular import

        key = f"val:stats:{rank}:{map_id}"
        try:
            if self._redis is not None and (hit := await self._redis.get(key)):
                return json.loads(hit)
            data = await real_stats(self._sessionmaker, self._redis, rank, map_id, self._min_matches)
        except Exception as e:  # noqa: BLE001  (DB or Redis trouble: keep the screen working)
            log.warning("valorant agent stats fell back to preview: %s", e)
            return await super().agent_stats(rank, map_id)
        if data is None:
            return await super().agent_stats(rank, map_id)
        if self._redis is not None:
            await self._redis.set(key, json.dumps(data), ex=self._stats_ttl)
        return data

    async def _get(self, url: str, params: dict[str, Any] | None = None) -> Any:
        hit = self._cache.get(url + repr(params))
        if hit and time.monotonic() - hit.at < self.TTL:
            return hit.value
        res = await self._http.get(url, params=params, headers={"X-Riot-Token": self._key})
        res.raise_for_status()
        value = res.json()
        self._cache[url + repr(params)] = _Cached(time.monotonic(), value)
        return value

    async def _act_id(self, region: str, act: str) -> str | None:
        content = await self._get(f"https://{SHARD[region]}.api.riotgames.com/val/content/v1/contents")
        acts = [a for a in content.get("acts", []) if a.get("type", "act").lower() == "act"]
        active = next((i for i, a in enumerate(acts) if a.get("isActive")), len(acts) - 1)
        idx = active - (ACTS.index(act) if act in ACTS else 0)
        return acts[idx]["id"] if 0 <= idx < len(acts) else None

    async def leaderboard(self, region: str, act: str) -> dict[str, Any]:
        try:
            act_id = await self._act_id(region, act)
            if not act_id:
                raise LookupError("act not found")
            data = await self._get(
                f"https://{SHARD[region]}.api.riotgames.com/val/ranked/v1/leaderboards/by-act/{act_id}",
                {"size": 200, "startIndex": 0},
            )
        except (httpx.HTTPError, LookupError, KeyError, ValueError) as e:
            log.warning("valorant leaderboard fell back to preview: %s", e)
            return await super().leaderboard(region, act)
        players = []
        fallback = preview_leaderboard(region, act)["players"]
        for i, p in enumerate(data.get("players", [])):
            pos = int(p.get("leaderboardRank") or i + 1)
            wins = int(p.get("numberOfWins") or 0)
            players.append({
                "position": pos,
                "gameName": p.get("gameName") or "Anonymous",
                "tagLine": p.get("tagLine") or "",
                "rating": int(p.get("rankedRating") or 0),
                "wins": wins,
                "tier": "Radiant" if int(p.get("competitiveTier") or 27) >= 27 else "Immortal",
                # Per-player agent / win rate need match data: keep the preview shape until ingestion exists.
                "topAgent": fallback[i % len(fallback)]["topAgent"],
                "winRate": 0.0,
            })
        return {"region": region, "act": act, "source": "riot", "players": players}


# ---------------------------------------------------------------- Tactical Advisor extension point

class TacticalAdvisor(Protocol):
    """Next update: round plans for an agent / map / side. Register one in routers/valorant.py."""

    available: bool

    async def plan(self, agent_id: str, map_id: str, side: str) -> dict[str, Any]: ...


class NullTacticalAdvisor:
    available = False

    async def plan(self, agent_id: str, map_id: str, side: str) -> dict[str, Any]:
        return {"available": False, "agentId": agent_id, "mapId": map_id, "side": side, "rounds": []}


def make_provider(http: httpx.AsyncClient | None, api_key: str | None, sessionmaker: Any = None, redis: Any = None,
                  min_matches: int = 200, stats_ttl: int = 600) -> ValorantProvider:
    if api_key and http is not None:
        return RiotProvider(http, api_key, sessionmaker, redis, min_matches, stats_ttl)
    return PreviewProvider()
