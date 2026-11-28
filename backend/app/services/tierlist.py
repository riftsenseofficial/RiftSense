"""Tier list per role from the sampled high-elo games (see meta_collector).

For every (role, champion) with at least `meta_tier_min_games` games in the patch:
win rate, pick rate (games of the champion in that role / all sampled games) and ban
rate (games in which it was banned / all sampled games). The ranking score is the 95 %
Wilson lower bound of the win rate, so 12 wins out of 14 games doesn't beat 270 out of
500. Tiers are positions in that ranking within the role:

  S+ = top 5 %, S = up to 20 %, A = up to 50 %, B = the rest  (at least one S+ per role)
"""

from __future__ import annotations

from collections import defaultdict

from sqlalchemy import Integer, cast, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import MetaGame, MetaPick
from app.services.meta import wilson_lower_bound
from app.services.meta_collector import ROLES

TIER_CUTS = (("S+", 0.05), ("S", 0.20), ("A", 0.50), ("B", 1.0))


def display_patch(patch: str | None) -> str | None:
    """Riot's API says 16.23, the client and patch notes say 26.23 (year-based naming since 2025)."""
    if not patch:
        return None
    major, _, minor = patch.partition(".")
    if major.isdigit() and int(major) < 20:
        return f"{int(major) + 10}.{minor}"
    return patch


def tier_for(index: int, count: int) -> str:
    if index == 0:
        return "S+"
    position = (index + 1) / count
    for tier, cut in TIER_CUTS:
        if position <= cut:
            return tier
    return "B"


async def latest_meta_patch(session: AsyncSession) -> str | None:
    return await session.scalar(select(MetaGame.patch).order_by(MetaGame.played_at.desc()).limit(1))


async def build_tierlist(session: AsyncSession, *, patch: str | None, min_games: int, role_share: float,
                         sample_ok: int) -> dict:
    patch = patch or await latest_meta_patch(session)
    empty = {"patch": patch, "display_patch": display_patch(patch), "games": 0, "platforms": [],
             "sample_ok": False, "min_games": min_games, "roles": {r: [] for r in ROLES}, "champion_roles": {}}
    if not patch:
        return empty

    games, platforms = (await session.execute(
        select(func.count(), func.array_agg(func.distinct(MetaGame.platform))).where(MetaGame.patch == patch)
    )).one()
    if not games:
        return empty

    wins = func.sum(cast(MetaPick.win, Integer))
    rows = (await session.execute(
        select(MetaPick.role, MetaPick.champion, MetaPick.champion_key, func.count(), wins)
        .join(MetaGame, MetaGame.match_id == MetaPick.match_id)
        .where(MetaGame.patch == patch)
        .group_by(MetaPick.role, MetaPick.champion, MetaPick.champion_key)
    )).all()

    ban_rows = (await session.execute(
        select(func.unnest(MetaGame.bans).label("k"), func.count()).where(MetaGame.patch == patch).group_by("k")
    )).all()
    bans = {int(k): n for k, n in ban_rows}

    per_champion: dict[str, int] = defaultdict(int)
    for _, champ, _, n, _ in rows:
        per_champion[champ] += n
    champion_roles: dict[str, list[str]] = defaultdict(list)
    for role, champ, _, n, _ in sorted(rows, key=lambda r: -r[3]):
        if n / per_champion[champ] >= role_share:
            champion_roles[champ].append(role)

    by_role: dict[str, list[dict]] = {r: [] for r in ROLES}
    for role, champ, key, n, w in rows:
        if n < min_games or role not in by_role:
            continue
        w = int(w or 0)
        by_role[role].append({
            "champion": champ,
            "champion_key": key,
            "games": n,
            "wins": w,
            "win_rate": round(w / n, 4),
            "pick_rate": round(n / games, 4),
            "ban_rate": round(bans.get(key, 0) / games, 4),
            "score": round(wilson_lower_bound(w, n), 4),
        })
    for role, entries in by_role.items():
        entries.sort(key=lambda e: (e["score"], e["games"]), reverse=True)
        for i, e in enumerate(entries):
            e["tier"] = tier_for(i, len(entries))

    return {
        "patch": patch,
        "display_patch": display_patch(patch),
        "games": games,
        "platforms": sorted(p for p in (platforms or []) if p),
        "sample_ok": games >= sample_ok,
        "min_games": min_games,
        "roles": by_role,
        "champion_roles": dict(champion_roles),
    }

