"""Pre-game scouting: who is on the enemy team, and 3 short tactical tips.

Inputs: the live game from Riot spectator-v5, each enemy's mastery on the
champion they locked and their ranked record, plus our collective meta
(the player's champion vs each enemy champion, and items that win there).
Tips come from Google Gemini when GEMINI_API_KEY is set. Gemini only gets
the facts we collected and must return exactly 3 tips; if it is missing,
slow or returns something unusable, the deterministic rules below are used.
"""

import asyncio
from dataclasses import dataclass, field

from pydantic import BaseModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.riot import RiotClient, RiotNotFound, StaticData
from app.services import meta
from app.services.llm import LLM, clean, short, tips_schema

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


def _solo_entry(entries: list[dict]) -> dict | None:
    return next((e for e in entries if e.get("queueType") == "RANKED_SOLO_5x5"), None)


async def scout(
    *,
    riot: RiotClient,
    static: StaticData,
    session: AsyncSession,
    platform: str,
    puuid: str,
    min_games: int,
    llm: LLM | None = None,
) -> ScoutingReport:
    game = await riot.active_game(platform, puuid)  # RiotNotFound -> not in game
    participants = game.get("participants", [])
    me = next((p for p in participants if p.get("puuid") == puuid), None)
    if me is None:
        raise RiotNotFound(404, "player not in this game")
    my_champ = static.champion(me["championId"])
    enemies_raw = [p for p in participants if p.get("teamId") != me.get("teamId")]

    async def one(p: dict) -> EnemyScout:
        champ = static.champion(p["championId"])
        e = EnemyScout(riot_id=p.get("riotId"), champion=champ)
        if p.get("puuid"):
            mastery, entries = await asyncio.gather(
                riot.mastery(platform, p["puuid"], p["championId"]),
                riot.league_entries(platform, p["puuid"]),
                return_exceptions=True,
            )
            if isinstance(mastery, dict):
                e.mastery_points = mastery.get("championPoints")
            if isinstance(entries, list) and (solo := _solo_entry(entries)):
                games = solo.get("wins", 0) + solo.get("losses", 0)
                e.rank = f"{solo.get('tier', '')} {solo.get('rank', '')}".strip()
                e.season_games = games
                e.season_winrate = solo["wins"] / games if games else None
                e.hot_streak = bool(solo.get("hotStreak"))
        return e

    enemies = await asyncio.gather(*(one(p) for p in enemies_raw))

    patch = await meta.latest_patch(session)
    matchups = {m.opponent_champion: m for m in await meta.matchup_stats(session, my_champ, patch=patch, min_games=min_games)}
    best_items: dict[str, str] = {}
    for e in enemies:
        if (m := matchups.get(e.champion)) is not None:
            e.matchup_winrate, e.matchup_games = m.winrate, m.games
            items = await meta.item_stats(session, my_champ, patch=patch, opponent=e.champion, min_games=min_games, limit=1)
            if items:
                best_items[e.champion] = static.item(items[0].item_id)

    enemies = list(enemies)
    tips = await llm_tips(llm, my_champ, enemies, best_items) if llm is not None else None
    if tips:
        return ScoutingReport(champion=my_champ, enemies=enemies, tips=tips, source="gemini")
    return ScoutingReport(champion=my_champ, enemies=enemies, tips=build_tips(my_champ, enemies, best_items))
