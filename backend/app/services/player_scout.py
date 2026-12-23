"""Pre-game scouting for all 10 players (champion select and loading screen).

For every player we collect, through the server-side Riot key:
  * ranked record (league-v4): tier, division, LP, season winrate, hot streak
  * mastery on the champion they play (champion-mastery-v4)
  * their last ranked games (match-v5): champion winrate + KDA, recent form, streaks, main role
and turn it into badges (OTP, win streak, tilt, autofill, carry, first time) and a threat score.
For the enemy jungler we also read a few timelines and count where their early takedowns happen
(top / mid / bot), which is where they usually gank.

Riot data is cached in Redis (matches and timelines never change, so they are kept for days), so
champion select -> loading screen -> a re-open of the panel costs almost no extra requests. When
Riot rate-limits us mid-scout we stop asking, return what we have and set `partial`.
"""

from __future__ import annotations

import asyncio
import itertools
import json
from dataclasses import dataclass
from typing import Literal

from pydantic import BaseModel, Field
from redis.asyncio import Redis

from app.cache import keep, peek
from app.riot import RiotClient, RiotError, RiotNotFound, RiotRateLimited, StaticData
from app.services.llm import LLM, clean, short

ROLES = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY"]
ROLE_LABEL = {"TOP": "top", "JUNGLE": "jungle", "MIDDLE": "mid", "BOTTOM": "bot", "UTILITY": "support"}
SMITE = 11
TIERS = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"]
EARLY_MS = 14 * 60 * 1000  # laning phase: takedowns before 14:00 count as ganks / lane kills

MATCH_TTL = 7 * 24 * 3600
LEAGUE_TTL = 10 * 60
IDS_TTL = 10 * 60
MASTERY_TTL = 60 * 60


# ---- output models ---------------------------------------------------------

class Badge(BaseModel):
    id: Literal["otp", "win_streak", "tilt", "autofill", "carry", "first_time"]
    label: str
    tone: Literal["threat", "weak", "info"]


class GankProfile(BaseModel):
    games: int  # jungle games we looked at
    top: int = 0
    mid: int = 0
    bot: int = 0
    favorite: Literal["top", "mid", "bot"] | None = None
    favorite_pct: int | None = None
    first_gank_seconds: int | None = None  # average time of the first lane takedown
    early_per_game: float = 0.0


class PlayerScout(BaseModel):
    riot_id: str | None = None
    team: Literal["ally", "enemy"]
    is_me: bool = False
    champion: str | None = None
    champion_id: int | None = None
    position: str | None = None  # TOP | JUNGLE | MIDDLE | BOTTOM | UTILITY
    position_source: Literal["assigned", "smite", "history"] | None = None

    tier: str | None = None
    division: str | None = None
    lp: int | None = None
    rank: str | None = None  # "EMERALD II"
    wins: int | None = None
    losses: int | None = None
    winrate: float | None = None
    hot_streak: bool = False

    mastery_points: int | None = None
    mastery_level: int | None = None

    champion_games: int = 0  # among the recent ranked games we read
    champion_wins: int = 0
    champion_winrate: float | None = None
    champion_kda: float | None = None

    recent_games: int = 0
    recent_wins: int = 0
    recent_kda: float | None = None
    streak: int = 0  # +3 = three wins in a row, -4 = four losses in a row
    main_role: str | None = None
    role_share: float | None = None  # share of recent games played on `position`

    badges: list[Badge] = Field(default_factory=list)
    threat: int = 50  # 0..100, how dangerous (enemy) / how reliable (ally)
    gank_profile: GankProfile | None = None


class AdviceLine(BaseModel):
    kind: Literal["lane", "jungle", "watch", "weak_link", "ally"]
    title: str
    text: str
    target: str | None = None  # player name (before '#') or champion


@dataclass
class Seat:
    team: Literal["ally", "enemy"]
    puuid: str | None = None
    riot_id: str | None = None
    champion_id: int | None = None
    position: str | None = None  # assigned position from champion select, if known
    spells: tuple[int, ...] = ()
    is_me: bool = False


# ---- Riot access with Redis cache and a request budget ----------------------

class _Stop(Exception):
    """Riot rate-limited us earlier in this scout: don't ask again, use what we have."""


class ScoutFetcher:
    def __init__(self, riot: RiotClient, redis: Redis, platform: str, *, concurrency: int = 10) -> None:
        self.riot, self.redis, self.platform = riot, redis, platform
        self.sem = asyncio.Semaphore(max(1, concurrency))
        self.partial = False

    async def _cached(self, key: str, ttl: int, call):
        raw = await peek(self.redis, key)
        if raw is not None:
            return json.loads(raw)
        if self.partial:
            raise _Stop()
        async with self.sem:
            try:
                value = await call()
            except RiotNotFound:
                value = None
            except RiotRateLimited:
                self.partial = True
                raise _Stop() from None
        await keep(self.redis, key, json.dumps(value), ttl)
        return value

    async def safe(self, coro, default=None):
        """Any Riot problem for one piece of data only marks the report partial."""
        try:
            return await coro
        except _Stop:
            return default
        except RiotError:
            self.partial = True
            return default

    def league(self, puuid: str):
        return self._cached(f"scout:league:{self.platform}:{puuid}", LEAGUE_TTL,
                            lambda: self.riot.league_entries(self.platform, puuid))

    def mastery(self, puuid: str, champion_id: int):
        return self._cached(f"scout:mastery:{self.platform}:{puuid}:{champion_id}", MASTERY_TTL,
                            lambda: self.riot.mastery(self.platform, puuid, champion_id))

    def match_ids(self, puuid: str, count: int):
        return self._cached(f"scout:ids:{self.platform}:{puuid}:{count}", IDS_TTL,
                            lambda: self.riot.match_ids(self.platform, puuid, count=count))

    async def match(self, match_id: str):
        async def call():
            return slim_match(await self.riot.match(self.platform, match_id))
        return await self._cached(f"scout:match:{match_id}", MATCH_TTL, call)

    async def timeline(self, match_id: str):
        async def call():
            return slim_timeline(await self.riot.timeline(self.platform, match_id))
        return await self._cached(f"scout:timeline:{match_id}", MATCH_TTL, call)


def slim_match(m: dict) -> dict:
    info = m.get("info") or {}
    return {
        "id": (m.get("metadata") or {}).get("matchId"),
        "duration": info.get("gameDuration"),
        "players": [
            {
                "puuid": p.get("puuid"), "pid": p.get("participantId"), "champ": p.get("championName"),
                "team": p.get("teamId"), "pos": p.get("teamPosition") or p.get("individualPosition") or "",
                "win": bool(p.get("win")), "k": p.get("kills", 0), "d": p.get("deaths", 0), "a": p.get("assists", 0),
                "remake": bool(p.get("gameEndedInEarlySurrender")),
            }
            for p in info.get("participants", [])
        ],
    }


def slim_timeline(t: dict) -> list[dict]:
    out = []
    for frame in (t.get("info") or {}).get("frames", []):
        for e in frame.get("events", []):
            if e.get("type") != "CHAMPION_KILL" or e.get("timestamp", EARLY_MS) >= EARLY_MS:
                continue
            pos = e.get("position") or {}
            out.append({"t": e["timestamp"], "x": pos.get("x", 0), "y": pos.get("y", 0),
                        "killer": e.get("killerId"), "victim": e.get("victimId"),
                        "assists": e.get("assistingParticipantIds") or []})
    return out


def lane_zone(x: float, y: float) -> str | None:
    """Summoner's Rift is about 14800 x 14800, blue base bottom-left. None = jungle / river."""
    if (x < 4000 and y > 8000) or (y > 11000 and x < 7000):
        return "top"
    if (y < 4000 and x > 8000) or (x > 11000 and y < 7000):
        return "bot"
    if abs(x - y) < 2200 and 3500 < x < 11500:
        return "mid"
    return None


# ---- per-player stats ------------------------------------------------------

def _kda(k: int, d: int, a: int) -> float:
    return round((k + a) / max(1, d), 2)


def _solo(entries) -> dict | None:
    if not isinstance(entries, list):
        return None
    by_q = {e.get("queueType"): e for e in entries if isinstance(e, dict)}
    return by_q.get("RANKED_SOLO_5x5") or by_q.get("RANKED_FLEX_SR")


def apply_rank(p: PlayerScout, entries) -> None:
    solo = _solo(entries)
    if not solo:
        return
    p.tier = solo.get("tier") or None
    p.division = solo.get("rank") or None
    p.lp = solo.get("leaguePoints")
    p.rank = f"{solo.get('tier', '')} {solo.get('rank', '')}".strip() or None
    p.wins, p.losses = solo.get("wins", 0), solo.get("losses", 0)
    games = p.wins + p.losses
    p.winrate = round(p.wins / games, 4) if games else None
    p.hot_streak = bool(solo.get("hotStreak"))


def apply_history(p: PlayerScout, puuid: str, matches: list[dict], champion: str | None) -> None:
    """`matches` are slim matches, newest first."""
    rows = []
    for m in matches:
        me = next((x for x in m.get("players", []) if x.get("puuid") == puuid), None)
        if me and not me.get("remake"):
            rows.append(me)
    p.recent_games = len(rows)
    if not rows:
        return
    p.recent_wins = sum(r["win"] for r in rows)
    p.recent_kda = _kda(sum(r["k"] for r in rows), sum(r["d"] for r in rows), sum(r["a"] for r in rows))
    first = rows[0]["win"]
    n = next((i for i, r in enumerate(rows) if r["win"] != first), len(rows))
    p.streak = n if first else -n
    roles: dict[str, int] = {}
    for r in rows:
        if r["pos"] in ROLES:
            roles[r["pos"]] = roles.get(r["pos"], 0) + 1
    if roles:
        p.main_role = max(roles, key=roles.get)
    if champion:
        on = [r for r in rows if r["champ"] == champion]
        p.champion_games = len(on)
        p.champion_wins = sum(r["win"] for r in on)
        if on:
            p.champion_winrate = round(p.champion_wins / len(on), 4)
            p.champion_kda = _kda(sum(r["k"] for r in on), sum(r["d"] for r in on), sum(r["a"] for r in on))


def role_counts(puuid: str | None, matches: list[dict], champion: str | None = None) -> dict[str, int]:
    """Games per role; "@ROLE" keys count the games on `champion` in that role (a stronger hint)."""
    out: dict[str, int] = {}
    for m in matches:
        me = next((x for x in m.get("players", []) if x.get("puuid") == puuid), None)
        if me and me.get("pos") in ROLES:
            out[me["pos"]] = out.get(me["pos"], 0) + 1
            if champion and me.get("champ") == champion:
                out["@" + me["pos"]] = out.get("@" + me["pos"], 0) + 1
    return out


def _games(counts: dict[str, int]) -> int:
    return sum(v for k, v in counts.items() if not k.startswith("@"))


def assign_positions(team: list[tuple[Seat, PlayerScout, dict[str, int]]]) -> None:
    """Known positions (champion select) stay; Smite means jungle; the rest is the most likely
    assignment from each player's recent roles (spectator data has no positions)."""
    taken: set[str] = set()
    for seat, p, _ in team:
        if seat.position in ROLES and seat.position not in taken:
            p.position, p.position_source = seat.position, "assigned"
            taken.add(seat.position)
    for seat, p, _ in team:
        if p.position is None and SMITE in seat.spells and "JUNGLE" not in taken:
            p.position, p.position_source = "JUNGLE", "smite"
            taken.add("JUNGLE")
    free = [i for i, (_, p, _) in enumerate(team) if p.position is None]
    roles = [r for r in ROLES if r not in taken]
    if not free or not roles:
        return
    best, best_score = None, -1.0
    for perm in itertools.permutations(roles, min(len(free), len(roles))):
        score = 0.0
        for idx, role in zip(free, perm):
            counts = team[idx][2]
            total = _games(counts)
            if total:
                score += counts.get(role, 0) / total + 0.5 * counts.get("@" + role, 0) / total
            score += 0.01 if ROLES.index(role) == idx else 0.0  # tie-break: client order
        if score > best_score:
            best, best_score = perm, score
    for idx, role in zip(free, best or ()):
        p = team[idx][1]
        p.position = role
        p.position_source = "history" if _games(team[idx][2]) else None  # None = guessed from client order


def finish_role_share(p: PlayerScout, counts: dict[str, int]) -> None:
    total = _games(counts)
    if p.position and total:
        p.role_share = round(counts.get(p.position, 0) / total, 2)


def gank_profile(pid_by_match: dict[str, int], timelines: dict[str, list[dict]]) -> GankProfile | None:
    if not timelines:
        return None
    lanes = {"top": 0, "mid": 0, "bot": 0}
    firsts: list[int] = []
    for mid, events in timelines.items():
        pid = pid_by_match.get(mid)
        if pid is None or events is None:
            continue
        first = None
        for e in sorted(events, key=lambda e: e["t"]):
            if e.get("killer") != pid and pid not in e.get("assists", []):
                continue
            zone = lane_zone(e.get("x", 0), e.get("y", 0))
            if zone:
                lanes[zone] += 1
                first = first if first is not None else e["t"]
        if first is not None:
            firsts.append(first // 1000)
    games = len([m for m in timelines if timelines[m] is not None and m in pid_by_match])
    if not games:
        return None
    total = sum(lanes.values())
    gp = GankProfile(games=games, **lanes, early_per_game=round(total / games, 1))
    if total >= 2:
        fav = max(lanes, key=lanes.get)
        gp.favorite, gp.favorite_pct = fav, round(lanes[fav] * 100 / total)
    if firsts:
        gp.first_gank_seconds = round(sum(firsts) / len(firsts))
    return gp


def make_badges(p: PlayerScout) -> list[Badge]:
    b: list[Badge] = []
    champ = p.champion or "šampionu"
    rg, cg = p.recent_games, p.champion_games
    if p.champion and (
        (rg >= 5 and cg / rg >= 0.6)
        or ((p.mastery_points or 0) >= 300_000 and rg and cg / rg >= 0.3)
        or (rg < 5 and (p.mastery_points or 0) >= 500_000)
    ):
        b.append(Badge(id="otp", label=f"OTP {p.champion}", tone="threat"))
    if p.streak >= 3:
        b.append(Badge(id="win_streak", label=f"{p.streak} pobjede zaredom" if p.streak < 5 else f"{p.streak} pobjeda zaredom",
                       tone="threat"))
    elif p.hot_streak:
        b.append(Badge(id="win_streak", label="Win streak", tone="threat"))
    if p.streak <= -3:
        n = -p.streak
        b.append(Badge(id="tilt", label=f"Tilt · {n} poraza zaredom", tone="weak"))
    if p.position and rg >= 5 and p.role_share is not None:
        if (p.position_source in ("assigned", "smite") and p.role_share < 0.2) or (rg >= 8 and p.role_share < 0.1):
            b.append(Badge(id="autofill", label=f"Autofill {ROLE_LABEL.get(p.position, '')}".strip(), tone="weak"))
    kda = p.champion_kda if cg >= 3 else p.recent_kda if rg >= 5 else None
    if kda is not None and kda >= 4.0:
        b.append(Badge(id="carry", label=f"Carry · KDA {kda:.1f}", tone="threat"))
    if p.champion and rg >= 5 and cg == 0 and (p.mastery_points or 0) < 10_000:
        b.append(Badge(id="first_time", label=f"Prvi put na {champ}", tone="weak"))
    return b


def threat_score(p: PlayerScout, avg_tier: float | None) -> int:
    s = 50.0
    if p.winrate is not None and (p.wins or 0) + (p.losses or 0) >= 20:
        s += (p.winrate - 0.5) * 60
    if p.champion_winrate is not None and p.champion_games >= 3:
        s += (p.champion_winrate - 0.5) * 40
    if p.tier in TIERS and avg_tier is not None:
        s += (TIERS.index(p.tier) - avg_tier) * 5
    weights = {"otp": 10, "carry": 8, "win_streak": 6, "tilt": -10, "autofill": -12, "first_time": -12}
    s += sum(weights[b.id] for b in p.badges)
    return int(max(0, min(100, round(s))))


# ---- advice ----------------------------------------------------------------

def _n(p: PlayerScout) -> str:
    return (p.riot_id or p.champion or "?").split("#")[0]


def _who(p: PlayerScout) -> str:
    return f"{_n(p)} ({p.champion})" if p.champion else _n(p)


def _mmss(sec: int) -> str:
    return f"{sec // 60}:{sec % 60:02d}"


def reasons(p: PlayerScout) -> str:
    parts = [b.label for b in p.badges]
    if p.champion_winrate is not None and p.champion_games >= 3:
        parts.append(f"{round(p.champion_winrate * 100)}% na {p.champion} ({p.champion_games} partija)")
    elif p.winrate is not None and (p.wins or 0) + (p.losses or 0) >= 20:
        parts.append(f"{round(p.winrate * 100)}% winrate")
    if p.rank:
        parts.append(p.rank.title())
    return ", ".join(parts[:3]) or "bez posebnih podataka"


def _cut(text: str, limit: int = 170) -> str:
    return short(text, limit)


def rules_advice(me: PlayerScout | None, allies: list[PlayerScout], enemies: list[PlayerScout]) -> list[AdviceLine]:
    out: list[AdviceLine] = []
    known = [e for e in enemies if e.champion or e.riot_id]
    ids = lambda p, *xs: any(b.id in xs for b in p.badges)  # noqa: E731

    lane_opp = next((e for e in known if me and me.position and e.position == me.position), None)
    if lane_opp:
        if ids(lane_opp, "otp"):
            t = (f"{_who(lane_opp)} je OTP ({lane_opp.champion_games}/{lane_opp.recent_games} zadnjih partija). "
                 "Ne forsiraj rane trejdove, igraj na farmu i čekaj pomoć junglera.")
        elif ids(lane_opp, "tilt", "autofill", "first_time"):
            t = f"{_who(lane_opp)}: {reasons(lane_opp)}. Kazni ga rano i traži prvi kill do 6. nivoa."
        elif lane_opp.champion_winrate is not None and lane_opp.champion_games >= 3:
            wr = round(lane_opp.champion_winrate * 100)
            t = (f"{_who(lane_opp)} ima {wr}% u zadnjih {lane_opp.champion_games} partija na njemu. "
                 + ("Igraj sigurno do prvog itema." if wr >= 55 else "Možeš igrati agresivno u ranim trejdovima."))
        else:
            t = f"{_who(lane_opp)}: {reasons(lane_opp)}. Prati njegove cooldown-e i trejduj kad potroši glavni spell."
        out.append(AdviceLine(kind="lane", title=f"Tvoj lane: {lane_opp.champion or _n(lane_opp)}", text=_cut(t),
                              target=_n(lane_opp)))

    ranked = sorted(known, key=lambda e: e.threat, reverse=True)
    if ranked:
        top = ranked[0]
        if top.threat >= 55:
            out.append(AdviceLine(kind="watch", title=f"Pazi na {_n(top)}",
                                  text=_cut(f"Najopasniji kod protivnika: {_who(top)} – {reasons(top)}. "
                                            "Ne daj mu rane killove i fokusiraj ga u teamfightu."),
                                  target=_n(top)))
        weak = ranked[-1]
        if weak is not top and weak.threat <= 48:
            out.append(AdviceLine(kind="weak_link", title=f"Slaba karika: {_n(weak)}",
                                  text=_cut(f"{_who(weak)} – {reasons(weak)}. Tu je najlakši prolaz: "
                                            f"igraj sa junglerom na {ROLE_LABEL.get(weak.position or '', 'njegovu')} stranu."),
                                  target=_n(weak)))

    jg = next((e for e in known if e.position == "JUNGLE"), None)
    if jg and jg.gank_profile and jg.gank_profile.favorite:
        g = jg.gank_profile
        when = f", prvi gank oko {_mmss(g.first_gank_seconds)}" if g.first_gank_seconds else ""
        lane = g.favorite
        text = (f"{_who(jg)} najčešće gankuje {lane} ({g.favorite_pct}% ranih akcija u zadnjih {g.games} partija{when}). "
                f"Stavi ward na {lane} stranu reke prije tog vremena.")
        out.append(AdviceLine(kind="jungle", title=f"Jungler ide na {lane}", text=_cut(text), target=_n(jg)))
    elif jg:
        out.append(AdviceLine(kind="jungle", title=f"Prati {jg.champion or _n(jg)}",
                              text=_cut(f"Nema dovoljno podataka o putanji za {_who(jg)}. Prvi gank obično stiže "
                                        "oko 3:00 – ward na reku do 2:45."),
                              target=_n(jg)))
    else:
        out.append(AdviceLine(kind="jungle", title="Prati junglera",
                              text="Ako ne vidiš protivničkog junglera 30 sekundi, igraj kao da je kod tebe. Ward na reku do 2:45."))

    weak_ally = next((a for a in allies if not a.is_me and ids(a, "autofill", "tilt", "first_time")), None)
    if weak_ally:
        out.append(AdviceLine(kind="ally", title=f"Saigrač: {_n(weak_ally)}",
                              text=_cut(f"{_who(weak_ally)} – {reasons(weak_ally)}. Ne oslanjaj se rano na tu stranu "
                                        "mape, igraj objektive sa jačom stranom."),
                              target=_n(weak_ally)))
    return out[:5]


ADVICE_KINDS = ["lane", "jungle", "watch", "weak_link", "ally"]

ADVICE_TASK = (
    "Zadatak: pre-game scouting za svih 10 igrača (champion select / loading ekran). Dobijaš igrača (me), "
    "saigrače i protivnike: šampion, pozicija, rank, winrate, winrate i KDA na šampionu u zadnjim partijama, "
    "niz pobjeda/poraza, bedževe i threat (0-100), plus gde protivnički jungler najčešće ima rane akcije (top/mid/bot). "
    "Napiši 3 do 5 kratkih savjeta, najvažniji prvi: kind 'lane' = savjet za moj lane protiv direktnog protivnika, "
    "'jungle' = odakle njihov jungler gankuje i kada da warduješ, 'watch' = na koga da pazim, "
    "'weak_link' = najslabija karika kod protivnika, 'ally' = slabiji saigrač kome treba pomoć. "
    "title do 40 znakova, text do 170 znakova, bez emojija. Kad pominješ igrača koristi samo dio imena prije '#'. "
    "Ako za neki podatak piše null, ne pominji ga."
)


def advice_schema() -> dict:
    return {
        "type": "ARRAY", "minItems": 3, "maxItems": 5,
        "items": {
            "type": "OBJECT",
            "properties": {"kind": {"type": "STRING", "enum": ADVICE_KINDS}, "title": {"type": "STRING"},
                           "text": {"type": "STRING"}},
            "required": ["kind", "title", "text"],
        },
    }


def _facts(p: PlayerScout) -> dict:
    return {
        "player": clean(_n(p), 24), "champion": p.champion, "position": p.position, "rank": p.rank, "lp": p.lp,
        "season_winrate_pct": round(p.winrate * 100) if p.winrate is not None else None,
        "champion_games_recent": p.champion_games,
        "champion_winrate_pct": round(p.champion_winrate * 100) if p.champion_winrate is not None else None,
        "champion_kda": p.champion_kda, "recent_games": p.recent_games, "streak": p.streak,
        "mastery_points": p.mastery_points, "badges": [b.label for b in p.badges], "threat": p.threat,
        "gank_profile": p.gank_profile.model_dump() if p.gank_profile else None,
    }


async def llm_advice(llm: LLM, me: PlayerScout | None, allies: list[PlayerScout],
                     enemies: list[PlayerScout]) -> list[AdviceLine] | None:
    data = {"me": _facts(me) if me else None, "allies": [_facts(a) for a in allies if not a.is_me],
            "enemies": [_facts(e) for e in enemies]}
    out = await llm.generate_json(task=ADVICE_TASK, data=data, schema=advice_schema())
    if not isinstance(out, list) or len(out) < 3:
        return None
    lines: list[AdviceLine] = []
    for item in out[:5]:
        if not isinstance(item, dict) or not str(item.get("title", "")).strip() or not str(item.get("text", "")).strip():
            return None
        kind = item.get("kind") if item.get("kind") in ADVICE_KINDS else "watch"
        lines.append(AdviceLine(kind=kind, title=short(item["title"], 40), text=short(item["text"], 170)))
    return lines


# ---- the whole lobby -------------------------------------------------------

@dataclass
class LobbyScout:
    my_team: list[PlayerScout]
    enemy_team: list[PlayerScout]
    advice: list[AdviceLine]
    advice_source: str
    partial: bool
    in_seat_order: list[PlayerScout]


def _sorted(team: list[PlayerScout]) -> list[PlayerScout]:
    return sorted(team, key=lambda p: ROLES.index(p.position) if p.position in ROLES else 9)


async def scout_lobby(
    *,
    riot: RiotClient,
    redis: Redis,
    static: StaticData,
    platform: str,
    seats: list[Seat],
    match_count: int = 10,
    jungle_timelines: int = 4,
    concurrency: int = 10,
    llm: LLM | None = None,
) -> LobbyScout:
    f = ScoutFetcher(riot, redis, platform, concurrency=concurrency)

    async def one(seat: Seat) -> tuple[PlayerScout, dict[str, int], list[dict]]:
        champ = static.champion(seat.champion_id) if seat.champion_id else None
        p = PlayerScout(riot_id=seat.riot_id, team=seat.team, is_me=seat.is_me, champion=champ,
                        champion_id=seat.champion_id or None)
        if not seat.puuid:
            return p, {}, []
        league, mastery, ids = await asyncio.gather(
            f.safe(f.league(seat.puuid)),
            f.safe(f.mastery(seat.puuid, seat.champion_id)) if seat.champion_id else asyncio.sleep(0, None),
            f.safe(f.match_ids(seat.puuid, 20), []),
        )
        apply_rank(p, league)
        if isinstance(mastery, dict):
            p.mastery_points = mastery.get("championPoints")
            p.mastery_level = mastery.get("championLevel")
        ids = [i for i in (ids or []) if isinstance(i, str)][:match_count]
        matches = [m for m in await asyncio.gather(*(f.safe(f.match(i)) for i in ids)) if m]
        apply_history(p, seat.puuid, matches, champ)
        return p, role_counts(seat.puuid, matches, champ), matches

    results = await asyncio.gather(*(one(s) for s in seats))
    for team in ("ally", "enemy"):
        members = [(s, r[0], r[1]) for s, r in zip(seats, results) if s.team == team]
        assign_positions(members)
        for _, p, counts in members:
            finish_role_share(p, counts)

    # Enemy jungler: where do their early takedowns happen?
    for seat, (p, _, matches) in zip(seats, results):
        if p.team != "enemy" or p.position != "JUNGLE" or not seat.puuid:
            continue
        pid_by_match: dict[str, int] = {}
        for m in matches:
            me = next((x for x in m["players"] if x.get("puuid") == seat.puuid), None)
            if me and me.get("pos") == "JUNGLE" and m.get("id"):
                pid_by_match[m["id"]] = me["pid"]
        picked = list(pid_by_match)[:jungle_timelines]
        tls = await asyncio.gather(*(f.safe(f.timeline(mid)) for mid in picked))
        p.gank_profile = gank_profile(pid_by_match, {mid: tl for mid, tl in zip(picked, tls) if tl is not None})

    players = [r[0] for r in results]
    tiers = [TIERS.index(p.tier) for p in players if p.tier in TIERS]
    avg = sum(tiers) / len(tiers) if tiers else None
    for p in players:
        p.badges = make_badges(p)
        p.threat = threat_score(p, avg)

    allies = _sorted([p for p in players if p.team == "ally"])
    enemies = _sorted([p for p in players if p.team == "enemy"])
    me = next((p for p in allies if p.is_me), None)

    advice, source = None, "rules"
    if llm is not None and enemies:
        advice = await llm_advice(llm, me, allies, enemies)
        source = "gemini" if advice else "rules"
    return LobbyScout(allies, enemies, advice or rules_advice(me, allies, enemies), source, f.partial, players)
