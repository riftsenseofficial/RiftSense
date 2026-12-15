"""Smart item scoring (v2.4.0): three layers on top of the sampled meta builds.

1. Bayesian win-rate delta. An item's raw win rate says little on its own: a champion that wins
   53 % of its games makes every item it builds look good. So the real contribution of an item
   is its win rate MINUS the champion's base win rate. Small samples are pulled towards that base
   first (Bayesian shrinkage with a Beta prior worth `prior_games` games at the base rate):

       shrunk = (wins + k * base) / (games + k)        delta = shrunk - base

   k = 600 is the empirical-Bayes value for item win rates that really differ by about 2 pp
   (k = p(1-p) / sigma^2 = 0.25 / 0.02^2): 10 wins out of 12 games (83 %) on a 50 % champion
   becomes +0.6 pp, not +33 pp; 600 / 1000 games (60 %) keeps +6.3 pp.

2. Enemy threat matrix (champion select). Every item carries tags (anti-heal, anti-tank,
   magic-resist, armor, anti-burst, mobility); the enemy team gives every tag a weight 0..1
   (AD / AP share of their damage, healers, tanks, burst, mobile divers). Items that answer the
   enemy comp get a bonus of up to `threat_scale` (4 pp of win rate by default).

3. Live adaptation (Live Client API, in the app). The enemy that holds the biggest share of the
   enemy team's gold and KDA weighs most: `live_threat_shares` turns gold / KDA / damage type of
   the 5 enemies into percentages that re-weight the same tags, so the next 2 items follow the
   enemy who is really fed right now.

Item ids are the Data Dragon ids; tags not covered by the curated table come from Data Dragon's
own item tags (SpellBlock, Armor, ArmorPenetration, MagicPenetration, NonbootsMovement).
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field

TAGS = ("anti-heal", "anti-tank", "magic-resist", "armor", "anti-burst", "mobility")

PRIOR_GAMES = 600
THREAT_SCALE = 0.04

# Curated tags of the items the generator / meta builds use most (Data Dragon ids, patch 16.x).
ITEM_TAGS: dict[int, frozenset[str]] = {
    k: frozenset(v)
    for k, v in {
        # anti-heal (Grievous Wounds)
        3033: {"anti-heal", "anti-tank"},  # Mortal Reminder
        3123: {"anti-heal"},  # Executioner's Calling
        6609: {"anti-heal"},  # Chempunk Chainsword
        3165: {"anti-heal"},  # Morellonomicon
        3916: {"anti-heal"},  # Oblivion Orb
        3075: {"anti-heal", "armor"},  # Thornmail
        3076: {"anti-heal", "armor"},  # Bramble Vest
        # anti-tank (penetration / max-health damage)
        3036: {"anti-tank"},  # Lord Dominik's Regards
        3153: {"anti-tank"},  # Blade of the Ruined King
        3071: {"anti-tank"},  # Black Cleaver
        6694: {"anti-tank"},  # Serylda's Grudge
        3135: {"anti-tank"},  # Void Staff
        3137: {"anti-tank"},  # Cryptbloom
        6653: {"anti-tank"},  # Liandry's Torment
        3302: {"anti-tank"},  # Terminus
        # anti-burst (stasis / revive / spell shield / lifeline)
        3157: {"anti-burst", "armor"},  # Zhonya's Hourglass
        3026: {"anti-burst", "armor"},  # Guardian Angel
        3102: {"anti-burst", "magic-resist"},  # Banshee's Veil
        3156: {"anti-burst", "magic-resist"},  # Maw of Malmortius
        3814: {"anti-burst"},  # Edge of Night
        6333: {"anti-burst", "armor"},  # Death's Dance
        3053: {"anti-burst"},  # Sterak's Gage
        # resists
        3047: {"armor"},  # Plated Steelcaps
        3111: {"magic-resist"},  # Mercury's Treads
        3143: {"armor"},  # Randuin's Omen
        3110: {"armor"},  # Frozen Heart
        2504: {"magic-resist"},  # Kaenic Rookern
        3065: {"magic-resist"},  # Spirit Visage
        4401: {"magic-resist"},  # Force of Nature
        # mobility (catch / escape mobile divers)
        3116: {"mobility"},  # Rylai's Crystal Scepter
        6631: {"mobility"},  # Stridebreaker
        3142: {"mobility"},  # Youmuu's Ghostblade
        3078: {"mobility"},  # Trinity Force
        3742: {"mobility", "armor"},  # Dead Man's Plate
    }.items()
}

_DD_TAGS = {
    "SpellBlock": "magic-resist",
    "Armor": "armor",
    "ArmorPenetration": "anti-tank",
    "MagicPenetration": "anti-tank",
    "NonbootsMovement": "mobility",
}


def item_tags(item_id: int, ddragon_tags: Iterable[str] = ()) -> frozenset[str]:
    """Curated tags of an item, plus the ones its Data Dragon tags imply."""
    extra = {_DD_TAGS[t] for t in ddragon_tags if t in _DD_TAGS}
    return ITEM_TAGS.get(int(item_id), frozenset()) | frozenset(extra)


# ------------------------------------------------------------------------- layer 1


def bayes_delta(wins: int, games: int, base_wr: float, prior_games: float = PRIOR_GAMES) -> tuple[float, float]:
    """(shrunk win rate, shrunk win rate - champion base win rate)."""
    base = min(1.0, max(0.0, float(base_wr)))
    if games <= 0:
        return base, 0.0
    shrunk = (wins + prior_games * base) / (games + prior_games)
    return shrunk, shrunk - base


# v2.9.0 win-rate bias correction (same as correctedEdges in src/engine/itemScore.ts).
# Every finished item looks better than the champion's base win rate (a player who completes a
# 2,000+ gold item is usually ahead already). That shared lift says nothing about which item is
# better, so the games-weighted mean delta of the legendary items is removed. Snowball items
# (stacking gold / kill items) mostly measure "already winning": their delta is 0.
# Not corrected (no data for it): gold difference at purchase time, player skill.
SNOWBALL_ITEMS = frozenset({3041, 1082, 6697})  # Mejai's Soulstealer, Dark Seal, Hubris


def corrected_edges(edges: Mapping[int, Mapping], is_legendary) -> tuple[dict[int, dict], float]:
    """edges: id -> {delta, games}. Returns (id -> {delta, games, corrected}, removed lift)."""
    total = games = 0.0
    for item_id, e in edges.items():
        if not is_legendary(int(item_id)) or int(item_id) in SNOWBALL_ITEMS or e["games"] <= 0:
            continue
        total += e["delta"] * e["games"]
        games += e["games"]
    lift = total / games if games else 0.0
    out = {}
    for item_id, e in edges.items():
        i = int(item_id)
        corrected = 0.0 if i in SNOWBALL_ITEMS else (e["delta"] - lift if is_legendary(i) else e["delta"])
        out[i] = {**e, "corrected": round(corrected, 4)}
    return out, round(lift, 4)


# ------------------------------------------------------------------------- layer 2


@dataclass
class EnemyComp:
    """What champion select knows about the enemy team (shares 0-100, counts of champions)."""

    picked: int = 0
    ad_share: float = 50.0
    ap_share: float = 50.0
    tanks: int = 0
    healers: int = 0
    burst: int = 0
    mobile: int = 0
    names: dict[str, list[str]] = field(default_factory=dict)  # tag -> enemy names it answers


def threat_weights(enemy: EnemyComp) -> dict[str, float]:
    """How much each item tag matters against this enemy team (0..1). Nothing picked = all 0."""
    if enemy.picked <= 0:
        return {t: 0.0 for t in TAGS}
    clamp = lambda x: round(min(1.0, max(0.0, x)), 4)  # noqa: E731
    return {
        "armor": clamp((enemy.ad_share - 40) / 40),  # 40 % AD = nothing special, 80 % = full weight
        "magic-resist": clamp((enemy.ap_share - 40) / 40),
        "anti-heal": clamp(enemy.healers / 2),
        "anti-tank": clamp(enemy.tanks / 2),
        "anti-burst": clamp(enemy.burst / 3),
        "mobility": clamp(enemy.mobile / 3),
    }


# ------------------------------------------------------------------------- layer 3


@dataclass
class LiveEnemy:
    champion: str
    gold: float  # value of the items they own
    kills: int = 0
    deaths: int = 0
    assists: int = 0
    ap_share: float = 50.0  # 0-100, from the champion profile
    healer: bool = False
    tank: bool = False
    burst: bool = False
    mobile: bool = False


def live_threat_shares(enemies: list[LiveEnemy]) -> list[dict]:
    """Every enemy's share of the enemy team's power: 60 % gold share + 40 % KDA share (0-100)."""
    if not enemies:
        return []
    gold_total = sum(max(0.0, e.gold) for e in enemies) or 1.0
    kda = [(e.kills + 0.5 * e.assists + 1) / (e.deaths + 1) for e in enemies]
    kda_total = sum(kda) or 1.0
    out = []
    for e, k in zip(enemies, kda, strict=True):
        share = 0.6 * max(0.0, e.gold) / gold_total + 0.4 * k / kda_total
        out.append({"champion": e.champion, "gold_share": round(100 * max(0.0, e.gold) / gold_total, 1),
                    "kda": f"{e.kills}/{e.deaths}/{e.assists}", "threat": round(100 * share, 1)})
    out.sort(key=lambda x: x["threat"], reverse=True)
    return out


def live_weights(enemies: list[LiveEnemy]) -> dict[str, float]:
    """Tag weights from the live game: each enemy counts with its share of the team's power."""
    shares = {s["champion"]: s["threat"] / 100 for s in live_threat_shares(enemies)}
    w = {t: 0.0 for t in TAGS}
    for e in enemies:
        s = shares.get(e.champion, 0.0)
        w["magic-resist"] += s * e.ap_share / 100
        w["armor"] += s * (100 - e.ap_share) / 100
        w["anti-heal"] += s if e.healer else 0.0
        w["anti-tank"] += s if e.tank else 0.0
        w["anti-burst"] += s if e.burst else 0.0
        w["mobility"] += s if e.mobile else 0.0
    # A tag carried by 1/5 of the power is "normal": scale so that ~50 % of the power is full weight.
    return {t: round(min(1.0, v * 2), 4) for t, v in w.items()}


# ------------------------------------------------------------------------- scoring


def score_items(
    items: Iterable[Mapping],
    *,
    base_wr: float,
    weights: Mapping[str, float] | None = None,
    tags_of=item_tags,
    prior_games: float = PRIOR_GAMES,
    threat_scale: float = THREAT_SCALE,
) -> list[dict]:
    """Rank meta items: Bayesian WR delta + threat bonus. `items` rows need id, games, wins."""
    weights = weights or {}
    out = []
    for it in items:
        games, wins = int(it.get("games") or 0), int(it.get("wins") or 0)
        if games <= 0:
            continue
        shrunk, delta = bayes_delta(wins, games, base_wr, prior_games)
        tags = sorted(tags_of(int(it["id"])))
        matched = sorted(((t, float(weights.get(t, 0.0))) for t in tags if weights.get(t, 0.0) > 0),
                         key=lambda x: x[1], reverse=True)
        # Strongest answer counts fully, a second one half (an item rarely answers two threats as well).
        bonus = 0.0
        if matched:
            bonus = matched[0][1] + (0.5 * matched[1][1] if len(matched) > 1 else 0.0)
            bonus = min(1.0, bonus) * threat_scale
        out.append({
            "id": int(it["id"]),
            "games": games,
            "wins": wins,
            "win_rate": round(wins / games, 4),
            "shrunk_win_rate": round(shrunk, 4),
            "delta": round(delta, 4),
            "threat_bonus": round(bonus, 4),
            "tags": tags,
            "answers": [t for t, _ in matched],
            "score": round(delta + bonus, 4),
        })
    out.sort(key=lambda r: (r["score"], r["games"]), reverse=True)
    return out


def explain(row: Mapping, weights: Mapping[str, float]) -> str:
    """'+1.8 pp WR vs base (Bayes, 2,340 games) · answers anti-heal 100 %' — percentages only."""
    parts = [f"{row['delta'] * 100:+.1f} pp WR vs base (Bayes, {row['games']:,} games)"]
    for t in row.get("answers", [])[:2]:
        parts.append(f"answers {t} {round(weights.get(t, 0) * 100)} %")
    return " · ".join(parts)
