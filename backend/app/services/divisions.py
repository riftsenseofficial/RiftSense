"""Coach by division: the player's rank, how players of the same division play, and what to work on.

Three parts:
  - tiers: Riot's ranked tiers, grouped into the four stages the Coach talks to differently
    (low: Iron-Silver, mid: Gold-Emerald, high: Diamond-Master, apex: Grandmaster-Challenger).
  - benchmark(): medians and the top quarter of the same division (division_picks, sampled by
    meta_collector), per role and, with enough games, per champion. Scope like every other Coach
    number: the player's server, then its region, then every server, and it always says which.
  - compare(): the player's own recent games (match_summaries, same mode and role) against that
    benchmark. The biggest gap decides the focus, and the focus picks the lessons.

Every number shown comes from those two tables: nothing is estimated or written by hand. The
lessons per division live in services.lessons (tags div_low / div_mid / div_high / div_apex) and
carry no numbers.

Only ranked Summoner's Rift has divisions; other modes get a note instead of numbers.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import Iterable

from pydantic import BaseModel
from sqlalchemy import Integer, cast, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.cache import keep, peek
from app.models import DivisionPick, MatchSummary, User
from app.services import regions
from app.services.game_modes import Mode
from app.services.lessons import Lesson
from app.services.regions import Scope

TIERS = ("IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND", "MASTER", "GRANDMASTER",
         "CHALLENGER")
DIVISIONS = ("I", "II", "III", "IV")
APEX = "APEX"  # Grandmaster + Challenger are sampled (and stored) together
TIER_NAMES = {"IRON": "Iron", "BRONZE": "Bronze", "SILVER": "Silver", "GOLD": "Gold", "PLATINUM": "Platinum",
              "EMERALD": "Emerald", "DIAMOND": "Diamond", "MASTER": "Master", "GRANDMASTER": "Grandmaster",
              "CHALLENGER": "Challenger", APEX: "Grandmaster/Challenger"}
GROUPS = {
    "low": ("IRON", "BRONZE", "SILVER"),
    "mid": ("GOLD", "PLATINUM", "EMERALD"),
    "high": ("DIAMOND", "MASTER"),
    "apex": ("GRANDMASTER", "CHALLENGER"),
}
GROUP_NAMES = {"low": "Iron do Silver", "mid": "Gold do Emerald", "high": "Diamond i Master",
               "apex": "Grandmaster i Challenger"}
# What decides games at each stage, most important first (post-game categories). Lower ranks lose
# most games to deaths and missed farm; higher up the difference is objectives, vision and builds.
FOCUS_ORDER = {
    "low": ("deaths", "farming", "objective", "vision", "build"),
    "mid": ("objective", "deaths", "vision", "farming", "build"),
    "high": ("objective", "vision", "build", "deaths", "farming"),
    "apex": ("objective", "vision", "build", "deaths", "farming"),
}
RANKED_SOLO = 420
TIER_CACHE_TTL = 6 * 3600


def normalize(tier: str | None) -> str | None:
    t = str(tier or "").strip().upper()
    return t if t in TIERS else None


def stored_tier(tier: str) -> str:
    """The tier value used in division_picks: Grandmaster and Challenger share one sample."""
    return APEX if tier in GROUPS["apex"] else tier


def group_of(tier: str) -> str:
    return next(g for g, ts in GROUPS.items() if tier in ts)


def tier_ladder(tier: str) -> list[tuple[str, list[str]]]:
    """Which stored tiers to use, narrowest first: the tier, then its whole group (Gold -> Gold,
    Platinum, Emerald). Never wider: comparing Iron with Diamond tells a player nothing."""
    own = stored_tier(tier)
    group = list(dict.fromkeys(stored_tier(t) for t in GROUPS[group_of(tier)]))
    out = [(TIER_NAMES[tier], [own])]
    if group != [own]:
        out.append((GROUP_NAMES[group_of(tier)], group))
    return out


# ---- the player's rank -------------------------------------------------------

async def player_tier(*, session: AsyncSession, redis, riot, user_id: uuid.UUID, platform: str | None,
                      given: str | None = None) -> tuple[str | None, str | None]:
    """(tier, division) of the player's ranked solo queue. `given` (sent by the app, which already
    shows the rank) wins; otherwise League-V4 by PUUID, cached 6 h. None when unranked or unknown."""
    if normalize(given):
        return normalize(given), None
    user = await session.get(User, user_id)
    if user is None or not user.riot_puuid or not platform or riot is None:
        return None, None
    key = f"coach:tier:{platform}:{user.riot_puuid}"
    hit = await peek(redis, key)
    if hit is not None:
        data = json.loads(hit)
        return data.get("tier"), data.get("division")
    try:
        entries = await riot.league_entries(platform, user.riot_puuid) or []
    except Exception:  # noqa: BLE001  rank is optional: without it the Coach just doesn't compare
        return None, None
    solo = next((e for e in entries if e.get("queueType") == "RANKED_SOLO_5x5"), None)
    tier = normalize(solo.get("tier")) if solo else None
    division = str(solo.get("rank") or "") or None if solo else None
    await keep(redis, key, json.dumps({"tier": tier, "division": division}), TIER_CACHE_TTL)
    return tier, division


# ---- benchmark of the division -----------------------------------------------

METRICS = ("deaths", "kills_assists", "cs_per_min", "vision_per_min", "gold_per_min")
METRIC_NAMES = {"deaths": "Smrti po partiji", "kills_assists": "Kill + asist po partiji",
                "cs_per_min": "CS po minuti", "vision_per_min": "Vision po minuti", "gold_per_min": "Zlato po minuti"}
LOWER_IS_BETTER = {"deaths"}
METRIC_CATEGORY = {"deaths": "deaths", "cs_per_min": "farming", "vision_per_min": "vision"}
SUPPORT_SKIP = {"cs_per_min"}  # supports don't farm: no farm comparison for UTILITY


class Stat(BaseModel):
    metric: str
    name: str
    median: float
    top: float  # the top quarter starts here (for deaths: the best quarter dies at most this often)


class Benchmark(BaseModel):
    tier: str
    tier_label: str  # "Gold" or "Gold do Emerald" when the group was needed
    role: str | None
    champion: str | None  # None = every champion of the role (too few games of this champion)
    games: int
    scope: Scope | None = None
    stats: list[Stat] = []
    winrate: float | None = None


def _metric_exprs():
    minutes = DivisionPick.duration_seconds / 60.0
    return {
        "deaths": DivisionPick.deaths * 1.0,
        "kills_assists": (DivisionPick.kills + DivisionPick.assists) * 1.0,
        "cs_per_min": DivisionPick.cs / minutes,
        "vision_per_min": DivisionPick.vision_score / minutes,
        "gold_per_min": DivisionPick.gold_earned / minutes,
    }


async def _bench_rows(session: AsyncSession, conds: list) -> tuple[int, int, dict[str, tuple[float, float]]]:
    exprs = _metric_exprs()
    cols = [func.count(), func.coalesce(func.sum(cast(DivisionPick.win, Integer)), 0)]
    for m in METRICS:
        lo = 0.25 if m in LOWER_IS_BETTER else 0.75
        cols += [func.percentile_cont(0.5).within_group(exprs[m]), func.percentile_cont(lo).within_group(exprs[m])]
    row = (await session.execute(select(*cols).where(*conds))).one()
    games, wins = int(row[0]), int(row[1])
    out = {}
    for i, m in enumerate(METRICS):
        med, top = row[2 + 2 * i], row[3 + 2 * i]
        if med is not None:
            out[m] = (float(med), float(top))
    return games, wins, out


async def benchmark(session: AsyncSession, tier: str, *, role: str | None, champion: str | None = None,
                    platform: str | None = None, min_games: int = 20) -> Benchmark | None:
    """Medians of the same division. Tries champion + role, then role alone, in each scope
    (server, region, every server) and each tier width (the tier, then its group). None = too few
    games anywhere."""
    for champ in dict.fromkeys([champion, None]):
        for label, tiers in tier_ladder(tier):
            for sc in regions.ladder(platform):
                conds = [DivisionPick.tier.in_(tiers), DivisionPick.queue_id == RANKED_SOLO,
                         DivisionPick.duration_seconds > 0]
                if role:
                    conds.append(DivisionPick.role == role)
                if champ:
                    conds.append(DivisionPick.champion == champ)
                if sc.platforms:
                    conds.append(DivisionPick.platform.in_(sc.platforms))
                games, wins, stats = await _bench_rows(session, conds)
                if games >= min_games and stats:
                    skip = SUPPORT_SKIP if role == "UTILITY" else set()
                    return Benchmark(
                        tier=tier, tier_label=label, role=role, champion=champ, games=games, scope=sc,
                        winrate=round(wins / games, 4),
                        stats=[Stat(metric=m, name=METRIC_NAMES[m], median=round(v[0], 2), top=round(v[1], 2))
                               for m, v in stats.items() if m not in skip],
                    )
    return None


# ---- the player against their division ----------------------------------------

class Mine(BaseModel):
    games: int
    values: dict[str, float] = {}


class Comparison(BaseModel):
    metric: str
    name: str
    mine: float
    median: float
    top: float
    verdict: str  # better | worse | same
    gap: float  # relative distance from the median, positive = better than the division
    text: str


class DivisionReport(BaseModel):
    tier: str | None
    division: str | None = None
    group: str | None = None
    mode: str
    role: str | None
    champion: str | None
    benchmark: Benchmark | None = None
    mine: Mine | None = None
    comparisons: list[Comparison] = []
    focus: str | None = None  # post-game category to work on first
    focus_order: list[str] = []  # what decides games at this rank, most important first
    lessons: list[Lesson] = []  # filled by the route
    summary: str | None = None
    note: str | None = None


async def my_stats(session: AsyncSession, user_id: uuid.UUID, *, mode: Mode, role: str | None,
                   champion: str | None, limit: int = 20) -> Mine:
    """Averages of the player's own last `limit` analysed games (post-game feeds match_summaries)."""
    from app.services.meta import mode_filter  # avoid an import cycle at module load

    conds = [MatchSummary.user_id == user_id, MatchSummary.deaths.is_not(None), mode_filter(mode)]
    if role:
        conds.append(MatchSummary.role == role)
    if champion:
        conds.append(MatchSummary.champion == champion)
    rows = (await session.execute(
        select(MatchSummary.kills, MatchSummary.deaths, MatchSummary.assists, MatchSummary.cs,
               MatchSummary.vision_score, MatchSummary.gold_earned, MatchSummary.duration_seconds)
        .where(*conds).order_by(MatchSummary.played_at.desc()).limit(limit)
    )).all()
    if not rows:
        return Mine(games=0)
    n = len(rows)
    tot = {m: 0.0 for m in METRICS}
    for k, d, a, cs, vis, gold, dur in rows:
        minutes = max(dur / 60.0, 1.0)
        tot["deaths"] += d or 0
        tot["kills_assists"] += (k or 0) + (a or 0)
        tot["cs_per_min"] += (cs or 0) / minutes
        tot["vision_per_min"] += (vis or 0) / minutes
        tot["gold_per_min"] += (gold or 0) / minutes
    return Mine(games=n, values={m: round(v / n, 2) for m, v in tot.items()})


SAME_BAND = 0.08  # within 8 % of the median counts as "same as the division"


def _fmt(v: float, metric: str) -> str:
    digits = 2 if metric == "vision_per_min" else 1
    return f"{v:.{digits}f}".replace(".", ",")


def compare(mine: Mine, bench: Benchmark) -> list[Comparison]:
    out = []
    for st in bench.stats:
        if st.metric not in mine.values or st.median <= 0:
            continue
        v = mine.values[st.metric]
        rel = (v - st.median) / st.median
        gap = -rel if st.metric in LOWER_IS_BETTER else rel
        verdict = "better" if gap > SAME_BAND else "worse" if gap < -SAME_BAND else "same"
        word = {"better": "bolje od", "worse": "slabije od", "same": "isto kao"}[verdict]
        text = (f"{st.name}: ti {_fmt(v, st.metric)}, {bench.tier_label} medijana {_fmt(st.median, st.metric)} "
                f"({word} tvoje divizije), najboljih 25 % {_fmt(st.top, st.metric)}.")
        out.append(Comparison(metric=st.metric, name=st.name, mine=v, median=st.median, top=st.top,
                              verdict=verdict, gap=round(gap, 4), text=text))
    out.sort(key=lambda c: c.gap)
    return out


def focus(comparisons: Iterable[Comparison], tier: str) -> str | None:
    """The category to work on first: the worst measured gap that maps to a category; without a
    clear gap, the first thing that decides games at this rank."""
    worst = [c for c in comparisons if c.verdict == "worse" and c.metric in METRIC_CATEGORY]
    if worst:
        return METRIC_CATEGORY[worst[0].metric]
    return FOCUS_ORDER[group_of(tier)][0]


def summary(report: DivisionReport) -> str | None:
    if not report.tier:
        return None
    worse = [c for c in report.comparisons if c.verdict == "worse"]
    better = [c for c in report.comparisons if c.verdict == "better"]
    parts = []
    if worse:
        parts.append(f"Najveća razlika: {worse[0].text}")
    if better:
        parts.append(f"Jača strana: {better[-1].text}")
    return " ".join(parts) or None
