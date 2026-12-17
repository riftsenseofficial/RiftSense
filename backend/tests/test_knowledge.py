"""Knowledge layer: facts from the Challenger/GM sample, the grounding guard on Gemini
answers, the /coach/brief route and the guard inside post-game."""

from datetime import UTC, datetime

from sqlalchemy.dialects.postgresql import insert

from app.models import MetaGame, MetaPick
from app.services import knowledge
from app.services.knowledge import grounded, shrink
from tests.conftest import auth, paid_user, register
from tests.riot_fixtures import ddragon_routes
from tests.test_gemini import FakeLLM
from tests.test_postgame import EU, MATCH, match_payload, user_with

URL = "/api/v1/coach/brief"


# ---- pure helpers ---------------------------------------------------------

def test_shrink_pulls_small_samples_to_the_prior():
    assert shrink(4, 5, 0.5) < 0.6  # 4/5 is not an 80 % champion
    assert abs(shrink(550, 1000, 0.5) - 0.549) < 0.002
    assert abs(shrink(0, 0, 0.47) - 0.47) < 1e-9


def test_grounded_accepts_only_numbers_from_the_facts():
    facts = ["Ahri: 52,4 % pobjeda u 140 partija.", "Smrti: 3:05, 18:20."]
    assert grounded("Ahri dobija 52 % partija (140 mečeva).", facts)
    assert grounded("52,4 % u 140 partija", facts)
    assert grounded("Poginuo si u 18:20.", facts)
    assert grounded("Bez brojeva, samo savjet.", facts)
    assert not grounded("Ahri dobija 55 % partija.", facts)
    assert not grounded("Umro si 15 puta.", facts)


# ---- facts ----------------------------------------------------------------

async def seed(app, *, short_games=30, short_wins=20, long_games=30, long_wins=10, zed_games=24):
    """Ahri MIDDLE games: short ones (20 min, vs Lux) and long ones (40 min, the first `zed_games` vs Zed)."""
    rows = [(1200, i < short_wins, "Lux") for i in range(short_games)]
    rows += [(2400, i < long_wins, "Zed" if i < zed_games else "Lux") for i in range(long_games)]
    games, picks = [], []
    for n, (duration, win, vs) in enumerate(rows):
        mid = f"EUW1_{9000 + n}"
        games.append(dict(match_id=mid, platform="euw1", patch="16.23", queue_id=420, duration_seconds=duration,
                          bans=[], played_at=datetime(2026, 12, 10, tzinfo=UTC)))
        picks.append(dict(match_id=mid, champion="Ahri", champion_key=103, role="MIDDLE", win=win,
                          items=[3089, 2003, 3020] if n % 2 == 0 else [3089, 2003]))
        picks.append(dict(match_id=mid, champion=vs, champion_key=238 if vs == "Zed" else 99, role="MIDDLE",
                          win=not win, items=[]))
    async with app.state.sessionmaker() as s:
        await s.execute(insert(MetaGame), games)
        await s.execute(insert(MetaPick), picks)
        await s.commit()


async def test_champion_facts_measure_scaling_matchup_and_core_items(app):
    await seed(app)
    async with app.state.sessionmaker() as s:
        b = await knowledge.champion_facts(s, "Ahri", role="MIDDLE", opponent="Zed", patch="16.23", min_games=20)
    ids = [f.id for f in b.facts]
    assert b.games == 60 and b.patch == "16.23"
    assert ids[:3] == ["winrate", "scaling", "matchup"]
    scaling = next(f for f in b.facts if f.id == "scaling")
    assert "jači u kraćim partijama" in scaling.text and scaling.value > 0.03
    matchup = next(f for f in b.facts if f.id == "matchup")
    assert matchup.games == 24 and "Protiv Zed" in matchup.text and matchup.value < 0.5
    items = [f.id for f in b.facts if f.id.startswith("item:")]
    assert items[0] == "item:3089" and "item:2003" not in items  # potions are not a build
    assert "item:3020" in items  # in half the games, above the 25 % core share


async def test_small_samples_give_no_numbers(app):
    await seed(app, short_games=5, short_wins=4, long_games=3, long_wins=1, zed_games=2)
    async with app.state.sessionmaker() as s:
        b = await knowledge.champion_facts(s, "Ahri", role="MIDDLE", opponent="Zed", patch="16.23", min_games=20)
        other_patch = await knowledge.champion_facts(s, "Ahri", role="MIDDLE", patch="16.24", min_games=5)
    assert b.facts == [] and b.games == 8
    assert other_patch.patch is None and other_patch.games == 8  # falls back to every stored patch


# ---- /coach/brief ---------------------------------------------------------

async def test_brief_uses_gemini_only_when_numbers_are_grounded(client, app, http_routes):
    http_routes.update(ddragon_routes())
    await seed(app)
    app.state.settings.knowledge_min_games = 20
    uid = await paid_user(client, "basic")
    r = await client.post("/api/v1/coach/memory/mistakes", headers=auth(uid),
                          json={"text": "Trejdovao si bez wardova protiv Zed na 6.", "champion": "Ahri"})
    assert r.status_code == 201

    app.state.llm = FakeLLM({"title": "Zed je težak", "text": "Protiv Zed imaš 61 % pobjeda, igraj agresivno."})
    body = (await client.get(URL, params={"champion": "Ahri", "role": "MIDDLE", "opponent": "Zed"},
                             headers=auth(uid))).json()
    assert body["source"] == "rules"  # 61 % is invented
    assert body["personal"] == ["Trejdovao si bez wardova protiv Zed na 6."]
    assert "Protiv Zed" in body["summary"] and "Pazi:" in body["summary"]
    call = app.state.llm.calls[0]
    assert call["data"]["personal"] and all(isinstance(f, str) for f in call["data"]["facts"])

    matchup = next(f for f in body["facts"] if f["id"] == "matchup")
    wr = matchup["text"].split(": ")[1].split(" pobjeda")[0]  # e.g. "40,9 %"
    app.state.llm = FakeLLM({"title": "Zed", "text": f"Protiv Zed: {wr} u 24 partija. Ne trejduj bez wardova na 6."})
    body = (await client.get(URL, params={"champion": "Ahri", "role": "MIDDLE", "opponent": "Zed"},
                             headers=auth(uid))).json()
    assert body["source"] == "gemini" and body["summary"].startswith("Protiv Zed")


async def test_brief_without_gemini_and_without_data(client, app, http_routes):
    http_routes.update(ddragon_routes())
    app.state.llm = None
    uid = await paid_user(client, "basic")
    body = (await client.get(URL, params={"champion": "Ahri"}, headers=auth(uid))).json()
    assert body["facts"] == [] and body["summary"] is None and body["source"] == "rules"
    assert (await client.get(URL, params={"champion": "<script>"}, headers=auth(uid))).status_code == 422


async def test_brief_is_paywalled(client):
    uid = await register(client)
    assert (await client.get(URL, params={"champion": "Ahri"}, headers=auth(uid))).status_code == 402


# ---- post-game guard ------------------------------------------------------

async def test_postgame_drops_invented_numbers_per_mistake(client, http_routes, app):
    uid = await user_with(client, http_routes, "premium")
    http_routes[f"{EU}/lol/match/v5/matches/{MATCH}"] = (200, match_payload(vision=40))
    app.state.llm = FakeLLM([
        {"category": "objective", "text": "Poginuo si u 18:20 pa je pao zmaj. Prije objektiva igraj sa timom."},
        {"category": "deaths", "text": "Umro si 15 puta, to je previše."},  # 15 is invented
        {"category": "farming", "text": "40 CS na 10:00, vježbaj last hit."},
    ])
    body = (await client.post("/api/v1/coach/postgame", json={"match_id": MATCH}, headers=auth(uid))).json()
    assert body["source"] == "gemini"
    by = {m["category"]: m["text"] for m in body["mistakes"]}
    assert by["objective"].startswith("Poginuo si u 18:20")
    assert by["deaths"].startswith("Umro si 9 puta")  # the rule text, not the invented one
    assert "context" in app.state.llm.calls[0]["data"]


async def test_postgame_all_invented_falls_back_to_rules(client, http_routes, app):
    uid = await user_with(client, http_routes, "basic")
    app.state.llm = FakeLLM([
        {"category": "deaths", "text": "Umro si 99 puta."},
        {"category": "farming", "text": "Imao si 777 CS."},
        {"category": "vision", "text": "Vision 4321."},
    ])
    body = (await client.post("/api/v1/coach/postgame", json={"match_id": MATCH}, headers=auth(uid))).json()
    assert body["source"] == "rules" and len(body["mistakes"]) == 3
