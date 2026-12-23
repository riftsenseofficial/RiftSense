"""Post-game analysis: compare the player's game with the collective database,
pick the 3 biggest mistakes and store them in the player's Qdrant memory.

All paid tiers get the 3 mistakes. Premium gets the deep version: exact death
times, deaths right before an enemy objective, and CS at 10 minutes.

The rules find and measure the mistakes (severity, times). With GEMINI_API_KEY,
Gemini gets up to 5 of those candidates plus the game stats, picks the 3 that
matter most and writes them as coaching advice. It can only choose from the
candidates, so numbers and times always come from the rules. On any problem
the rule ranking and text are used.
"""

import json
import logging
import uuid
from datetime import UTC, datetime

from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import MatchSummary
from app.riot import StaticData
from app.schemas import MistakeIn
from app.services import game_modes, knowledge, lessons, meta
from app.services.game_modes import Mode
from app.services.lessons import Lesson
from app.services.llm import LLM, mistakes_schema, short
from app.services.memory import PlayerMemory

log = logging.getLogger(__name__)

# Used until the collective database has enough winning games for a champion.
DEFAULT_BENCH = {"cs_per_min": 7.0, "deaths": 4.5, "vision_per_min": 0.9}
SUPPORT_BENCH = {"cs_per_min": 1.2, "deaths": 5.0, "vision_per_min": 2.2}
OBJECTIVE_WINDOW_MS = 60_000


class Benchmarks(BaseModel):
    source: str  # "collective" | "default"
    games: int
    cs_per_min: float
    deaths: float
    vision_per_min: float


class Mistake(BaseModel):
    category: str
    severity: float
    text: str
    times_seconds: list[int] = []
    lesson: Lesson | None = None  # what to practise so it doesn't happen again


class PlayerGame(BaseModel):
    match_id: str
    patch: str
    queue_id: int | None
    role: str | None
    champion: str
    opponent_champion: str | None
    items: list[int]
    win: bool
    duration_seconds: int
    played_at: datetime
    kills: int
    deaths: int
    assists: int
    cs: int
    vision_score: int
    gold_earned: int
    death_times_ms: list[int] = []
    objective_deaths: list[dict] = []  # {death_s, objective, objective_s}
    cs_at_10: int | None = None


class PostGameReport(BaseModel):
    match_id: str
    champion: str
    win: bool
    deep: bool
    benchmarks: Benchmarks
    mistakes: list[Mistake]
    cs_at_10: int | None = None
    source: str = "rules"  # "gemini" | "rules"
    mode: str = "summoners_rift"  # services.game_modes id of the analysed game


POSTGAME_TASK = (
    "Zadatak: analiza posle meča. Dobijaš statistiku igrača, benchmark pobjednika i kandidate za greške "
    "(category, severity, text sa činjenicama). Izaberi tačno {n} najvažnije različite kategorije, najvažnija prva, "
    "i za svaku napiši savjet do 260 znakova: šta se desilo (zadrži sve brojeve i vremena iz kandidata) i šta da "
    "uradi drugačije sledeći put. Ako 'context' (statistika iz Challenger/GM partija) ima činjenicu bitnu za "
    "grešku, smiješ je iskoristiti sa tačno tim brojem. Nikad ne piši broj koji nema u ulaznim podacima. Bez emojija."
)


def _fmt(seconds: int) -> str:
    return f"{seconds // 60}:{seconds % 60:02d}"


def extract_player_game(match: dict, timeline: dict | None, puuid: str) -> PlayerGame:
    info = match["info"]
    p = next((x for x in info["participants"] if x.get("puuid") == puuid), None)
    if p is None:
        raise LookupError("player_not_in_match")
    opp = next(
        (x for x in info["participants"]
         if x["teamId"] != p["teamId"] and p.get("teamPosition") and x.get("teamPosition") == p.get("teamPosition")),
        None,
    )
    duration = int(info["gameDuration"])
    version = info.get("gameVersion", "0.0").split(".")
    game = PlayerGame(
        match_id=match["metadata"]["matchId"],
        patch=".".join(version[:2]),
        queue_id=info.get("queueId"),
        role=p.get("teamPosition") or None,
        champion=p["championName"],
        opponent_champion=opp["championName"] if opp else None,
        items=[p[f"item{i}"] for i in range(7) if p.get(f"item{i}")],
        win=bool(p["win"]),
        duration_seconds=duration,
        played_at=datetime.fromtimestamp(info.get("gameEndTimestamp", info.get("gameStartTimestamp", 0)) / 1000, UTC),
        kills=p["kills"], deaths=p["deaths"], assists=p["assists"],
        cs=p.get("totalMinionsKilled", 0) + p.get("neutralMinionsKilled", 0),
        vision_score=p.get("visionScore", 0),
        gold_earned=p.get("goldEarned", 0),
    )
    if timeline:
        pid = next(
            (x["participantId"] for x in timeline["info"].get("participants", []) if x.get("puuid") == puuid),
            p.get("participantId"),
        )
        events = [ev for fr in timeline["info"]["frames"] for ev in fr.get("events", [])]
        game.death_times_ms = sorted(ev["timestamp"] for ev in events if ev.get("type") == "CHAMPION_KILL" and ev.get("victimId") == pid)
        enemy_objs = [
            ev for ev in events
            if ev.get("type") == "ELITE_MONSTER_KILL" and ev.get("killerTeamId") not in (None, p["teamId"])
            and ev.get("monsterType") in ("DRAGON", "BARON_NASHOR", "RIFTHERALD", "HORDE", "ATAKHAN")
        ]
        for d in game.death_times_ms:
            obj = next((o for o in enemy_objs if 0 <= o["timestamp"] - d <= OBJECTIVE_WINDOW_MS), None)
            if obj:
                game.objective_deaths.append(
                    {"death_s": d // 1000, "objective": obj["monsterType"], "objective_s": obj["timestamp"] // 1000}
                )
        frame10 = next((fr for fr in timeline["info"]["frames"] if fr.get("timestamp", 0) >= 600_000), None)
        if frame10:
            pf = frame10.get("participantFrames", {}).get(str(pid), {})
            game.cs_at_10 = pf.get("minionsKilled", 0) + pf.get("jungleMinionsKilled", 0)
    return game


async def benchmarks(session: AsyncSession, champion: str, role: str | None, min_games: int,
                     mode: Mode = game_modes.SUMMONERS_RIFT) -> Benchmarks:
    """Averages of winning games of this champion in the SAME mode (ARAM deaths and farm are
    nothing like the Rift's)."""
    conds = [MatchSummary.champion == champion, MatchSummary.win.is_(True), MatchSummary.deaths.is_not(None),
             meta.mode_filter(mode)]
    if role:
        conds.append(MatchSummary.role == role)
    minutes = MatchSummary.duration_seconds / 60.0
    g, cs, deaths, vis = (
        await session.execute(
            select(func.count(), func.avg(MatchSummary.cs / minutes), func.avg(MatchSummary.deaths),
                   func.avg(MatchSummary.vision_score / minutes)).where(*conds)
        )
    ).one()
    if g >= min_games:
        return Benchmarks(source="collective", games=g, cs_per_min=float(cs), deaths=float(deaths), vision_per_min=float(vis))
    d = SUPPORT_BENCH if role == "UTILITY" else DEFAULT_BENCH
    return Benchmarks(source="default", games=g, **d)


def find_mistakes(game: PlayerGame, bench: Benchmarks, top_items: list[int], static: StaticData, deep: bool,
                  mode: Mode = game_modes.SUMMONERS_RIFT) -> list[Mistake]:
    return mistake_candidates(game, bench, top_items, static, deep, mode)[:3]


async def llm_mistakes(llm: LLM, game: PlayerGame, bench: Benchmarks, cands: list[Mistake], deep: bool,
                       context: list[str] | None = None,
                       mode: Mode = game_modes.SUMMONERS_RIFT) -> list[Mistake] | None:
    """Gemini picks and words the mistakes. A text with a number that isn't in the input data
    (see knowledge.grounded) is replaced by the rule text of that candidate; if none of the
    texts pass, the whole answer is dropped and the caller uses the rules."""
    cands = cands[:5]
    n = min(3, len(cands))
    if n == 0:
        return None
    by_cat = {m.category: m for m in cands}
    minutes = game.duration_seconds / 60 or 1
    data = {
        "champion": game.champion, "role": game.role, "opponent": game.opponent_champion, "win": game.win,
        "duration": _fmt(game.duration_seconds), "kda": f"{game.kills}/{game.deaths}/{game.assists}",
        "cs_per_min": round(game.cs / minutes, 1), "vision_per_min": round(game.vision_score / minutes, 2),
        "cs_at_10": game.cs_at_10 if deep else None,
        "benchmark": bench.model_dump(),
        "candidates": [{"category": m.category, "severity": round(m.severity, 2), "text": m.text} for m in cands],
        "context": list(context or [])[:4],
        "mode": mode.name,
    }
    sources = [json.dumps(data, ensure_ascii=False, default=str)]
    out = await llm.generate_json(task=POSTGAME_TASK.format(n=n), data=data, schema=mistakes_schema(list(by_cat), n))
    if not isinstance(out, list) or len(out) < n:
        return None
    picked: list[Mistake] = []
    any_grounded = False
    for item in out[:n]:
        cat = item.get("category") if isinstance(item, dict) else None
        text = str(item.get("text", "")).strip() if isinstance(item, dict) else ""
        if cat not in by_cat or any(m.category == cat for m in picked) or not text:
            return None
        if knowledge.grounded(text, sources) and game_modes.fits(text, mode):
            any_grounded = True
            picked.append(by_cat[cat].model_copy(update={"text": short(text, 300)}))
        else:
            picked.append(by_cat[cat])
    return picked if any_grounded else None


def mistake_candidates(game: PlayerGame, bench: Benchmarks, top_items: list[int], static: StaticData, deep: bool,
                       mode: Mode = game_modes.SUMMONERS_RIFT) -> list[Mistake]:
    """Measured mistakes, only of the categories that exist in the game's mode (no vision or farm
    advice after ARAM, nothing about objectives after Arena). Outside the Rift the default
    benchmarks (written for the Rift) are never used: no collective data = no deaths mistake."""
    minutes = game.duration_seconds / 60
    out: list[Mistake] = []
    deaths_s = [t // 1000 for t in game.death_times_ms]
    cats = set(mode.categories)
    rift_bench = mode.is_rift or bench.source == "collective"

    if "deaths" in cats and rift_bench and game.deaths >= 4 and game.deaths >= bench.deaths + 2:
        text = f"Umro si {game.deaths} puta, pobjednici na {game.champion} u prosjeku {bench.deaths:.1f}."
        early = [t for t in deaths_s if t < 600]
        if deep and deaths_s:
            text += " Smrti: " + ", ".join(_fmt(t) for t in deaths_s) + "."
            if early:
                text += f" {len(early)} prije 10:00, to je najskuplji dio."
        out.append(Mistake(category="deaths", severity=(game.deaths - bench.deaths) / max(bench.deaths, 1),
                           text=text, times_seconds=deaths_s if deep else []))

    if "objective" in cats and game.objective_deaths:
        n = len(game.objective_deaths)
        text = f"{n}x si poginuo neposredno prije nego što je protivnik uzeo objektiv."
        if deep:
            text += " " + "; ".join(f"{_fmt(o['death_s'])} → {o['objective'].replace('_', ' ').lower()} {_fmt(o['objective_s'])}"
                                    for o in game.objective_deaths) + "."
        out.append(Mistake(category="objective", severity=0.6 * n, text=text,
                           times_seconds=[o["death_s"] for o in game.objective_deaths] if deep else []))

    cpm = game.cs / minutes if minutes else 0
    if "farming" in cats and game.role != "UTILITY" and bench.cs_per_min > 0 and cpm < 0.85 * bench.cs_per_min:
        text = f"Farma {cpm:.1f} CS/min, cilj je {bench.cs_per_min:.1f}."
        if deep and game.cs_at_10 is not None:
            text += f" Na 10:00 si imao {game.cs_at_10} CS (cilj ~{bench.cs_per_min * 10:.0f})."
        out.append(Mistake(category="farming", severity=3 * (1 - cpm / bench.cs_per_min), text=text))

    vpm = game.vision_score / minutes if minutes else 0
    if "vision" in cats and bench.vision_per_min > 0 and vpm < 0.75 * bench.vision_per_min:
        out.append(Mistake(category="vision", severity=2 * (1 - vpm / bench.vision_per_min),
                           text=f"Vision {vpm:.2f}/min, pobjednici imaju {bench.vision_per_min:.2f}. Kupuj Control Ward na svakom povratku."))

    if "build" in cats and not game.win and top_items and not set(game.items) & set(top_items[:5]):
        names = ", ".join(static.item(i) for i in top_items[:2])
        out.append(Mistake(category="build", severity=0.4,
                           text=f"Build ne prati ono što pobjeđuje na {game.champion}. Probaj {names}."))

    out = [m for m in out if game_modes.fits(m.text, mode)]
    out.sort(key=lambda m: m.severity, reverse=True)
    return out


async def analyse(
    *,
    session: AsyncSession,
    memory: PlayerMemory,
    static: StaticData,
    user_id: uuid.UUID,
    match: dict,
    timeline: dict | None,
    puuid: str,
    deep: bool,
    min_games: int,
    llm: LLM | None = None,
    knowledge_min_games: int = knowledge.MIN_GAMES,
    platform: str | None = None,
) -> PostGameReport:
    game = extract_player_game(match, timeline, puuid)
    mode = game_modes.detect_or(queue_id=game.queue_id, map_id=(match.get("info") or {}).get("mapId"))

    # A remake is nobody's game: no statistics, no mistakes, nothing remembered.
    if any(p.get("gameEndedInEarlySurrender") for p in match["info"]["participants"]):
        return PostGameReport(match_id=game.match_id, champion=game.champion, win=game.win, deep=deep, mistakes=[],
                              benchmarks=await benchmarks(session, game.champion, game.role, min_games, mode), mode=mode.id)

    # Feed the collective database (idempotent per user and match).
    await session.execute(
        insert(MatchSummary).values(
            user_id=user_id, **game.model_dump(exclude={"death_times_ms", "objective_deaths", "cs_at_10"})
        ).on_conflict_do_nothing(constraint="uq_match_user")
    )
    await session.commit()

    bench = await benchmarks(session, game.champion, game.role, min_games, mode)
    top = await meta.item_stats(session, game.champion, patch=None, opponent=None, min_games=min_games, limit=5,
                                mode=mode)
    cands = mistake_candidates(game, bench, [i.item_id for i in top], static, deep, mode)
    mistakes = None
    if llm is not None and cands:
        facts = await knowledge.champion_facts(session, game.champion, role=game.role, opponent=game.opponent_champion,
                                               patch=game.patch, static=static, min_games=knowledge_min_games,
                                               mode=mode, platform=platform)
        mistakes = await llm_mistakes(llm, game, bench, cands, deep, context=[f.text for f in facts.facts], mode=mode)
    source = "gemini" if mistakes else "rules"
    mistakes = mistakes or cands[:3]
    for m in mistakes:
        m.lesson = lessons.for_mistake(m.category, game.role, mode=mode.id)

    for m in mistakes:
        pid = str(uuid.uuid5(uuid.NAMESPACE_URL, f"riftsense:{user_id}:{game.match_id}:{m.category}"))
        try:
            await memory.add_mistake(
                MistakeIn(text=m.text, category=m.category, match_id=game.match_id, champion=game.champion,
                          game_time_seconds=m.times_seconds[0] if m.times_seconds else None, mode=mode.id),
                point_id=pid,
            )
        except Exception as exc:  # noqa: BLE001  the analysis is done: the player gets it, opening it again stores it
            log.warning("postgame: mistake not remembered (%s)", type(exc).__name__)
            break

    return PostGameReport(match_id=game.match_id, champion=game.champion, win=game.win, deep=deep,
                          benchmarks=bench, mistakes=mistakes, cs_at_10=game.cs_at_10 if deep else None, source=source,
                          mode=mode.id)
