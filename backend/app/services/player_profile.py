"""Player profile for the app's Player page: Riot ID -> account, rank, current-season matches.

Server-side port of src-tauri/src/riot.rs (riot_player_lookup / riot_match_page / riot_match /
riot_match_timeline), so the installed app no longer needs a Riot key of its own. The JSON has the
same camelCase shape the Rust commands return (PlayerProfile / MatchPage / PlayerMatch /
MatchTimeline), so src/pages/PlayerPage.tsx reads either source unchanged.

Match payloads never change once a game is over, so each one is cached in Redis for a day; a whole
profile is cached for a few minutes (Back / Forward, opening the same player twice).
"""

from __future__ import annotations

import asyncio
import json
from typing import Any
from urllib.parse import quote

from redis.asyncio import Redis

from app.cache import keep, peek
from app.riot import REGIONAL, RiotClient, RiotError, RiotNotFound, RiotRateLimited, regional_for

ACCOUNT_REGION = "europe"  # Account-V1 answers for every account on any cluster
MATCH_COUNT = 20
MAX_PAGE = 20
#: Start of the current League season (Season 2026, patch 26.1: 8 January 2026, 00:00 UTC).
#: Keep in sync with SEASON_START_EPOCH in src-tauri/src/riot.rs.
SEASON_START_EPOCH = 1_767_830_400
MATCH_BATCH = 10
RETRIES = 2
MAX_RETRY_WAIT = 10

MATCH_TTL = 24 * 3600
TIMELINE_TTL = 24 * 3600
PROFILE_TTL = 180

PLATFORMS = list(REGIONAL)
LANES = {"TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"}


async def riot_get(riot: RiotClient, host: str, path: str, params: dict | None = None) -> Any:
    """GET with a short wait-and-retry on 429 (Retry-After, capped), like the Rust client."""
    attempt = 0
    while True:
        attempt += 1
        try:
            return await riot._get(host, path, params)  # noqa: SLF001 - shared low-level client
        except RiotRateLimited as exc:
            if attempt > RETRIES:
                raise
            await asyncio.sleep(max(1, min(exc.retry_after or attempt, MAX_RETRY_WAIT)))
        except RiotError as exc:
            if exc.status in (500, 502, 503, 504) and attempt <= RETRIES and not isinstance(exc, RiotNotFound):
                await asyncio.sleep(attempt)
                continue
            raise


def _s(v: dict | None, k: str) -> str:
    x = (v or {}).get(k)
    return x if isinstance(x, str) else ""


def _n(v: dict | None, k: str) -> int:
    x = (v or {}).get(k)
    return int(x) if isinstance(x, (int, float)) and not isinstance(x, bool) else 0


def _lane(p: dict) -> str:
    pos = _s(p, "teamPosition")
    return pos if pos in LANES else ""


def parse_match(m: dict, puuid: str) -> dict | None:
    """One Match-V5 game seen from `puuid`: MatchSummary fields + matchId, gameEnd and the scoreboard."""
    info = m.get("info") or {}
    parts = info.get("participants") or []
    me = next((p for p in parts if p.get("puuid") == puuid), None)
    if me is None:
        return None
    duration = _n(info, "gameDuration")
    if "gameEndTimestamp" not in info:
        duration //= 1000
    game_end = info.get("gameEndTimestamp") or (_n(info, "gameStartTimestamp") + duration * 1000)
    my_pid = _n(me, "participantId")

    def cs(p: dict) -> int:
        return _n(p, "totalMinionsKilled") + _n(p, "neutralMinionsKilled")

    players = []
    for p in parts:
        styles = ((p.get("perks") or {}).get("styles")) or []
        first = styles[0] if styles else {}
        sel = (first.get("selections") or [{}]) if isinstance(first, dict) else [{}]
        players.append({
            "participantId": _n(p, "participantId"),
            "teamId": _n(p, "teamId"),
            "puuid": _s(p, "puuid"),
            "gameName": _s(p, "riotIdGameName") or _s(p, "summonerName"),
            "tagLine": _s(p, "riotIdTagline"),
            "championId": _n(p, "championId"),
            "position": _lane(p),
            "level": _n(p, "champLevel"),
            "kills": _n(p, "kills"),
            "deaths": _n(p, "deaths"),
            "assists": _n(p, "assists"),
            "cs": cs(p),
            "gold": _n(p, "goldEarned"),
            "damage": _n(p, "totalDamageDealtToChampions"),
            "damageTaken": _n(p, "totalDamageTaken"),
            "vision": _n(p, "visionScore"),
            "wardsPlaced": _n(p, "wardsPlaced"),
            "controlWards": _n(p, "visionWardsBoughtInGame"),
            "items": [_n(p, f"item{i}") for i in range(7)],
            "spells": [_n(p, "summoner1Id"), _n(p, "summoner2Id")],
            "keystone": _n(sel[0] if sel else {}, "perk"),
            "subStyle": _n(styles[1], "style") if len(styles) > 1 else 0,
            "placement": _n(p, "placement"),
            "subteam": _n(p, "playerSubteamId"),
            "isMe": _n(p, "participantId") == my_pid,
        })

    roster = [{
        "participantId": r["participantId"],
        "teamId": r["teamId"],
        "championId": r["championId"],
        "name": f"{r['gameName']}#{r['tagLine']}" if r["tagLine"] else r["gameName"],
        "tagLine": r["tagLine"],
        "kills": r["kills"],
        "deaths": r["deaths"],
        "assists": r["assists"],
        "gold": r["gold"],
        "damage": r["damage"],
        "cs": r["cs"],
        "isMe": r["isMe"],
    } for r in players]

    def obj(t: dict, k: str) -> int:
        return _n(((t.get("objectives") or {}).get(k)) or {}, "kills")

    teams = [{
        "teamId": _n(t, "teamId"),
        "win": bool(t.get("win")),
        "towers": obj(t, "tower"),
        "inhibitors": obj(t, "inhibitor"),
        "barons": obj(t, "baron"),
        "dragons": obj(t, "dragon"),
        "heralds": obj(t, "riftHerald"),
    } for t in info.get("teams") or []]

    return {
        "gameId": _n(info, "gameId"),
        "createdAt": _n(info, "gameCreation"),
        "durationSec": max(duration, 0),
        "queueId": _n(info, "queueId"),
        "gameMode": _s(info, "gameMode"),
        "gameVersion": _s(info, "gameVersion"),
        "win": bool(me.get("win")),
        "remake": bool(me.get("gameEndedInEarlySurrender")),
        "participantId": my_pid,
        "teamId": _n(me, "teamId"),
        "championId": _n(me, "championId"),
        "spell1Id": _n(me, "summoner1Id"),
        "spell2Id": _n(me, "summoner2Id"),
        "lane": _lane(me),
        "level": _n(me, "champLevel"),
        "kills": _n(me, "kills"),
        "deaths": _n(me, "deaths"),
        "assists": _n(me, "assists"),
        "cs": cs(me),
        "gold": _n(me, "goldEarned"),
        "damage": _n(me, "totalDamageDealtToChampions"),
        "visionScore": _n(me, "visionScore"),
        "items": [_n(me, f"item{i}") for i in range(7)],
        "roster": roster,
        "teams": teams,
        # Match-V5 has no per-10-minute deltas; the analyzer uses the timeline instead.
        "deltas": {"goldPerMin": [], "csPerMin": [], "csDiffPerMin": [], "xpDiffPerMin": []},
        "matchId": _s(m.get("metadata"), "matchId"),
        "gameEnd": int(game_end),
        "players": players,
    }


def _team_of(pid: int) -> int:
    return 100 if 1 <= pid <= 5 else 200


def parse_timeline(v: dict, my_participant: int) -> dict:
    """Frames + events in the shape of lcu::history::parse_timeline (what the post-match engine reads)."""
    root = v.get("info") or v
    frames, events = [], []
    for frame in root.get("frames") or []:
        t = _n(frame, "timestamp")
        pf = frame.get("participantFrames")
        if isinstance(pf, dict):
            blue = red = mine = cs = 0
            for k, p in pf.items():
                try:
                    pid = int(k)
                except ValueError:
                    pid = _n(p, "participantId")
                gold = _n(p, "totalGold")
                if _team_of(pid) == 100:
                    blue += gold
                else:
                    red += gold
                if pid == my_participant:
                    mine = gold
                    cs = _n(p, "minionsKilled") + _n(p, "jungleMinionsKilled")
            frames.append({"tMs": t, "goldBlue": blue, "goldRed": red, "myGold": mine, "myCs": cs})
        for e in frame.get("events") or []:
            kind = _s(e, "type")
            ts = e.get("timestamp") if isinstance(e.get("timestamp"), int) else t
            base = {"tMs": ts, "kind": "", "actor": 0, "victim": 0, "assists": [], "teamId": 0, "detail": ""}
            if kind == "CHAMPION_KILL":
                killer = _n(e, "killerId")
                base.update(kind="kill", actor=killer, victim=_n(e, "victimId"),
                            assists=[x for x in e.get("assistingParticipantIds") or [] if isinstance(x, int)],
                            teamId=0 if killer == 0 else _team_of(killer))
            elif kind == "ELITE_MONSTER_KILL":
                killer = _n(e, "killerId")
                base.update(kind="monster", actor=killer, teamId=_n(e, "killerTeamId") or _team_of(killer),
                            detail=_s(e, "monsterType"))
            elif kind == "BUILDING_KILL":
                lost = _n(e, "teamId")
                base.update(kind="building", actor=_n(e, "killerId"), teamId=200 if lost == 100 else 100,
                            detail=_s(e, "buildingType"))
            elif kind == "WARD_PLACED":
                base.update(kind="ward", actor=_n(e, "creatorId"))
            elif kind == "WARD_KILL":
                base.update(kind="wardKill", actor=_n(e, "killerId"))
            else:
                continue
            events.append(base)
    return {"frames": frames, "events": events}


def platform_of_match(match_id: str) -> str:
    platform = match_id.split("_", 1)[0].lower()
    if platform not in REGIONAL:
        raise RiotNotFound(404)
    return platform


async def _match_json(riot: RiotClient, redis: Redis, match_id: str) -> dict:
    key = f"player:match:{match_id}"
    cached = await peek(redis, key)
    if cached:
        return json.loads(cached)
    data = await riot_get(riot, regional_for(platform_of_match(match_id)), f"/lol/match/v5/matches/{quote(match_id)}")
    await keep(redis, key, json.dumps(data), MATCH_TTL)
    return data


async def fetch_matches(riot: RiotClient, redis: Redis, ids: list[str], puuid: str) -> tuple[list[dict], bool]:
    """Every match of `ids`, 10 at a time then a short pause (inside a dev key's 20 / s), newest first."""
    out: list[dict] = []
    all_ok = True
    for i in range(0, len(ids), MATCH_BATCH):
        if i:
            await asyncio.sleep(1.1)
        results = await asyncio.gather(*(_match_json(riot, redis, mid) for mid in ids[i:i + MATCH_BATCH]),
                                       return_exceptions=True)
        for r in results:
            if isinstance(r, BaseException):
                all_ok = False
                continue
            parsed = parse_match(r, puuid)
            if parsed:
                out.append(parsed)
    out.sort(key=lambda m: m["gameEnd"], reverse=True)
    return out, all_ok


def _ids_path(puuid: str) -> str:
    return f"/lol/match/v5/matches/by-puuid/{quote(puuid)}/ids"


def _season_params(start: int, count: int, queue: int | None = None) -> dict:
    params: dict = {"start": start, "count": count, "startTime": SEASON_START_EPOCH}
    if queue is not None:
        params["queue"] = queue
    return params


async def match_page(riot: RiotClient, redis: Redis, puuid: str, platform: str, start: int,
                     count: int | None, queues: list[int]) -> dict:
    platform = platform.lower()
    if platform not in REGIONAL:
        raise RiotNotFound(404)
    region = regional_for(platform)
    count = max(1, min(count or MATCH_COUNT, MAX_PAGE))
    ids: list[str] = []
    for q in queues or [None]:
        for mid in await riot_get(riot, region, _ids_path(puuid), _season_params(start, count, q)) or []:
            if isinstance(mid, str) and mid not in ids:
                ids.append(mid)
    matches, all_ok = await fetch_matches(riot, redis, ids, puuid)
    return {"matches": matches, "fetched": len(ids), "allOk": all_ok}


async def single_match(riot: RiotClient, redis: Redis, match_id: str, puuid: str) -> dict:
    parsed = parse_match(await _match_json(riot, redis, match_id), puuid)
    if parsed is None:
        raise RiotNotFound(404)
    return parsed


async def _timeline_json(riot: RiotClient, redis: Redis, match_id: str) -> dict:
    key = f"player:timeline:{match_id}"
    cached = await peek(redis, key)
    if cached:
        return json.loads(cached)
    region = regional_for(platform_of_match(match_id))
    raw = await riot_get(riot, region, f"/lol/match/v5/matches/{quote(match_id)}/timeline")
    # Keep only what parse_timeline and the LoL analysis read: the raw payload is several MB.
    raw = {"frames": [{"timestamp": f.get("timestamp"), "participantFrames": f.get("participantFrames"),
                       "events": f.get("events")} for f in ((raw.get("info") or raw).get("frames") or [])]}
    await keep(redis, key, json.dumps(raw), TIMELINE_TTL)
    return raw


async def match_timeline(riot: RiotClient, redis: Redis, match_id: str, participant_id: int) -> dict:
    return parse_timeline(await _timeline_json(riot, redis, match_id), participant_id)


# What src/intelligence/lol/normalize.ts reads of a Match-V5 participant. Names, Riot IDs and PUUIDs
# are left out: the analysis works with participant numbers only.
FULL_PARTICIPANT = (
    "participantId", "teamId", "teamPosition", "championId", "summoner1Id", "summoner2Id", "summoner1Casts",
    "summoner2Casts", "perks", *(f"item{i}" for i in range(7)), "champLevel", "goldEarned", "champExperience",
    "kills", "deaths", "assists", "totalMinionsKilled", "neutralMinionsKilled", "totalEnemyJungleMinionsKilled",
    "totalDamageDealtToChampions", "totalDamageTaken", "damageDealtToObjectives", "visionScore", "wardsPlaced",
    "wardsKilled", "visionWardsBoughtInGame", "objectivesStolen", "totalTimeSpentDead", "gameEndedInEarlySurrender",
)
FULL_INFO = ("gameId", "platformId", "gameVersion", "queueId", "gameCreation", "gameStartTimestamp",
             "gameEndTimestamp", "gameDuration", "teams")


async def full_match(riot: RiotClient, redis: Redis, match_id: str) -> dict:
    """One finished match with its raw timeline for the LoL analysis. ``timeline`` is null when Riot has none."""
    info = (await _match_json(riot, redis, match_id)).get("info") or {}
    out = {k: info[k] for k in FULL_INFO if k in info}
    out["participants"] = [{k: p[k] for k in FULL_PARTICIPANT if k in p} for p in info.get("participants") or []]
    try:
        timeline = await _timeline_json(riot, redis, match_id)
    except RiotNotFound:
        timeline = None
    return {"match": {"info": out}, "timeline": timeline}


# What src/intelligence/data/adapters.ts (fromTftMatchV1) reads. The other seven players are dropped on
# the server: Riot's TFT policy leaves no room for collecting what opponents play.
TFT_INFO = ("game_datetime", "game_length", "game_version", "queue_id", "queueId", "tft_game_type", "tft_set_number")
TFT_PLAYER = ("puuid", "placement", "level", "gold_left", "last_round", "players_eliminated", "total_damage_to_players",
              "time_eliminated", "augments")
TFT_TRAIT = ("name", "num_units", "tier_current")
TFT_UNIT = ("character_id", "tier", "itemNames")


def _pick(v: dict, keys: tuple[str, ...]) -> dict:
    return {k: v[k] for k in keys if k in v}


def own_tft_match(raw: dict, puuid: str) -> dict | None:
    """A TFT Match-V1 document with only this player's own row. None when the player is not in it."""
    info = raw.get("info") or {}
    me = next((p for p in info.get("participants") or [] if isinstance(p, dict) and p.get("puuid") == puuid), None)
    match_id = _s(raw.get("metadata"), "match_id")
    if me is None or not match_id:
        return None
    own = _pick(me, TFT_PLAYER)
    own["traits"] = [_pick(t, TFT_TRAIT) for t in me.get("traits") or [] if isinstance(t, dict)]
    own["units"] = [_pick(u, TFT_UNIT) for u in me.get("units") or [] if isinstance(u, dict)]
    return {"metadata": {"match_id": match_id}, "info": {**_pick(info, TFT_INFO), "participants": [own]}}


async def tft_matches(riot: RiotClient, redis: Redis, game_name: str, tag_line: str, platform: str | None,
                      start: int, count: int) -> dict:
    """One page of a player's finished TFT matches, each reduced to that player.

    The account is looked up here because a PUUID only works with the key that produced it.
    """
    account = await riot_get(riot, ACCOUNT_REGION, "/riot/account/v1/accounts/by-riot-id/"
                             f"{quote(game_name.strip(), safe='')}/{quote(tag_line.strip(), safe='')}")
    puuid = _s(account, "puuid")
    if not puuid:
        raise RiotNotFound(404)
    try:
        detected = _s(await riot_get(riot, ACCOUNT_REGION, f"/riot/account/v1/region/by-game/tft/by-puuid/{quote(puuid)}"),
                      "region").lower()
    except RiotRateLimited:
        raise
    except RiotError as exc:
        if exc.status in (401, 403):
            raise
        detected = ""
    plat = next((p for p in (detected, (platform or "").lower()) if p in REGIONAL), None)
    if plat is None:
        raise RiotNotFound(404)
    region = regional_for(plat)
    ids = [x for x in await riot_get(riot, region, f"/tft/match/v1/matches/by-puuid/{quote(puuid)}/ids",
                                     {"start": start, "count": count}) or [] if isinstance(x, str)]

    async def one(match_id: str) -> dict | None:
        key = f"player:tft:{puuid}:{match_id}"
        cached = await peek(redis, key)
        if cached:
            return json.loads(cached)
        own = own_tft_match(await riot_get(riot, region, f"/tft/match/v1/matches/{quote(match_id)}"), puuid)
        if own:
            await keep(redis, key, json.dumps(own), MATCH_TTL)
        return own

    matches: list[dict] = []
    all_ok = True
    for i in range(0, len(ids), MATCH_BATCH):
        if i:
            await asyncio.sleep(1.1)
        for r in await asyncio.gather(*(one(m) for m in ids[i:i + MATCH_BATCH]), return_exceptions=True):
            if isinstance(r, BaseException):
                all_ok = False
            elif r:
                matches.append(r)
    return {"puuid": puuid, "platform": plat, "matches": matches, "fetched": len(ids), "allOk": all_ok}


async def lookup(riot: RiotClient, redis: Redis, game_name: str, tag_line: str, platform: str | None) -> dict:
    """Riot ID -> account, level, ranked entries and the first page of current-season matches."""
    game_name, tag_line = game_name.strip(), tag_line.strip()
    cache_key = f"player:profile:{game_name.lower()}#{tag_line.lower()}"
    cached = await peek(redis, cache_key)
    if cached:
        return json.loads(cached)

    account = await riot_get(riot, ACCOUNT_REGION,
                             f"/riot/account/v1/accounts/by-riot-id/{quote(game_name, safe='')}/{quote(tag_line, safe='')}")
    puuid = _s(account, "puuid")
    if not puuid:
        raise RiotNotFound(404)

    detected = ""
    try:
        detected = _s(await riot_get(riot, ACCOUNT_REGION, f"/riot/account/v1/region/by-game/lol/by-puuid/{quote(puuid)}"),
                      "region").lower()
    except RiotRateLimited:
        raise
    except RiotError as exc:
        if exc.status in (401, 403):
            raise
    hint = (platform or "").lower()
    known = next((p for p in (detected, hint) if p in REGIONAL), None)

    summoner: dict | None = None
    if known:
        plat = known
        try:
            summoner = await riot_get(riot, plat, f"/lol/summoner/v4/summoners/by-puuid/{quote(puuid)}")
        except RiotNotFound:
            summoner = None  # Riot ID exists but never played LoL on that server
    else:
        plat = "euw1"
        for p in PLATFORMS:
            try:
                summoner = await riot_get(riot, p, f"/lol/summoner/v4/summoners/by-puuid/{quote(puuid)}")
                plat = p
                break
            except RiotRateLimited:
                raise
            except RiotError as exc:
                if exc.status in (401, 403):
                    raise

    try:
        entries = await riot_get(riot, plat, f"/lol/league/v4/entries/by-puuid/{quote(puuid)}") or []
    except RiotRateLimited:
        raise
    except RiotError:
        entries = []
    ranked = [{
        "queue": _s(e, "queueType"),
        "tier": _s(e, "tier"),
        "division": _s(e, "rank"),
        "leaguePoints": _n(e, "leaguePoints"),
        "wins": _n(e, "wins"),
        "losses": _n(e, "losses"),
    } for e in entries if isinstance(e, dict)]

    try:
        ids = [x for x in await riot_get(riot, regional_for(plat), _ids_path(puuid), _season_params(0, MATCH_COUNT)) or []
               if isinstance(x, str)]
        matches, matches_ok = await fetch_matches(riot, redis, ids, puuid)
    except RiotError as exc:
        if exc.status in (401, 403):
            raise
        matches, matches_ok = [], False

    profile = {
        "puuid": puuid,
        "gameName": _s(account, "gameName") or game_name,
        "tagLine": _s(account, "tagLine") or tag_line,
        "platform": plat,
        "summonerLevel": _n(summoner, "summonerLevel"),
        "profileIconId": _n(summoner, "profileIconId"),
        "ranked": ranked,
        "matches": matches,
        "matchesOk": matches_ok,
    }
    if matches_ok:
        await keep(redis, cache_key, json.dumps(profile), PROFILE_TTL)
    return profile
