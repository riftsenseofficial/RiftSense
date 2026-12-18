"""Coach knowledge v2: the macro / micro textbook, counters from the Challenger/GM sample,
counter picks only from the player's pool, and progress tracking across analysed games."""

import re
from datetime import UTC, datetime, timedelta

from app.schemas import MistakeOut
from app.services import knowledge, lessons
from app.services.lessons import CATEGORIES, LESSONS, PHASES, ROLES
from tests.conftest import auth, paid_user, register
from tests.riot_fixtures import ddragon_routes
from tests.test_knowledge import seed
from tests.test_postgame import MATCH, user_with

# ---- the textbook ---------------------------------------------------------


def test_lessons_have_no_numbers_and_valid_fields():
    ids = [les.id for les in LESSONS]
    assert len(ids) == len(set(ids)) and len(LESSONS) >= 30
    for les in LESSONS:
        # every number the Coach shows must come from our data, never from hand-written text
        assert not re.search(r"\d", les.title + les.text), les.id
        assert set(les.roles) <= set(ROLES) and set(les.categories) <= set(CATEGORIES)
        assert les.phases and set(les.phases) <= set(PHASES)
        assert les.kind in ("macro", "micro")


def test_every_mistake_has_a_lesson_for_every_role():
    for role in ROLES:
        for cat in CATEGORIES:
            les = lessons.for_mistake(cat, role)
            assert les is not None and cat in les.categories, (role, cat)
            assert not les.roles or role in les.roles


def test_pick_respects_phase_role_and_tags():
    pre = lessons.pick(phase="loading", limit=100)
    assert pre and all("loading" in les.phases for les in pre)
    assert "recall-low-hp" not in [les.id for les in pre]  # death-screen / post-game only

    sup = lessons.pick(role="UTILITY", limit=100)
    assert all(not les.roles or "UTILITY" in les.roles for les in sup)
    assert "farm-lasthit" not in [les.id for les in sup]

    late = lessons.pick(tags=["late"], phase="loading", limit=1)
    assert "late" in late[0].tags
    hard = lessons.pick(role="MIDDLE", tags=["hard_matchup"], phase="champ_select", limit=2)
    assert all("hard_matchup" in les.tags for les in hard)

    # the player's own mistake category beats tags
    first = lessons.pick(role="BOTTOM", categories=["vision"], tags=["early"], phase="loading", limit=1)[0]
    assert "vision" in first.categories


# ---- counters -------------------------------------------------------------

async def test_counters_rank_lane_opponents(app):
    await seed(app)  # Ahri MIDDLE: 24 games vs Zed (10 wins), 36 vs Lux (20 wins)
    async with app.state.sessionmaker() as s:
        c = await knowledge.counters(s, "Ahri", "MIDDLE", min_games=20)
        none = await knowledge.counters(s, "Ahri", "TOP", min_games=20)
    assert c.games == 60 and c.winrate == 0.5
    assert [m.opponent for m in c.hardest] == ["Zed"] and c.hardest[0].games == 24 and c.hardest[0].diff < 0
    assert [m.opponent for m in c.easiest] == ["Lux"] and c.easiest[0].diff > 0
    assert "Ahri protiv Zed" in c.hardest[0].text
    assert none.games == 0 and none.hardest == [] and none.winrate is None


async def test_counter_picks_only_from_the_pool(app):
    await seed(app)
    async with app.state.sessionmaker() as s:
        picks = await knowledge.pool_vs(s, "Zed", "MIDDLE", ["Syndra", "Ahri", "Ahri"], min_games=20)
        empty = await knowledge.pool_vs(s, "Zed", "MIDDLE", [], min_games=20)
        lux = await knowledge.pool_vs(s, "Ahri", "MIDDLE", ["Lux", "Zed"], min_games=20)
    assert [p.champion for p in picks] == ["Ahri", "Syndra"]  # rated first, nothing outside the pool
    assert picks[0].value is not None and picks[0].games == 24
    assert picks[1].value is None and "premalo" in picks[1].text
    assert empty == []
    assert {p.champion for p in lux} == {"Lux", "Zed"} and all(p.value for p in lux)


def test_tags_from_measured_facts():
    F = knowledge.Fact
    b = knowledge.Brief(champion="Ahri", role="MIDDLE", opponent="Zed", patch=None, games=60, facts=[
        F(id="winrate", text="", games=60, value=0.5),
        F(id="scaling", text="", games=60, value=0.08),
        F(id="matchup", text="", games=24, value=0.43),
    ])
    assert knowledge.tags(b) == ["early", "hard_matchup"]


# ---- progress -------------------------------------------------------------

def _m(match, cat, minutes):
    return MistakeOut(id=f"{match}{cat}", text="greška", category=cat, match_id=match, champion="Ahri",
                      created_at=datetime(2026, 12, 1, tzinfo=UTC) + timedelta(minutes=minutes))


def test_progress_compares_recent_with_previous_games():
    ms = []
    # 4 older games: deaths in all 4, vision in 1
    for i in range(4):
        ms.append(_m(f"OLD{i}", "deaths", i))
    ms.append(_m("OLD0", "vision", 0))
    # 4 newer games: deaths in 1, vision in 3, plus a duplicate entry in one game
    for i in range(4):
        ms.append(_m(f"NEW{i}", "vision" if i < 3 else "deaths", 100 + i))
    ms.append(_m("NEW0", "vision", 101))
    ms.append(MistakeOut(id="manual", text="bez meča", category="deaths", created_at=datetime.now(UTC)))

    p = knowledge.progress(ms, window=4)
    by = {t.category: t for t in p.categories}
    assert p.games == 8
    assert by["vision"].recent == 3 and by["vision"].previous == 1 and by["vision"].trend == "worse"
    assert by["deaths"].recent == 1 and by["deaths"].previous == 4 and by["deaths"].trend == "better"
    assert p.focus == "vision"
    assert "Vision: u 3 od zadnjih 4" in p.summary and "Napredak: Previše smrti" in p.summary


def test_progress_without_history():
    p = knowledge.progress([], window=5)
    assert p.games == 0 and p.categories == [] and p.focus is None and p.summary is None
    one = knowledge.progress([_m("A", "farming", 0)], window=5)
    assert one.categories[0].trend == "new" and "prije toga" not in one.categories[0].text


# ---- routes ---------------------------------------------------------------

async def test_routes_counters_picks_lessons_progress(client, app):
    await seed(app)
    app.state.settings.knowledge_min_games = 20
    uid = await paid_user(client, "basic")
    h = auth(uid)

    c = (await client.get("/api/v1/coach/counters", params={"champion": "Ahri", "role": "MIDDLE"}, headers=h)).json()
    assert c["hardest"][0]["opponent"] == "Zed"

    r = await client.get("/api/v1/coach/counter-picks",
                         params={"enemy": "Zed", "role": "MIDDLE", "pool": "Ahri, Syndra"}, headers=h)
    assert [p["champion"] for p in r.json()] == ["Ahri", "Syndra"]
    assert (await client.get("/api/v1/coach/counter-picks", params={"enemy": "Zed", "role": "MIDDLE"},
                             headers=h)).status_code == 422  # no pool, no suggestions

    les = (await client.get("/api/v1/coach/lessons",
                            params={"role": "JUNGLE", "category": "objective", "phase": "postgame"}, headers=h)).json()
    assert les and "objective" in les[0]["categories"]

    for i, cat in enumerate(["vision", "vision", "deaths"]):
        r = await client.post("/api/v1/coach/memory/mistakes", headers=h,
                              json={"text": f"greška {cat}", "category": cat, "match_id": f"EUW1_{i}"})
        assert r.status_code == 201
    p = (await client.get("/api/v1/coach/progress", headers=h)).json()
    assert p["games"] == 3 and p["focus"] == "vision"
    assert p["lessons"] and "vision" in p["lessons"][0]["categories"]


async def test_brief_carries_lessons(client, app, http_routes):
    http_routes.update(ddragon_routes())
    await seed(app)
    app.state.settings.knowledge_min_games = 20
    app.state.llm = None
    uid = await paid_user(client, "basic")
    await client.post("/api/v1/coach/memory/mistakes", headers=auth(uid),
                      json={"text": "Bez warda protiv Zed", "category": "vision", "champion": "Ahri"})
    body = (await client.get("/api/v1/coach/brief", params={"champion": "Ahri", "role": "MIDDLE", "opponent": "Zed"},
                             headers=auth(uid))).json()
    assert body["lessons"] and "vision" in body["lessons"][0]["categories"]
    assert all("loading" in les["phases"] for les in body["lessons"])


async def test_postgame_mistakes_get_a_lesson(client, http_routes, app):
    uid = await user_with(client, http_routes, "basic")
    app.state.llm = None
    body = (await client.post("/api/v1/coach/postgame", json={"match_id": MATCH}, headers=auth(uid))).json()
    assert body["mistakes"]
    for m in body["mistakes"]:
        assert m["lesson"] and m["category"] in m["lesson"]["categories"]


async def test_new_routes_are_paywalled(client):
    uid = await register(client)
    for path, params in [("counters", {"champion": "Ahri", "role": "MIDDLE"}), ("progress", {}), ("lessons", {}),
                         ("counter-picks", {"enemy": "Zed", "role": "MIDDLE", "pool": "Ahri"})]:
        assert (await client.get(f"/api/v1/coach/{path}", params=params, headers=auth(uid))).status_code == 402
