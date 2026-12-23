"""Pre-game scouting: all 10 players, lane / jungle advice, and 3 short tactical tips.

Per-player stats and badges live in services/player_scout.py.

Inputs: the live game from Riot spectator-v5, each enemy's mastery on the
champion they locked and their ranked record, plus our collective meta
(the player's champion vs each enemy champion, and items that win there).
Tips come from Google Gemini when GEMINI_API_KEY is set. Gemini only gets
the facts we collected and must return exactly 3 tips; if it is missing,
slow or returns something unusable, the deterministic rules below are used.
"""

from dataclasses import dataclass, field
from typing import Literal

from pydantic import BaseModel
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.cache import keep, peek
from app.riot import RiotClient, RiotNotFound, StaticData
from app.services import meta
from app.services.llm import LLM, clean, short, tips_schema
from app.services.player_scout import (
    AdviceLine,
    PlayerScout,
    Seat,
    llm_advice,
    scout_lobby,
)

MAX_TIP_LEN = 140


class Tip(BaseModel):
    kind: str
    title: str
    text: str


class EnemyScout(BaseModel):
    riot_id: str | None
    champion: str
    mastery_points: int | None = None
    rank: str | None = None
    season_winrate: float | None = None
    season_games: int | None = None
    hot_streak: bool = False
    matchup_winrate: float | None = None  # player's champion vs this champion, from our meta
    matchup_games: int = 0


class ScoutingReport(BaseModel):
    champion: str
    enemies: list[EnemyScout]
    tips: list[Tip]
    source: str = "rules"  # "gemini" | "rules"
    # All 10 players (sorted TOP, JUNGLE, MIDDLE, BOTTOM, UTILITY) and lane / jungle advice.
    phase: Literal["champ_select", "loading"] = "loading"
    game_id: int | None = None
    my_team: list[PlayerScout] = []
    enemy_team: list[PlayerScout] = []
    advice: list[AdviceLine] = []
    advice_source: str = "rules"
    partial: bool = False  # Riot rate-limited us: some numbers are missing


TIP_KINDS = ["matchup", "item", "one_trick", "hot_streak", "weak_link", "objective", "vision", "tempo", "general"]

SCOUT_TASK = (
    "Zadatak: pre-game scouting sa loading ekrana. Dobijaš šampiona igrača, protivnike (šampion, mastery, rank, "
    "winrate sezone, hot streak, winrate matchupa iz naše baze) i iteme koji pobjeđuju u matchupu. "
    "Napiši tačno 3 najvažnija taktička savjeta za ovaj meč, najvažniji prvi. "
    "title do 40 znakova, text do 140 znakova, bez emojija. Kad pominješ igrača koristi samo dio imena prije '#'. "
    "Ako za neki podatak piše null, ne pominji ga."
)


def _llm_facts(champion: str, enemies: list[EnemyScout], best_items: dict[str, str]) -> dict:
    return {
        "my_champion": champion,
        "enemies": [
            {
                "player": clean(_name(e), 24),
                "champion": e.champion,
                "mastery_points": e.mastery_points,
                "rank": e.rank,
                "season_winrate_pct": round(e.season_winrate * 100) if e.season_winrate is not None else None,
                "season_games": e.season_games,
                "hot_streak": e.hot_streak,
                "my_matchup_winrate_pct": round(e.matchup_winrate * 100) if e.matchup_winrate is not None else None,
                "matchup_games": e.matchup_games,
                "best_item_vs": best_items.get(e.champion),
            }
            for e in enemies
        ],
    }


async def llm_tips(llm: LLM, champion: str, enemies: list[EnemyScout], best_items: dict[str, str]) -> list[Tip] | None:
    out = await llm.generate_json(task=SCOUT_TASK, data=_llm_facts(champion, enemies, best_items),
                                  schema=tips_schema(TIP_KINDS, 3))
    if not isinstance(out, list) or len(out) < 3:
        return None
    tips: list[Tip] = []
    for item in out[:3]:
        if not isinstance(item, dict) or not str(item.get("text", "")).strip() or not str(item.get("title", "")).strip():
            return None
        kind = item.get("kind") if item.get("kind") in TIP_KINDS else "general"
        tips.append(Tip(kind=kind, title=short(item["title"], 40), text=short(item["text"], MAX_TIP_LEN)))
    return tips


@dataclass(order=True)
class _Candidate:
    priority: float
    tip: Tip = field(compare=False)


def _short(text: str) -> str:
    return text if len(text) <= MAX_TIP_LEN else text[: MAX_TIP_LEN - 1].rstrip() + "…"


def _name(e: EnemyScout) -> str:
    return (e.riot_id or e.champion).split("#")[0]


def build_tips(champion: str, enemies: list[EnemyScout], best_items: dict[str, str]) -> list[Tip]:
    cands: list[_Candidate] = []
    for e in enemies:
        if e.matchup_winrate is not None and e.matchup_games:
            wr = e.matchup_winrate * 100
            if wr < 48:
                cands.append(_Candidate(
                    1.0 + (48 - wr) / 10,
                    Tip(kind="matchup", title=f"Težak matchup: {e.champion}",
                        text=_short(f"{champion} protiv {e.champion} ima {wr:.0f}% ({e.matchup_games} partija). "
                                    f"Igraj sigurno do prvog itema i ne troši flash prvi.")),
                ))
            elif wr > 53:
                cands.append(_Candidate(
                    0.8 + (wr - 53) / 10,
                    Tip(kind="matchup", title=f"Povoljan matchup: {e.champion}",
                        text=_short(f"{wr:.0f}% protiv {e.champion} ({e.matchup_games} partija). "
                                    f"Forsiraj rani pritisak i trejdove.")),
                ))
            if e.champion in best_items and wr < 50:
                cands.append(_Candidate(
                    0.7,
                    Tip(kind="item", title=f"Item protiv {e.champion}",
                        text=_short(f"Protiv {e.champion} najbolje prolazi {best_items[e.champion]}.")),
                ))
        if e.mastery_points and e.mastery_points >= 150_000:
            cands.append(_Candidate(
                min(e.mastery_points / 300_000, 1.5),
                Tip(kind="one_trick", title=f"{_name(e)} je main {e.champion}",
                    text=_short(f"{_name(e)} ima {e.mastery_points // 1000}k mastery na {e.champion}. "
                                f"Zna sve trikove, ne potcjenjuj ga.")),
            ))
        if e.hot_streak:
            cands.append(_Candidate(
                0.75,
                Tip(kind="hot_streak", title=f"{_name(e)} je u nizu pobjeda",
                    text=_short(f"{_name(e)} ({e.champion}) je u nizu pobjeda. Fokusiraj ga u teamfightu.")),
            ))
        if e.season_winrate is not None and (e.season_games or 0) >= 50 and e.season_winrate < 0.47:
            cands.append(_Candidate(
                0.65,
                Tip(kind="weak_link", title=f"Slaba karika: {_name(e)}",
                    text=_short(f"{_name(e)} ima {e.season_winrate * 100:.0f}% ove sezone. "
                                f"Tu je najlakši prolaz, kazni njegove greške.")),
            ))

    cands.sort(reverse=True)
    tips: list[Tip] = []
    seen_kinds_per_enemy: set[tuple[str, str]] = set()
    for c in cands:
        key = (c.tip.kind, c.tip.title)
        if key in seen_kinds_per_enemy:
            continue
        seen_kinds_per_enemy.add(key)
        tips.append(c.tip)
        if len(tips) == 3:
            break
    fallback = [
        Tip(kind="objective", title="Prvi zmaj u 5:00", text="Postavi ward na reku oko 4:00 i pomjeri se ka botu prije spawna."),
        Tip(kind="vision", title="Kontrolni ward", text="Kupi Control Ward na prvom povratku, to je najjeftinija prednost u igri."),
        Tip(kind="tempo", title="Prati junglera", text="Ako ne vidiš protivničkog junglera 30 sekundi, igraj kao da je kod tebe."),
    ]
    for f in fallback:
        if len(tips) == 3:
            break
        tips.append(f)
    return tips


async def _matchup_tips(session, static, my_champ: str, enemies: list[EnemyScout], min_games: int) -> dict[str, str]:
    """Fills matchup winrates from our meta; returns the best item against each enemy champion."""
    patch = await meta.latest_patch(session)
    matchups = {m.opponent_champion: m for m in await meta.matchup_stats(session, my_champ, patch=patch, min_games=min_games)}
    best_items: dict[str, str] = {}
    for e in enemies:
        if (m := matchups.get(e.champion)) is not None:
            e.matchup_winrate, e.matchup_games = m.winrate, m.games
            items = await meta.item_stats(session, my_champ, patch=patch, opponent=e.champion, min_games=min_games, limit=1)
            if items:
                best_items[e.champion] = static.item(items[0].item_id)
    return best_items


def _enemy_scouts(players: list[PlayerScout]) -> list[EnemyScout]:
    return [
        EnemyScout(riot_id=p.riot_id, champion=p.champion or "?", mastery_points=p.mastery_points, rank=p.rank,
                   season_winrate=p.winrate,
                   season_games=(p.wins or 0) + (p.losses or 0) if p.wins is not None else None,
                   hot_streak=p.hot_streak)
        for p in players
    ]


REPORT_TTL = 15 * 60


async def scout(
    *,
    riot: RiotClient,
    static: StaticData,
    session: AsyncSession,
    platform: str,
    puuid: str,
    min_games: int,
    llm: LLM | None = None,
    redis: Redis | None = None,
    match_count: int = 10,
    jungle_timelines: int = 4,
) -> ScoutingReport:
    """Loading screen / in game: the live game from spectator-v5, all 10 players."""
    game = await riot.active_game(platform, puuid)  # RiotNotFound -> not in game
    participants = game.get("participants", [])
    me = next((p for p in participants if p.get("puuid") == puuid), None)
    if me is None:
        raise RiotNotFound(404, "player not in this game")

    cache_key = f"scout:report:{platform}:{game.get('gameId')}:{puuid}"
    if redis is not None and (cached := await peek(redis, cache_key)):
        return ScoutingReport.model_validate_json(cached)

    my_champ = static.champion(me["championId"])
    seats = [
        Seat(team="ally" if p.get("teamId") == me.get("teamId") else "enemy", puuid=p.get("puuid") or None,
             riot_id=p.get("riotId"), champion_id=p.get("championId"),
             spells=tuple(x for x in (p.get("spell1Id"), p.get("spell2Id")) if x), is_me=p is me)
        for p in participants
    ]
    lobby = await scout_lobby(riot=riot, redis=redis or _NullRedis(), static=static, platform=platform, seats=seats,
                              match_count=match_count, jungle_timelines=jungle_timelines, llm=None)
    # Old "enemies" list keeps the client order (spectator order).
    enemy_players = [pl for seat, pl in zip(seats, lobby.in_seat_order) if seat.team == "enemy"]
    enemies = _enemy_scouts(enemy_players)
    best_items = await _matchup_tips(session, static, my_champ, enemies, min_games)

    tips = await llm_tips(llm, my_champ, enemies, best_items) if llm is not None else None
    source = "gemini" if tips else "rules"
    if not tips:
        tips = build_tips(my_champ, enemies, best_items)

    advice, advice_source = lobby.advice, lobby.advice_source
    if llm is not None:
        me_p = next((p for p in lobby.my_team if p.is_me), None)
        if ai := await llm_advice(llm, me_p, lobby.my_team, lobby.enemy_team):
            advice, advice_source = ai, "gemini"

    report = ScoutingReport(champion=my_champ, enemies=enemies, tips=tips, source=source, phase="loading",
                            game_id=game.get("gameId"), my_team=lobby.my_team, enemy_team=lobby.enemy_team,
                            advice=advice, advice_source=advice_source, partial=lobby.partial)
    if redis is not None and not lobby.partial:
        await keep(redis, cache_key, report.model_dump_json(), REPORT_TTL)
    return report


async def scout_champ_select(
    *,
    riot: RiotClient,
    redis: Redis,
    static: StaticData,
    session: AsyncSession,
    platform: str,
    seats: list[Seat],
    min_games: int,
    match_count: int = 10,
    jungle_timelines: int = 4,
) -> ScoutingReport:
    """Champion select: the seats come from the client (LCU). Enemy names are hidden in ranked, so the
    enemy team is usually champions only. Rules-based advice only (picks change every few seconds)."""
    lobby = await scout_lobby(riot=riot, redis=redis, static=static, platform=platform, seats=seats,
                              match_count=match_count, jungle_timelines=jungle_timelines, llm=None)
    me = next((p for p in lobby.my_team if p.is_me), None)
    my_champ = me.champion if me and me.champion else ""
    enemies = _enemy_scouts([p for p in lobby.enemy_team if p.champion])
    best_items = await _matchup_tips(session, static, my_champ, enemies, min_games) if my_champ else {}
    return ScoutingReport(champion=my_champ, enemies=enemies, tips=build_tips(my_champ, enemies, best_items),
                          phase="champ_select", my_team=lobby.my_team, enemy_team=lobby.enemy_team,
                          advice=lobby.advice, advice_source=lobby.advice_source, partial=lobby.partial)


class _NullRedis:
    async def get(self, key):
        return None

    async def set(self, key, value, ex=None):
        return None
