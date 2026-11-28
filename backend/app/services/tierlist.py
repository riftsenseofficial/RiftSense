"""Tier lists from the sampled high-elo games (see meta_collector), one per game mode.

Ranked Solo/Duo is split by role; ARAM, ARAM Mayhem, URF and Arena have one list ("ALL").
For every (role, champion) with enough games in the patch: win rate, pick rate (games of
the champion in that role / all sampled games of the mode) and ban rate (games in which it
was banned / all sampled games). The ranking score is the 95 % Wilson lower bound of the
win rate, so 12 wins out of 14 games doesn't beat 270 out of 500. Tiers are positions in
that ranking within the role:

  S+ = top 5 %, S = up to 15 %, A = up to 35 %, B = up to 60 %, C = up to 85 %, D = the rest
  (at least one S+ per role)
"""

from __future__ import annotations

from collections import defaultdict

from sqlalchemy import Integer, cast, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import MetaGame, MetaPick
from app.services.meta import wilson_lower_bound
from app.services.meta_collector import ROLES

TIER_CUTS = (("S+", 0.05), ("S", 0.15), ("A", 0.35), ("B", 0.60), ("C", 0.85), ("D", 1.0))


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
    return "D"


RANKED_QUEUES = (420,)


async def latest_meta_patch(session: AsyncSession, queues: tuple[int, ...] | list[int] = RANKED_QUEUES) -> str | None:
    return await session.scalar(
        select(MetaGame.patch).where(MetaGame.queue_id.in_(list(queues))).order_by(MetaGame.played_at.desc()).limit(1)
    )


async def build_tierlist(session: AsyncSession, *, patch: str | None, min_games: int, role_share: float,
                         sample_ok: int, mode: str = "ranked", queues: list[int] | None = None) -> dict:
    queues = list(queues if queues is not None else RANKED_QUEUES)
    roles = ROLES if mode == "ranked" else ("ALL",)
    patch = (patch or await latest_meta_patch(session, queues)) if queues else None
    empty = {"mode": mode, "available": bool(queues), "patch": patch, "display_patch": display_patch(patch),
             "games": 0, "platforms": [], "sample_ok": False, "min_games": min_games,
             "roles": {r: [] for r in roles}, "champion_roles": {}}
    if not patch:
        return empty

    in_mode = (MetaGame.patch == patch) & MetaGame.queue_id.in_(queues)
    games, platforms = (await session.execute(
        select(func.count(), func.array_agg(func.distinct(MetaGame.platform))).where(in_mode)
    )).one()
    if not games:
        return empty

    wins = func.sum(cast(MetaPick.win, Integer))
    rows = (await session.execute(
        select(MetaPick.role, MetaPick.champion, MetaPick.champion_key, func.count(), wins)
        .join(MetaGame, MetaGame.match_id == MetaPick.match_id)
        .where(in_mode)
        .group_by(MetaPick.role, MetaPick.champion, MetaPick.champion_key)
    )).all()

    ban_rows = (await session.execute(
        select(func.unnest(MetaGame.bans).label("k"), func.count()).where(in_mode).group_by("k")
    )).all()
    bans = {int(k): n for k, n in ban_rows}

    per_champion: dict[str, int] = defaultdict(int)
    for _, champ, _, n, _ in rows:
        per_champion[champ] += n
    champion_roles: dict[str, list[str]] = defaultdict(list)
    for role, champ, _, n, _ in sorted(rows, key=lambda r: -r[3]):
        if n / per_champion[champ] >= role_share:
            champion_roles[champ].append(role)

    by_role: dict[str, list[dict]] = {r: [] for r in roles}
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
        "mode": mode,
        "available": True,
        "patch": patch,
        "display_patch": display_patch(patch),
        "games": games,
        "platforms": sorted(p for p in (platforms or []) if p),
        "sample_ok": games >= sample_ok,
        "min_games": min_games,
        "roles": by_role,
        "champion_roles": dict(champion_roles),
    }



async def build_stats(session: AsyncSession, *, champion_key: int, role: str | None, patch: str | None,
                      min_games: int, queues: list[int] | None = None, top: int = 5) -> dict:
    """What high-elo players really run on one champion (ranked solo, latest patch by default).

    Summoner spell pairs and full rune pages are grouped exactly (spell order ignored); items are
    counted per item (games that finished with it in the inventory), so the app can pick the
    finished boots / legendaries with its own item data. Every list is sorted by the Wilson lower
    bound of the win rate, entries below `min_games` games are dropped.
    """
    queues = list(queues if queues is not None else RANKED_QUEUES)
    patch = patch or await latest_meta_patch(session, queues)
    out = {"champion_key": champion_key, "role": role, "patch": patch, "display_patch": display_patch(patch),
           "games": 0, "wins": 0, "min_games": min_games, "spells": [], "runes": [], "items": []}
    if not patch:
        return out
    cond = (MetaGame.patch == patch) & MetaGame.queue_id.in_(queues) & (MetaPick.champion_key == champion_key)
    if role:
        cond = cond & (MetaPick.role == role)
    rows = (await session.execute(
        select(MetaPick.win, MetaPick.spells, MetaPick.perks, MetaPick.primary_style, MetaPick.sub_style,
               MetaPick.items)
        .join(MetaGame, MetaGame.match_id == MetaPick.match_id).where(cond)
    )).all()
    out["games"] = len(rows)
    out["wins"] = sum(1 for r in rows if r[0])

    def ranked(groups: dict, make) -> list[dict]:
        entries = []
        for key, (n, w) in groups.items():
            if n < min_games:
                continue
            entries.append({**make(key), "games": n, "wins": w, "win_rate": round(w / n, 4),
                            "pick_rate": round(n / max(1, len(rows)), 4), "score": round(wilson_lower_bound(w, n), 4)})
        entries.sort(key=lambda e: (e["score"], e["games"]), reverse=True)
        return entries

    spells: dict = defaultdict(lambda: [0, 0])
    runes: dict = defaultdict(lambda: [0, 0])
    items: dict = defaultdict(lambda: [0, 0])
    for win, sp, perks, primary, sub, inv in rows:
        w = 1 if win else 0
        if sp and len(sp) == 2 and all(sp):
            k = tuple(sorted(sp))
            spells[k][0] += 1
            spells[k][1] += w
        if perks and len(perks) == 9 and primary and sub:
            k = (primary, sub, tuple(perks))
            runes[k][0] += 1
            runes[k][1] += w
        for item in set(inv or []):
            items[item][0] += 1
            items[item][1] += w

    out["spells"] = ranked(spells, lambda k: {"ids": list(k)})[:top]
    out["runes"] = ranked(runes, lambda k: {"primary_style": k[0], "sub_style": k[1], "perks": list(k[2])})[:top]
    out["items"] = ranked(items, lambda k: {"id": k})
    return out
