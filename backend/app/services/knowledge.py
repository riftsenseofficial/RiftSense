"""RiftSense knowledge layer: verified facts that feed the Coach and the LLM.

The idea ("RiftSense mozak"): our own data decides WHAT the Coach says, Gemini only decides
HOW to say it. Every number the Coach shows comes from a fact built here, and every Gemini
answer goes through `grounded()` before anyone sees it: a number that isn't in the facts
means the answer is thrown away and the rule text is used.

Sources (all already collected, nothing new is fetched from Riot here):
  - meta_games / meta_picks: Challenger + Grandmaster ranked solo games sampled by
    meta_collector (champion, role, win, items, game length). Opponent = the pick of the
    other team in the same role of the same game (in ranked the two have opposite results).
  - the player's own memory in Qdrant (their past mistakes on this champion): retrieval,
    the "R" of RAG, scoped to that one player by PlayerMemory.

Every win rate is pulled towards a prior (Bayes shrinkage) so 4 wins out of 5 games never
looks like an 80 % champion, and every fact carries its sample size.

These facts are for champ select, loading screen and post-game. Riot's rules forbid
in-game notifications that draw conclusions or announce power spikes, so nothing here is
meant to be pushed during a game.
"""

from __future__ import annotations

import math
import re
from collections.abc import Iterable

from pydantic import BaseModel
from sqlalchemy import Integer, and_, case, cast, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.models import MetaGame, MetaPick
from app.riot import StaticData
from app.services import game_modes, regions
from app.services.game_modes import Mode
from app.services.regions import Scope
from app.services.lessons import Lesson
from app.services.llm import LINE_SCHEMA, LLM, short

RANKED = 420
PRIOR_GAMES = 20.0  # pseudo-games of the prior in every shrunk win rate
MIN_GAMES = 20  # below this the champion (or matchup, or bucket) gets no fact
EARLY_END = 25 * 60
LATE_START = 32 * 60
SCALING_GAP = 0.03  # 3 pp between short and long games = "jak early" / "jak late"
CORE_SHARE = 0.25  # an item counts as core when at least this share of the games end with it
VS_ITEM_SHARE = 0.20  # an item bought in at least this share of the games against one opponent ...
VS_ITEM_GAP = 0.10  # ... and at least this much more often than in the champion's games overall
# Trinkets, wards, potions, elixirs and similar non-build slots.
NON_BUILD = frozenset({2003, 2031, 2033, 2055, 2138, 2139, 2140, 3340, 3363, 3364, 3330, 3513})


class Fact(BaseModel):
    id: str  # winrate | scaling | matchup | item:<id>
    text: str  # ready to show, every number already formatted
    games: int
    value: float | None = None


class Brief(BaseModel):
    champion: str
    role: str | None
    opponent: str | None
    patch: str | None  # None = every stored patch (last 30 days)
    games: int
    facts: list[Fact]
    mode: str = "summoners_rift"  # services.game_modes id
    scope: Scope | None = None  # which servers the numbers come from (own server, its region, all)
    note: str | None = None  # why there are no numbers, when there are none
    personal: list[str] = []  # the player's own past mistakes on this champion
    recurring: list[str] = []  # mistakes that came back in the last games in a row on this champion
    lessons: list[Lesson] = []  # macro / micro lessons picked for this champion, matchup and the player's mistakes
    summary: str | None = None
    source: str = "rules"  # "gemini" | "rules"


def shrink(wins: int, games: int, prior: float, k: float = PRIOR_GAMES) -> float:
    return (wins + k * prior) / (games + k) if games + k > 0 else prior


def pct(v: float) -> str:
    return f"{v * 100:.1f}".replace(".", ",") + " %"


def pp(v: float) -> str:
    sign = "+" if v >= 0 else "−"
    return f"{sign}{abs(v) * 100:.1f}".replace(".", ",") + " pp"


# ---- grounding ------------------------------------------------------------

_NUM = re.compile(r"\d+(?:[.,]\d+)?")


def numbers(text: str) -> list[float]:
    return [float(m.replace(",", ".")) for m in _NUM.findall(str(text))]


def grounded(text: str, sources: Iterable[str]) -> bool:
    """True when every number in `text` also appears in `sources` (rounding allowed).

    "52 %" is fine for a fact that says "52,4 %"; "55 %" is not. Times like "18:20" are
    checked as 18 and 20. This is the guard that keeps Gemini from inventing statistics.
    """
    allowed = [n for s in sources for n in numbers(s)]
    for n in numbers(text):
        ok = any(
            abs(n - a) <= 0.051 or (n == int(n) and (n == round(a) or n == math.floor(a)))
            for a in allowed
        )
        if not ok:
            return False
    return True


# ---- facts from the sampled high-elo games --------------------------------

def _base(queues: Iterable[int] = (RANKED,), platforms: list[str] | None = None) -> list:
    """Mode and server conditions shared by every query: the queues of the mode, and the servers
    of the scope (None = every server)."""
    conds = [MetaGame.queue_id.in_(list(queues))]
    if platforms:
        conds.append(MetaGame.platform.in_(platforms))
    return conds


def _scope(champion: str, role: str | None, patch: str | None, *, queues: Iterable[int] = (RANKED,),
           platforms: list[str] | None = None) -> list:
    conds = _base(queues, platforms) + [MetaPick.champion == champion]
    if role:
        conds.append(MetaPick.role == role)
    if patch:
        conds.append(MetaGame.patch == patch)
    return conds


def sample_name(mode: Mode) -> str:
    return "Challenger/GM uzorku" if mode.is_rift else f"{mode.name} partijama Challenger/GM igrača"


def _no_stats_note(mode: Mode) -> str:
    return f"Za {mode.name} još nema statistike u RiftSense bazi."


async def _totals(session: AsyncSession, conds: list) -> tuple[int, int]:
    g, w = (await session.execute(
        select(func.count(), func.coalesce(func.sum(cast(MetaPick.win, Integer)), 0))
        .select_from(MetaPick).join(MetaGame, MetaGame.match_id == MetaPick.match_id).where(*conds)
    )).one()
    return int(g), int(w)


async def champion_facts(session: AsyncSession, champion: str, *, role: str | None = None,
                         opponent: str | None = None, patch: str | None = None,
                         static: StaticData | None = None, min_games: int = MIN_GAMES,
                         mode: Mode = game_modes.SUMMONERS_RIFT, platform: str | None = None) -> Brief:
    """Facts about one champion (optionally in one role and against one lane opponent) in one mode.

    Scope: the player's server first, then its region, then every server; inside each scope the
    given patch when it has enough games, otherwise every stored patch. Modes without roles
    (ARAM, Arena, URF) have no role, lane opponent or matchup facts.
    """
    if not mode.roles:
        role, opponent = None, None
    ladder = regions.ladder(platform)
    brief = Brief(champion=champion, role=role, opponent=opponent, patch=patch, games=0, facts=[], mode=mode.id,
                  scope=ladder[-1])
    if not mode.stats_queues:
        brief.note = _no_stats_note(mode)
        return brief
    queues = mode.stats_queues
    chosen = None
    for idx, sc in enumerate(ladder):
        for p in dict.fromkeys([patch, None]):
            games, wins = await _totals(session, _scope(champion, role, p, queues=queues, platforms=sc.platforms))
            if games >= min_games:
                chosen = (idx, sc, p, games, wins)
                break
        if chosen:
            break
    if chosen is None:
        # Too few games everywhere: report the widest count, no numbers.
        brief.patch = None
        brief.games = games
        return brief
    idx, sc, patch, games, wins = chosen
    brief.scope, brief.patch, brief.games = sc, patch, games
    conds = _scope(champion, role, patch, queues=queues, platforms=sc.platforms)
    wr = shrink(wins, games, 0.5)
    where = f" ({role})" if role else ""
    brief.facts.append(Fact(id="winrate", games=games, value=round(wr, 4),
                            text=f"{champion}{where} u {sample_name(mode)}{regions.where(sc)}: "
                                 f"{pct(wr)} pobjeda u {games} partija."))

    # Short vs long games: measured early/late strength instead of a hand-written "scaling".
    bucket = case((MetaGame.duration_seconds < EARLY_END, "early"),
                  (MetaGame.duration_seconds > LATE_START, "late"), else_="mid")
    rows = (await session.execute(
        select(bucket, func.count(), func.sum(cast(MetaPick.win, Integer)))
        .select_from(MetaPick).join(MetaGame, MetaGame.match_id == MetaPick.match_id)
        .where(*conds).group_by(bucket)
    )).all()
    by = {b: (int(g), int(w)) for b, g, w in rows}
    e, lt = by.get("early", (0, 0)), by.get("late", (0, 0))
    if e[0] >= min_games and lt[0] >= min_games:
        ew, lw = shrink(e[1], e[0], wr), shrink(lt[1], lt[0], wr)
        gap = ew - lw
        label = "jači u kraćim partijama" if gap >= SCALING_GAP else "jači u dugim partijama" if gap <= -SCALING_GAP else "ravnomjeran"
        brief.facts.append(Fact(
            id="scaling", games=e[0] + lt[0], value=round(gap, 4),
            text=f"{champion} je {label}: {pct(ew)} do 25 min ({e[0]} partija), {pct(lw)} poslije 32 min ({lt[0]} partija).",
        ))

    opp = aliased(MetaPick)
    mg = 0
    vs_conds = conds
    if opponent:
        # A single matchup needs many more games than the champion: widen the scope for it alone
        # (and say so) before giving up.
        for msc in ladder[idx:]:
            vs_conds = conds if msc is sc else _scope(champion, role, None, queues=queues, platforms=msc.platforms)
            mg, mw = (await session.execute(
                select(func.count(), func.coalesce(func.sum(cast(MetaPick.win, Integer)), 0))
                .select_from(MetaPick).join(MetaGame, MetaGame.match_id == MetaPick.match_id)
                .join(opp, and_(opp.match_id == MetaPick.match_id, opp.role == MetaPick.role,
                                opp.win != MetaPick.win, opp.champion == opponent))
                .where(*vs_conds)
            )).one()
            mg, mw = int(mg), int(mw)
            if mg >= min_games:
                break
        if mg >= min_games:
            mwr = shrink(mw, mg, wr)
            wider = regions.where(msc) if msc is not sc else ""
            brief.facts.append(Fact(id="matchup", games=mg, value=round(mwr, 4),
                                    text=f"Protiv {opponent}{wider}: {pct(mwr)} pobjeda u {mg} partija ({pp(mwr - wr)} u odnosu na prosjek šampiona)."))
        else:
            vs_conds = conds
            brief.facts.append(Fact(id="matchup", games=mg,
                                    text=f"Protiv {opponent} ima samo {mg} partija u uzorku, premalo za ocjenu."))

    # Core items: what most of these games end with, and how those games went.
    item = func.unnest(MetaPick.items).label("item")
    sub = (select(item, MetaPick.win).select_from(MetaPick)
           .join(MetaGame, MetaGame.match_id == MetaPick.match_id).where(*conds).subquery())
    rows = (await session.execute(
        select(sub.c.item, func.count(), func.sum(cast(sub.c.win, Integer)))
        .group_by(sub.c.item).order_by(func.count().desc())
    )).all()
    rows = [(int(i), int(g), int(w)) for i, g, w in rows if int(i) not in NON_BUILD]
    core = [(i, g, w) for i, g, w in rows if g >= CORE_SHARE * games][:3]
    for i, g, w in core:
        name = static.item(i) if static else f"item {i}"
        if mode.id == "arena":
            # Riot: "Products cannot display win rates for Augments or Arena Mode items."
            brief.facts.append(Fact(id=f"item:{i}", games=g, text=f"{name}: u {round(100 * g / games)} % partija."))
            continue
        iwr = shrink(w, g, wr)
        brief.facts.append(Fact(id=f"item:{i}", games=g, value=round(iwr, 4),
                                text=f"{name}: u {round(100 * g / games)} % partija, {pct(iwr)} pobjeda."))

    # Build against this opponent: items bought clearly more often in these lane matchups.
    if opponent and mg >= min_games:
        share = {i: g / games for i, g, _ in rows}
        vs_sub = (select(func.unnest(MetaPick.items).label("item")).select_from(MetaPick)
                  .join(MetaGame, MetaGame.match_id == MetaPick.match_id)
                  .join(opp, and_(opp.match_id == MetaPick.match_id, opp.role == MetaPick.role,
                                  opp.win != MetaPick.win, opp.champion == opponent))
                  .where(*vs_conds).subquery())
        vs_rows = (await session.execute(
            select(vs_sub.c.item, func.count()).group_by(vs_sub.c.item).order_by(func.count().desc())
        )).all()
        extra = []
        for i, g in vs_rows:
            i, g = int(i), int(g)
            vs_share = g / mg
            if i in NON_BUILD or vs_share < VS_ITEM_SHARE or vs_share < share.get(i, 0) + VS_ITEM_GAP:
                continue
            extra.append((i, vs_share))
        for i, vs_share in extra[:2]:
            name = static.item(i) if static else f"item {i}"
            brief.facts.append(Fact(
                id=f"vs_item:{i}", games=mg, value=round(vs_share, 4),
                text=f"Protiv {opponent} se češće kupuje {name}: u {round(100 * vs_share)} % partija "
                     f"(inače u {round(100 * share.get(i, 0))} %).",
            ))
    return brief


# ---- the brief the Coach shows before / after a game ----------------------

BRIEF_TASK = (
    "Zadatak: kratak brief prije meča. Dobijaš 'facts' (statistika iz Challenger/GM partija) i 'personal' "
    "(greške koje je igrač ranije pravio na ovom šampionu). Napiši naslov do 40 znakova i tekst do 280 znakova: "
    "šta je najvažnije za ovaj meč. Koristi samo brojeve koji piše u 'facts', bez novih brojeva i procjena. "
    "Ako postoji 'recurring' (greška koja se ponavlja više mečeva zaredom), podsjeti na nju; inače, ako postoji "
    "'personal', jedna rečenica neka podsjeti na tu grešku. Ako postoji 'lessons', možeš u jednoj "
    "rečenici prenijeti savjet iz prve lekcije. Bez emojija."
)


def rules_summary(brief: Brief) -> str | None:
    if not brief.facts:
        return None
    pick = [f for f in brief.facts if f.id in ("matchup", "scaling")] or brief.facts[:1]
    text = " ".join(f.text for f in pick[:2])
    if brief.recurring:
        text += f" Pazi: {brief.recurring[0]}"
    elif brief.personal:
        text += f" Pazi: {brief.personal[0]}"
    return short(text, 300)


async def summarise(llm: LLM | None, brief: Brief, *, timeout: float | None = None) -> Brief:
    """Adds a short summary: Gemini's wording when it passes `grounded`, otherwise the rule text."""
    fallback = rules_summary(brief)
    if llm is None or not brief.facts:
        return brief.model_copy(update={"summary": fallback, "source": "rules"})
    data = {"champion": brief.champion, "role": brief.role, "opponent": brief.opponent,
            "facts": [f.text for f in brief.facts], "personal": brief.personal, "recurring": brief.recurring,
            "lessons": [f"{les.title}: {les.text}" for les in brief.lessons[:2]]}
    out = await llm.generate_json(task=BRIEF_TASK, data=data, schema=LINE_SCHEMA, timeout=timeout)
    text = str(out.get("text", "")).strip() if isinstance(out, dict) else ""
    sources = [f.text for f in brief.facts] + brief.personal + brief.recurring + [les.text for les in brief.lessons]
    if text and grounded(text, sources) and grounded(str(out.get("title", "")), sources):
        return brief.model_copy(update={"summary": short(text, 300), "source": "gemini"})
    return brief.model_copy(update={"summary": fallback, "source": "rules"})


# ---- counters: lane matchups from the sampled high-elo games ---------------

class Matchup(BaseModel):
    opponent: str
    games: int
    value: float  # shrunk win rate of the champion against this opponent
    diff: float  # value minus the champion's own (shrunk) win rate
    text: str


class Counters(BaseModel):
    champion: str
    role: str
    games: int
    winrate: float | None
    scope: Scope | None = None
    hardest: list[Matchup] = []  # opponents the champion loses to most
    easiest: list[Matchup] = []


class PoolPick(BaseModel):
    champion: str
    games: int  # games of this champion against the enemy in the sample
    value: float | None = None  # None = too few games to rate
    text: str
    scope: Scope | None = None


def _vs_query(conds, platforms: list[str] | None = None):
    opp = aliased(MetaPick)
    return (select(MetaPick.champion, opp.champion, func.count(), func.coalesce(func.sum(cast(MetaPick.win, Integer)), 0))
            .select_from(MetaPick).join(MetaGame, MetaGame.match_id == MetaPick.match_id)
            .join(opp, and_(opp.match_id == MetaPick.match_id, opp.role == MetaPick.role, opp.win != MetaPick.win))
            .where(*_base((RANKED,), platforms), *conds(opp))
            .group_by(MetaPick.champion, opp.champion))


async def counters(session: AsyncSession, champion: str, role: str, *, min_games: int = MIN_GAMES,
                   limit: int = 3, platform: str | None = None) -> Counters:
    """The lane opponents this champion does worst and best against (every stored patch:
    one patch rarely has enough games per matchup). Summoner's Rift ranked only (lanes).
    Scope: the player's server, else its region, else every server: the first one where the
    champion has enough games."""
    ladder = regions.ladder(platform)
    for sc in ladder:
        games, wins = await _totals(session, _scope(champion, role, None, platforms=sc.platforms))
        if games >= min_games:
            break
    out = Counters(champion=champion, role=role, games=games, winrate=None, scope=sc)
    if games < min_games:
        return out
    wr = shrink(wins, games, 0.5)
    out.winrate = round(wr, 4)
    rows = (await session.execute(
        _vs_query(lambda opp: [MetaPick.champion == champion, MetaPick.role == role], sc.platforms)
    )).all()
    ms = []
    for _, opponent, g, w in rows:
        g, w = int(g), int(w)
        if g < min_games:
            continue
        v = shrink(w, g, wr)
        ms.append(Matchup(opponent=opponent, games=g, value=round(v, 4), diff=round(v - wr, 4),
                          text=f"{champion} protiv {opponent}: {pct(v)} pobjeda u {g} partija ({pp(v - wr)})."))
    ms.sort(key=lambda m: m.diff)
    out.hardest = [m for m in ms if m.diff < 0][:limit]
    out.easiest = [m for m in reversed(ms) if m.diff > 0][:limit]
    return out


async def pool_vs(session: AsyncSession, enemy: str, role: str, pool: list[str], *,
                  min_games: int = MIN_GAMES, platform: str | None = None) -> list[PoolPick]:
    """Rates ONLY the player's own champions against one lane opponent. Never adds a champion
    from outside the pool: an empty pool gives an empty answer. Every champion is rated in the
    narrowest scope (server, region, all servers) where its matchup has enough games."""
    pool = list(dict.fromkeys(c for c in pool if c and c != enemy))
    if not pool:
        return []
    ladder = regions.ladder(platform)
    found: dict[str, tuple] = {}  # champion -> (games, wins, own win rate, scope)
    last: dict[str, int] = {}
    for sc in ladder:
        todo = [c for c in pool if c not in found]
        if not todo:
            break
        own = {}
        for champ, g, w in (await session.execute(
            select(MetaPick.champion, func.count(), func.coalesce(func.sum(cast(MetaPick.win, Integer)), 0))
            .select_from(MetaPick).join(MetaGame, MetaGame.match_id == MetaPick.match_id)
            .where(*_base((RANKED,), sc.platforms), MetaPick.role == role, MetaPick.champion.in_(todo))
            .group_by(MetaPick.champion)
        )).all():
            own[champ] = shrink(int(w), int(g), 0.5)
        vs = {champ: (int(g), int(w)) for champ, _, g, w in (await session.execute(
            _vs_query(lambda opp: [MetaPick.role == role, MetaPick.champion.in_(todo), opp.champion == enemy],
                      sc.platforms)
        )).all()}
        for champ in todo:
            g, w = vs.get(champ, (0, 0))
            last[champ] = g
            if g >= min_games:
                found[champ] = (g, w, own.get(champ, 0.5), sc)
    rated, unrated = [], []
    for champ in pool:
        if champ in found:
            g, w, base, sc = found[champ]
            v = shrink(w, g, base)
            rated.append(PoolPick(champion=champ, games=g, value=round(v, 4), scope=sc,
                                  text=f"{champ} protiv {enemy}{regions.where(sc)}: {pct(v)} pobjeda u {g} partija."))
        else:
            g = last.get(champ, 0)
            unrated.append(PoolPick(champion=champ, games=g,
                                    text=f"{champ} protiv {enemy}: premalo partija u uzorku ({g}) za ocjenu."))
    rated.sort(key=lambda p: p.value or 0, reverse=True)
    return rated + unrated


def tags(brief: Brief) -> list[str]:
    """Measured tags for picking lessons: early / late from scaling, hard / easy matchup."""
    out = []
    by = {f.id: f for f in brief.facts}
    s, m, w = by.get("scaling"), by.get("matchup"), by.get("winrate")
    if s and s.value is not None and abs(s.value) >= SCALING_GAP:
        out.append("early" if s.value > 0 else "late")
    if m and m.value is not None and w and w.value is not None:
        if m.value - w.value <= -0.02:
            out.append("hard_matchup")
        elif m.value - w.value >= 0.02:
            out.append("easy_matchup")
    return out


# ---- progress: the player's own mistakes across their last games ---------

CATEGORY_NAMES = {"deaths": "Previše smrti", "objective": "Smrt prije objektiva", "farming": "Farma",
                  "vision": "Vision", "build": "Build"}


class CategoryTrend(BaseModel):
    category: str
    name: str
    recent: int  # games with this mistake among the last `window` analysed games
    previous: int  # the same among the `window` games before those
    trend: str  # better | worse | same | new (no earlier games to compare)
    text: str


class Progress(BaseModel):
    games: int  # analysed games found in memory
    window: int
    categories: list[CategoryTrend] = []
    focus: str | None = None  # the category to work on next
    lessons: list[Lesson] = []  # filled by the route from `focus` and the other recurring categories
    summary: str | None = None


def _games(mistakes: Iterable, played: Iterable[tuple[str, object]] = ()) -> list[tuple]:
    """Analysed games newest first, each (time, {categories}). `played` = (match_id, played_at) of
    every analysed game (match_summaries): a game where post-game found nothing still counts, as a
    clean game, so a fixed habit shows up as fixed."""
    games: dict[str, tuple] = {}
    for mid, at in played:
        games[mid] = (at, set())
    known = set(games)
    for m in mistakes:
        if not m.match_id:
            continue
        first, cats = games.get(m.match_id, (m.created_at, set()))
        cats.add(m.category)
        games[m.match_id] = (first if m.match_id in known else min(first, m.created_at), cats)
    return sorted(games.values(), key=lambda g: _ts(g[0]), reverse=True)


def _ts(at) -> float:
    try:
        return at.timestamp()
    except AttributeError:
        return 0.0


def progress(mistakes: Iterable, *, window: int = 5, played: Iterable[tuple[str, object]] = ()) -> Progress:
    """Compares the last `window` analysed games with the `window` before them, per mistake
    category. Counts games, not mistakes, so one bad game can't dominate."""
    order = _games(mistakes, list(played))
    recent, previous = order[:window], order[window:2 * window]
    out = Progress(games=len(order), window=window)
    if not recent:
        return out
    cats = list(dict.fromkeys(c for _, cs in recent + previous for c in sorted(cs)))
    for c in cats:
        r = sum(c in cs for _, cs in recent)
        p = sum(c in cs for _, cs in previous)
        if not previous:
            trend = "new"
        else:
            rr, pr = r / len(recent), p / len(previous)
            trend = "better" if rr < pr - 1e-9 else "worse" if rr > pr + 1e-9 else "same"
        name = CATEGORY_NAMES.get(c, c)
        text = f"{name}: u {r} od zadnjih {len(recent)} analiziranih mečeva"
        if previous:
            text += f" (prije toga u {p} od {len(previous)})"
        out.categories.append(CategoryTrend(category=c, name=name, recent=r, previous=p, trend=trend, text=text + "."))
    out.categories.sort(key=lambda t: (-t.recent, t.previous - t.recent))
    worst = [t for t in out.categories if t.recent > 0]
    out.focus = worst[0].category if worst else None
    better = [t for t in out.categories if t.trend == "better"]
    parts = []
    if worst:
        parts.append(f"Najčešća greška: {worst[0].text}")
    if better:
        parts.append(f"Napredak: {better[0].text}")
    out.summary = " ".join(parts) or None
    return out


# ---- tracking: the same mistake from game to game, per champion ------------

class CategoryTrack(BaseModel):
    category: str
    name: str
    streak: int  # the last games in a row (newest first) that had this mistake
    recent: int
    previous: int
    trend: str  # better | worse | same | new
    fixed: bool  # it was there before and not once in the recent games
    text: str


class ChampionTrack(BaseModel):
    champion: str
    games: int
    categories: list[CategoryTrack] = []
    summary: str | None = None


def track(mistakes: Iterable, *, played: Iterable[tuple[str, str | None, object]] = (), window: int = 3,
          limit: int = 10) -> list[ChampionTrack]:
    """Per champion (one mode, filtered by the caller): which mistake keeps coming back from game to
    game, which one stopped. `played` = (match_id, champion, played_at) of every analysed game.
    Champions with the most analysed games first."""
    played = list(played)
    mistakes = list(mistakes)
    champs = list(dict.fromkeys([c for _, c, _ in played if c] + [m.champion for m in mistakes if m.champion]))
    out = []
    for champ in champs:
        mine = [m for m in mistakes if m.champion == champ]
        games = _games(mine, [(mid, at) for mid, c, at in played if c == champ])
        if not games:
            continue
        res = progress(mine, window=window, played=[(mid, at) for mid, c, at in played if c == champ])
        ct = ChampionTrack(champion=champ, games=len(games))
        for t in res.categories:
            streak = 0
            for _, cats in games:
                if t.category not in cats:
                    break
                streak += 1
            fixed = t.previous > 0 and t.recent == 0
            if streak >= 2:
                text = f"{champ}: {t.name.lower()} u {streak} zadnja meča zaredom."
            elif fixed:
                text = f"{champ}: {t.name.lower()} nije se ponovilo u zadnjih {min(window, len(games))} meča."
            else:
                text = f"{champ}: {t.text}"
            ct.categories.append(CategoryTrack(category=t.category, name=t.name, streak=streak, recent=t.recent,
                                               previous=t.previous, trend=t.trend, fixed=fixed, text=text))
        ct.categories.sort(key=lambda c: (-c.streak, -c.recent, c.fixed))
        rep = [c for c in ct.categories if c.streak >= 2]
        fix = [c for c in ct.categories if c.fixed]
        ct.summary = " ".join(x.text for x in (rep[:1] + fix[:1])) or None
        out.append(ct)
    out.sort(key=lambda c: -c.games)
    return out[:limit]


# ---- matchup setup: runes, summoner spells and items against one lane opponent ----

OPTION_SHARE_GAP = 0.10  # "more than usual": at least this much more often than in all the champion's games


class Option(BaseModel):
    kind: str  # rune | spells | item
    ids: list[int]
    name: str
    games: int  # games against this opponent with this choice
    share: float  # of the games against this opponent
    usual_share: float  # of all the champion's games in the role
    winrate: float | None = None  # shrunk towards the champion's win rate in this matchup; None = too few games
    more_than_usual: bool = False
    text: str


class MatchupSetup(BaseModel):
    champion: str
    opponent: str
    role: str
    games: int  # games of the champion against this opponent in the sample
    winrate: float | None = None
    diff: float | None = None  # winrate minus the champion's own win rate in the role
    scope: Scope | None = None
    runes: list[Option] = []
    spells: list[Option] = []
    items: list[Option] = []
    lessons: list[Lesson] = []  # hand-written lessons for this opponent's type and the matchup (no numbers)
    note: str | None = None


def _option_rows(rows, key) -> dict[tuple, tuple[int, int]]:
    out: dict[tuple, list[int]] = {}
    for r in rows:
        for k in key(r):
            g = out.setdefault(k, [0, 0])
            g[0] += 1
            g[1] += 1 if r.win else 0
    return {k: (g, w) for k, (g, w) in out.items()}


def _options(kind: str, vs: dict, base: dict, mg: int, games: int, mwr: float, min_option: int, name, opponent: str,
             limit: int) -> list[Option]:
    out = []
    for ids, (g, w) in sorted(vs.items(), key=lambda kv: -kv[1][0]):
        share = g / mg
        usual = base.get(ids, (0, 0))[0] / games if games else 0.0
        if g < min_option and not (share >= usual + OPTION_SHARE_GAP and g >= 2):
            continue
        wr = shrink(w, g, mwr) if g >= min_option else None
        more = share >= usual + OPTION_SHARE_GAP
        text = f"{name(ids)} protiv {opponent}: u {round(100 * share)} % partija (inače {round(100 * usual)} %)"
        text += f", {pct(wr)} pobjeda u {g} partija." if wr is not None else "."
        out.append(Option(kind=kind, ids=list(ids), name=name(ids), games=g, share=round(share, 4),
                          usual_share=round(usual, 4), winrate=round(wr, 4) if wr is not None else None,
                          more_than_usual=more, text=text))
        if len(out) >= limit:
            break
    return out


async def matchup_setup(session: AsyncSession, champion: str, role: str, opponent: str, *,
                        static: StaticData | None = None, min_games: int = MIN_GAMES,
                        platform: str | None = None, limit: int = 3) -> MatchupSetup:
    """What the Challenger/GM sample runs against this lane opponent: keystone + secondary tree,
    summoner spells and items, each with how often it is taken here compared with the champion's
    games in general. Every number is counted from meta_picks; nothing is written by hand.
    Scope: the narrowest of server, region, every server where the matchup has enough games
    (every stored patch: one patch rarely has enough games of one matchup)."""
    out = MatchupSetup(champion=champion, opponent=opponent, role=role, games=0)
    opp = aliased(MetaPick)
    ladder = regions.ladder(platform)
    chosen = None
    for sc in ladder:
        conds = _scope(champion, role, None, platforms=sc.platforms)
        vs_rows = (await session.execute(
            select(MetaPick.perks, MetaPick.sub_style, MetaPick.spells, MetaPick.items, MetaPick.win)
            .select_from(MetaPick).join(MetaGame, MetaGame.match_id == MetaPick.match_id)
            .join(opp, and_(opp.match_id == MetaPick.match_id, opp.role == MetaPick.role,
                            opp.win != MetaPick.win, opp.champion == opponent))
            .where(*conds)
        )).all()
        out.games, out.scope = len(vs_rows), sc
        if len(vs_rows) >= min_games:
            chosen = (sc, conds, vs_rows)
            break
    if chosen is None:
        out.note = f"Protiv {opponent} ima samo {out.games} partija u uzorku, premalo za rune, spellove i iteme."
        return out
    sc, conds, vs_rows = chosen
    base_rows = (await session.execute(
        select(MetaPick.perks, MetaPick.sub_style, MetaPick.spells, MetaPick.items, MetaPick.win)
        .select_from(MetaPick).join(MetaGame, MetaGame.match_id == MetaPick.match_id).where(*conds)
    )).all()
    games, mg = len(base_rows), len(vs_rows)
    wr = shrink(sum(r.win for r in base_rows), games, 0.5)
    mwr = shrink(sum(r.win for r in vs_rows), mg, wr)
    out.winrate, out.diff = round(mwr, 4), round(mwr - wr, 4)
    min_option = max(5, min_games // 4)

    def rune_key(r):
        return [(r.perks[0], r.sub_style)] if r.perks and r.sub_style else []

    def spell_key(r):
        return [tuple(sorted(s for s in r.spells if s))] if r.spells and all(r.spells) else []

    def item_key(r):
        return [(i,) for i in dict.fromkeys(r.items or []) if i and i not in NON_BUILD]

    def rune_name(ids):
        return f"{static.rune(ids[0])} + {static.rune(ids[1])}" if static else f"runa {ids[0]} + stablo {ids[1]}"

    def spell_name(ids):
        return " + ".join(static.spell(i) if static else f"spell {i}" for i in ids)

    def item_name(ids):
        return static.item(ids[0]) if static else f"item {ids[0]}"

    out.runes = _options("rune", _option_rows(vs_rows, rune_key), _option_rows(base_rows, rune_key), mg, games, mwr,
                         min_option, rune_name, opponent, limit)
    out.spells = _options("spells", _option_rows(vs_rows, spell_key), _option_rows(base_rows, spell_key), mg, games,
                          mwr, min_option, spell_name, opponent, limit)
    items = _options("item", _option_rows(vs_rows, item_key), _option_rows(base_rows, item_key), mg, games, mwr,
                     min_option, item_name, opponent, limit + 3)
    # Counter items (bought more than usual here) first, then the most common ones.
    items.sort(key=lambda o: (not o.more_than_usual, -o.games))
    out.items = items[:limit + 1]
    if not (out.runes or out.spells or out.items):
        out.note = f"Protiv {opponent} nijedan izbor nema dovoljno partija za ocjenu."
    return out
