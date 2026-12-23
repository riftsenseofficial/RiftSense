"""Collective meta: aggregates every user's finished games into "what works right now".

Ranking uses the Wilson score lower bound (95%) instead of raw winrate, so a
champion with 3/3 wins doesn't outrank one with 550/1000.
"""

import math

from sqlalchemy import Integer, cast, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import MatchSummary
from app.schemas import ChampionMeta, ChampionStat, ItemStat, MatchupStat
from app.services.game_modes import SUMMONERS_RIFT, Mode

Z = 1.96


def wilson_lower_bound(wins: int, games: int, z: float = Z) -> float:
    if games <= 0:
        return 0.0
    p = wins / games
    denom = 1 + z * z / games
    centre = p + z * z / (2 * games)
    margin = z * math.sqrt((p * (1 - p) + z * z / (4 * games)) / games)
    return (centre - margin) / denom


async def latest_patch(session: AsyncSession) -> str | None:
    return await session.scalar(select(MatchSummary.patch).order_by(MatchSummary.played_at.desc()).limit(1))


def _filters(patch: str | None, role: str | None = None, mode: Mode = SUMMONERS_RIFT) -> list:
    """One mode at a time: ARAM or Arena games would falsify the Rift's numbers."""
    conds = [mode_filter(mode)]
    if patch:
        conds.append(MatchSummary.patch == patch)
    if role:
        conds.append(MatchSummary.role == role)
    return conds


async def champion_stats(
    session: AsyncSession, *, patch: str | None, role: str | None = None, min_games: int = 20, limit: int = 50
) -> list[ChampionStat]:
    wins = func.sum(cast(MatchSummary.win, Integer))
    games = func.count()
    q = (
        select(MatchSummary.champion, games, wins, func.avg(MatchSummary.duration_seconds))
        .where(*_filters(patch, role))
        .group_by(MatchSummary.champion)
        .having(games >= min_games)
    )
    rows = (await session.execute(q)).all()
    stats = [
        ChampionStat(
            champion=c,
            games=g,
            wins=w,
            winrate=w / g,
            score=wilson_lower_bound(w, g),
            avg_duration_seconds=float(d),
        )
        for c, g, w, d in rows
    ]
    stats.sort(key=lambda s: s.score, reverse=True)
    return stats[:limit]


async def matchup_stats(
    session: AsyncSession, champion: str, *, patch: str | None, min_games: int = 20, limit: int = 20
) -> list[MatchupStat]:
    wins = func.sum(cast(MatchSummary.win, Integer))
    games = func.count()
    q = (
        select(MatchSummary.opponent_champion, games, wins)
        .where(MatchSummary.champion == champion, MatchSummary.opponent_champion.is_not(None), *_filters(patch))
        .group_by(MatchSummary.opponent_champion)
        .having(games >= min_games)
    )
    rows = (await session.execute(q)).all()
    out = [
        MatchupStat(opponent_champion=o, games=g, wins=w, winrate=w / g, score=wilson_lower_bound(w, g))
        for o, g, w in rows
    ]
    out.sort(key=lambda s: s.score, reverse=True)
    return out[:limit]


def mode_filter(mode: Mode):
    """MatchSummary rows of one mode. Rows without a queue (older uploads) count as the Rift."""
    queues = list(mode.queues)
    if mode.is_rift:
        return or_(MatchSummary.queue_id.in_(queues), MatchSummary.queue_id.is_(None))
    return MatchSummary.queue_id.in_(queues)


async def item_stats(
    session: AsyncSession,
    champion: str,
    *,
    patch: str | None,
    opponent: str | None = None,
    min_games: int = 20,
    limit: int = 10,
    mode: Mode = SUMMONERS_RIFT,
) -> list[ItemStat]:
    conds = [MatchSummary.champion == champion, *_filters(patch, mode=mode)]
    if opponent:
        conds.append(MatchSummary.opponent_champion == opponent)
    # One row per (game, distinct item) so a doubled item isn't counted twice.
    per_game = (
        select(MatchSummary.id, func.unnest(MatchSummary.items).label("item_id"), MatchSummary.win)
        .where(*conds)
        .distinct()
        .subquery()
    )
    wins = func.sum(cast(per_game.c.win, Integer))
    games = func.count()
    q = select(per_game.c.item_id, games, wins).group_by(per_game.c.item_id).having(games >= min_games)
    rows = (await session.execute(q)).all()
    out = [ItemStat(item_id=i, games=g, wins=w, winrate=w / g, score=wilson_lower_bound(w, g)) for i, g, w in rows]
    out.sort(key=lambda s: s.score, reverse=True)
    return out[:limit]


async def champion_meta(
    session: AsyncSession, champion: str, *, patch: str | None, opponent: str | None, min_games: int
) -> ChampionMeta:
    conds = [MatchSummary.champion == champion, *_filters(patch)]
    if opponent:
        conds.append(MatchSummary.opponent_champion == opponent)
    g, w = (await session.execute(select(func.count(), func.sum(cast(MatchSummary.win, Integer))).where(*conds))).one()
    return ChampionMeta(
        champion=champion,
        patch=patch,
        opponent_champion=opponent,
        games=g,
        winrate=(w / g) if g else None,
        best_items=await item_stats(session, champion, patch=patch, opponent=opponent, min_games=min_games),
        matchups=[] if opponent else await matchup_stats(session, champion, patch=patch, min_games=min_games),
    )
