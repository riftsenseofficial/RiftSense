"""Phase 1 of the smarter Coach: it knows which mode is played (no dragon talk in ARAM) and its
statistics are per server, widened to the region and then to every server when a server has
too few games."""

from datetime import UTC, datetime

from sqlalchemy.dialects.postgresql import insert

from app.models import MetaGame, MetaPick, SubscriptionTier
from app.services import game_modes, knowledge, lessons, regions
from app.services.game_modes import detect, fits, off_mode
from app.services.live_coach import CoachSettings, LiveCoachSession, LivePlayer, LiveSnapshot
from tests.conftest import auth, paid_user
from tests.riot_fixtures import ddragon_routes
from tests.test_gemini import FakeLLM
from tests.test_postgame import EU, MATCH, match_payload, user_with

ARAM = game_modes.MODES["aram"]
ARENA = game_modes.MODES["arena"]
RIFT = game_modes.SUMMONERS_RIFT


# ---- detecting the mode ----------------------------------------------------------------------

def test_detect_from_queue_live_client_mode_and_map():
    assert detect(queue_id=420) is RIFT and detect(queue_id=490) is RIFT and detect(queue_id=480) is RIFT
    assert detect(queue_id=450) is ARAM
    assert detect(queue_id=2400).id == "aram_mayhem"
    assert detect(queue_id=1700) is ARENA and detect(queue_id=1710) is ARENA
    assert detect(queue_id=1900).id == "urf"
    assert detect(queue_id=1100).id == "tft"
    assert detect(game_mode="CLASSIC") is RIFT and detect(game_mode="aram") is ARAM
    assert detect(game_mode="CHERRY") is ARENA and detect(game_mode="TFT").id == "tft"
    assert detect(map_id=12) is ARAM and detect(map_id=30) is ARENA
    # queue id wins over the rest; nothing known = None, detect_or falls back to the Rift
    assert detect(queue_id=450, game_mode="CLASSIC") is ARAM
    assert detect(queue_id=123456, game_mode="SOMETHING_NEW") is None
    assert game_modes.detect_or(game_mode="SOMETHING_NEW") is RIFT


def test_off_mode_words_in_both_languages():
    assert off_mode("Zmaj za 30s.", ARAM) == {"dragon"}
    assert off_mode("Dragon spawns at 5:00", ARAM) == {"dragon"}
    assert off_mode("Baron je gore", ARAM) == {"baron"}
    assert "wards" in off_mode("Kupi Control Ward na povratku.", ARAM)
    assert "farming" in off_mode("Farma 5,1 CS/min, cilj je 7,0.", ARAM)
    assert "recall" in off_mode("Imaš 1500 golda, vrati se u bazu.", ARAM)
    assert fits("Ruši tornjeve dok su protivnici mrtvi, minioni idu ispred.", ARAM)
    assert fits("Health relic vraća zdravlje.", ARAM)
    assert off_mode("Ruši toranj", ARENA) == {"towers"}
    for text in ("Zmaj za 30s.", "Kupi Control Ward.", "Farma 5 CS/min.", "Baron je gore", "gank mid"):
        assert fits(text, RIFT)


def test_missing_lists_what_the_mode_does_not_have():
    names = game_modes.missing(ARAM)
    assert "zmaj" in names and "Baron" in names and "tornjevi" not in names
    assert game_modes.missing(RIFT) == []


# ---- lessons ---------------------------------------------------------------------------------

def test_every_lesson_fits_the_modes_it_is_written_for():
    for les in lessons.LESSONS:
        assert les.modes and all(game_modes.get(m) for m in les.modes), les.id
        for m in les.modes:
            assert fits(f"{les.title} {les.text}", game_modes.get(m)), (les.id, m)


def test_lessons_follow_the_mode():
    aram = lessons.pick(mode="aram", limit=50)
    assert aram and all("aram" in les.modes for les in aram)
    assert not any(les.id.startswith("ward") for les in aram)
    assert lessons.for_mistake("vision", mode="aram") is None
    assert lessons.for_mistake("deaths", mode="aram").id.startswith("aram-")
    assert all("summoners_rift" in les.modes for les in lessons.pick(limit=100))  # default stays the Rift


# ---- live coach ------------------------------------------------------------------------------

def dead(n, respawn=30):
    return [LivePlayer(champion=f"E{i}", is_dead=i < n, respawn_timer=respawn if i < n else 0) for i in range(5)]


def kinds(out):
    return [o["card"]["kind"] for o in out if o["type"] == "card"]


def snap(t, **kw):
    return LiveSnapshot(game_time=t, champion="Ahri", **kw)


async def test_live_rift_still_calls_objectives():
    s = LiveCoachSession(SubscriptionTier.premium, CoachSettings())
    out = kinds(await s.handle(snap(330, enemies=dead(2), game_mode="CLASSIC")))
    assert "numbers_dragon" in out


async def test_live_aram_never_talks_about_dragon_baron_or_recall():
    s = LiveCoachSession(SubscriptionTier.premium, CoachSettings())
    seen = []
    for t in (270, 330, 1150, 1500):
        seen += kinds(await s.handle(snap(t, enemies=dead(3), current_gold=3000, health_pct=0.4, game_mode="ARAM")))
    assert not any(k.startswith(("numbers_", "dragon", "baron", "back")) for k in seen), seen
    assert kinds(await s.handle(snap(1600, health_pct=0.1, map_id=12))) == ["low_hp"]  # facts about you still work


async def test_live_tft_and_arena_by_queue():
    tft = LiveCoachSession(SubscriptionTier.premium, CoachSettings())
    assert await tft.handle(snap(400, health_pct=0.1, game_mode="TFT")) == []
    arena = LiveCoachSession(SubscriptionTier.premium, CoachSettings())
    out = kinds(await arena.handle(snap(330, enemies=dead(2), current_gold=3000, health_pct=0.1, queue_id=1700)))
    assert out == ["low_hp"]


async def test_old_app_without_mode_keeps_rift_behaviour():
    s = LiveCoachSession(SubscriptionTier.premium, CoachSettings())
    assert "numbers_dragon" in kinds(await s.handle(snap(330, enemies=dead(2))))


class FakeMemory:
    def __init__(self, hits):
        self.hits = hits
        self.calls = []

    async def search(self, query, *, limit=5, champion=None, mode=None):
        self.calls.append(mode)
        return [h for h in self.hits if (h.mode or "summoners_rift") == mode][:limit] if mode else self.hits[:limit]


def _mistake(text, mode=None):
    from app.schemas import MistakeOut
    return MistakeOut(id="1", created_at=datetime.now(UTC), text=text, category="objective", champion="Ahri",
                      mode=mode, score=0.9)


async def test_live_memory_reminder_only_from_the_same_mode():
    mem = FakeMemory([_mistake("Poginuo si prije zmaja.")])  # an old Rift mistake (no mode saved)
    s = LiveCoachSession(SubscriptionTier.premium, CoachSettings(), memory=mem)
    out = await s.handle(snap(60, game_mode="ARAM"))
    assert kinds(out) == [] and mem.calls == ["aram"]
    # even a same-mode mistake is dropped when its text is about something the mode doesn't have
    mem = FakeMemory([_mistake("Vision je bio slab, kupi ward.", mode="aram")])
    s = LiveCoachSession(SubscriptionTier.premium, CoachSettings(), memory=mem)
    assert kinds(await s.handle(snap(60, game_mode="ARAM"))) == []
    mem = FakeMemory([_mistake("Ušao si prvi u borbu i poginuo.", mode="aram")])
    s = LiveCoachSession(SubscriptionTier.premium, CoachSettings(), memory=mem)
    assert kinds(await s.handle(snap(60, game_mode="ARAM"))) == ["memory:start"]


async def test_live_question_answer_about_dragon_in_aram_is_dropped():
    llm = FakeLLM({"heard": "šta sad", "answer": "Zmaj je za 30 sekundi."})
    s = LiveCoachSession(SubscriptionTier.premium, CoachSettings(), llm=llm)
    await s.handle(snap(400, game_mode="ARAM"))
    out = await s.ask(text="šta sad", now=100.0)
    assert out["source"] == "rules" and "Zmaj" not in out["text"]
    data = llm.calls[0]["data"]
    assert data["mode"] == "ARAM" and "zmaj" in data["not_in_mode"]


# ---- statistics per server with fallback ----------------------------------------------------

async def seed_servers(app, *, euw=5, eun=30, na=25, queue=420, role="MIDDLE", vs="Zed"):
    """Ahri games on three servers; Ahri wins every EUNE game and loses every NA game."""
    games, picks = [], []
    n = 0
    for plat, count, win in (("euw1", euw, True), ("eun1", eun, True), ("na1", na, False)):
        for _ in range(count):
            n += 1
            mid = f"{plat.upper()}_{queue}{n:05d}"
            games.append(dict(match_id=mid, platform=plat, patch="16.23", queue_id=queue, duration_seconds=1700,
                              bans=[], played_at=datetime.now(UTC)))
            picks.append(dict(match_id=mid, champion="Ahri", champion_key=103, role=role, win=win, items=[3089]))
            picks.append(dict(match_id=mid, champion=vs, champion_key=238, role=role, win=not win, items=[]))
    async with app.state.sessionmaker() as s:
        await s.execute(insert(MetaGame), games)
        await s.execute(insert(MetaPick), picks)
        await s.commit()


def test_ladder_goes_server_region_everything():
    lad = regions.ladder("EUW1")
    assert [sc.level for sc in lad] == ["platform", "region", "global"]
    assert lad[0].platforms == ["euw1"] and lad[0].label == "EUW"
    assert "eun1" in lad[1].platforms and "na1" not in lad[1].platforms and lad[1].label == "Evropa"
    assert lad[2].platforms is None
    assert [sc.level for sc in regions.ladder(None)] == ["global"]
    assert [sc.level for sc in regions.ladder("xx9")] == ["global"]


async def test_facts_use_own_server_then_region_then_all(app):
    await seed_servers(app)
    async with app.state.sessionmaker() as s:
        na = await knowledge.champion_facts(s, "Ahri", role="MIDDLE", platform="na1", min_games=20)
        euw = await knowledge.champion_facts(s, "Ahri", role="MIDDLE", platform="euw1", min_games=20)
        kr = await knowledge.champion_facts(s, "Ahri", role="MIDDLE", platform="kr", min_games=20)
        none = await knowledge.champion_facts(s, "Ahri", role="MIDDLE", min_games=20)
    # NA has its own 25 games (all lost): its own number, not Europe's
    assert na.scope.level == "platform" and na.games == 25 and na.facts[0].value < 0.5
    assert " na NA" in na.facts[0].text
    # EUW has 5 games: falls back to Europe (EUW + EUNE = 35), and says so
    assert euw.scope.level == "region" and euw.games == 35 and "regiji Evropa" in euw.facts[0].text
    assert euw.facts[0].value > 0.5
    # KR and Japan have nothing: every server
    assert kr.scope.level == "global" and kr.games == 60 and "svi serveri" in kr.facts[0].text
    assert none.scope.level == "global" and none.games == 60


async def test_matchup_widens_on_its_own(app):
    await seed_servers(app, euw=0, eun=30, na=0, vs="Zed")
    async with app.state.sessionmaker() as s:
        b = await knowledge.champion_facts(s, "Ahri", role="MIDDLE", opponent="Zed", platform="eun1", min_games=20)
    m = next(f for f in b.facts if f.id == "matchup")
    assert b.scope.level == "platform" and m.games == 30 and "regiji" not in m.text


async def test_counters_and_pool_follow_the_server(app):
    await seed_servers(app)
    async with app.state.sessionmaker() as s:
        na = await knowledge.counters(s, "Ahri", "MIDDLE", platform="na1", min_games=20)
        picks = await knowledge.pool_vs(s, "Zed", "MIDDLE", ["Ahri"], platform="euw1", min_games=20)
    assert na.scope.level == "platform" and na.games == 25 and na.hardest[0].opponent == "Zed"
    assert picks[0].scope.level == "region" and "regiji Evropa" in picks[0].text


async def test_aram_has_its_own_statistics_and_no_lane(app):
    await seed_servers(app, euw=25, eun=0, na=0, queue=450, role="ALL", vs="Lux")
    await seed_servers(app, euw=40, eun=0, na=0, queue=420)  # Rift games must not leak into ARAM
    async with app.state.sessionmaker() as s:
        b = await knowledge.champion_facts(s, "Ahri", role="MIDDLE", opponent="Zed", platform="euw1",
                                           min_games=20, mode=ARAM)
        tft = await knowledge.champion_facts(s, "Ahri", min_games=20, mode=game_modes.MODES["tft"])
    assert b.mode == "aram" and b.role is None and b.opponent is None and b.games == 25
    assert "ARAM" in b.facts[0].text and not any(f.id == "matchup" for f in b.facts)
    assert tft.facts == [] and "Teamfight Tactics" in tft.note


# ---- routes ----------------------------------------------------------------------------------

async def test_brief_route_per_server_and_mode(client, app, http_routes):
    http_routes.update(ddragon_routes())
    app.state.llm = None
    app.state.settings.knowledge_min_games = 20
    await seed_servers(app)
    await seed_servers(app, euw=25, eun=0, na=0, queue=450, role="ALL", vs="Lux")
    uid = await paid_user(client, "basic")  # account server: euw1 (default)
    url = "/api/v1/coach/brief"

    body = (await client.get(url, params={"champion": "Ahri", "role": "MIDDLE"}, headers=auth(uid))).json()
    assert body["scope"]["level"] == "region" and body["scope"]["platform"] == "euw1"
    body = (await client.get(url, params={"champion": "Ahri", "role": "MIDDLE", "platform": "NA1"},
                             headers=auth(uid))).json()
    assert body["scope"]["level"] == "platform" and body["games"] == 25

    body = (await client.get(url, params={"champion": "Ahri", "role": "MIDDLE", "opponent": "Zed", "queue_id": 450},
                             headers=auth(uid))).json()
    assert body["mode"] == "aram" and body["role"] is None and body["scope"]["level"] == "platform"
    assert all("aram" in les["modes"] for les in body["lessons"])

    for bad in ({"platform": "xx9"}, {"mode": "dota"}, {"queue_id": 123456}):
        r = await client.get(url, params={"champion": "Ahri", **bad}, headers=auth(uid))
        assert r.status_code == 422, bad


async def test_arena_brief_shows_no_item_win_rates(client, app, http_routes):
    """Riot does not allow win rates of Arena items on any product."""
    http_routes.update(ddragon_routes())
    app.state.llm = None
    app.state.settings.knowledge_min_games = 20
    await seed_servers(app, euw=25, eun=0, na=0, queue=1700, role="ALL", vs="Lux")
    uid = await paid_user(client, "basic")
    body = (await client.get("/api/v1/coach/brief", params={"champion": "Ahri", "mode": "arena"}, headers=auth(uid))).json()
    items = [f for f in body["facts"] if f["id"].startswith("item:")]
    assert items and all(f["value"] is None and "pobjeda" not in f["text"] for f in items)


async def test_lessons_route_by_mode(client):
    uid = await paid_user(client, "basic")
    body = (await client.get("/api/v1/coach/lessons", params={"mode": "arena", "limit": 50}, headers=auth(uid))).json()
    assert body and all(les["modes"] == ["arena"] for les in body)


async def test_ask_about_aram_does_not_get_rift_lessons(client, app):
    app.state.llm = None
    uid = await paid_user(client, "basic")
    body = (await client.post("/api/v1/coach/ask", json={"question": "kako da igram kad smo u minusu", "mode": "aram"},
                              headers=auth(uid))).json()
    assert body["lessons"] == [] and "ARAM" in body["answer"] and body["confident"] is False
    body = (await client.post("/api/v1/coach/ask", json={"question": "how to play", "queue_id": 1700, "lang": "en"},
                              headers=auth(uid))).json()
    assert "Arena" in body["answer"] and body["lang"] == "en"


async def test_progress_counts_one_mode_at_a_time(client):
    uid = await paid_user(client, "basic")
    for i, mode in enumerate(["aram", "aram", None]):
        r = await client.post("/api/v1/coach/memory/mistakes", headers=auth(uid),
                              json={"text": f"Greška {i}", "category": "deaths", "match_id": f"M{i}", "mode": mode})
        assert r.status_code == 201
    rift = (await client.get("/api/v1/coach/progress", headers=auth(uid))).json()
    aram = (await client.get("/api/v1/coach/progress", params={"mode": "aram"}, headers=auth(uid))).json()
    assert rift["games"] == 1 and aram["games"] == 2
    assert all("aram" in les["modes"] for les in aram["lessons"])


async def test_coverage_shows_games_per_server_and_mode(client, app):
    await seed_servers(app)
    await seed_servers(app, euw=25, eun=0, na=0, queue=450, role="ALL", vs="Lux")
    uid = await paid_user(client, "basic")
    body = (await client.get("/api/v1/coach/coverage", headers=auth(uid))).json()
    rows = {(r["platform"], r["mode"]): r["games"] for r in body["rows"]}
    assert rows[("euw1", "summoners_rift")] == 5 and rows[("euw1", "aram")] == 25
    assert rows[("na1", "summoners_rift")] == 25 and body["collecting"]


# ---- post-game -------------------------------------------------------------------------------

async def test_postgame_after_aram_has_no_rift_mistakes(client, http_routes, app):
    uid = await user_with(client, http_routes, "premium")
    payload = match_payload(cs=20, vision=0, deaths=12)
    payload["info"]["queueId"] = 450
    payload["info"]["mapId"] = 12
    for p in payload["info"]["participants"]:
        p["teamPosition"] = ""
    http_routes[f"{EU}/lol/match/v5/matches/{MATCH}"] = (200, payload)
    body = (await client.post("/api/v1/coach/postgame", json={"match_id": MATCH}, headers=auth(uid))).json()
    assert body["mode"] == "aram"
    # no farm / vision / objective advice, and no deaths call against Rift default benchmarks
    assert body["mistakes"] == []


async def test_postgame_rift_unchanged_and_memory_keeps_mode(client, http_routes, app):
    uid = await user_with(client, http_routes, "premium")
    body = (await client.post("/api/v1/coach/postgame", json={"match_id": MATCH}, headers=auth(uid))).json()
    assert body["mode"] == "summoners_rift" and body["mistakes"]
    saved = (await client.get("/api/v1/coach/memory/mistakes", headers=auth(uid))).json()
    assert saved and all(m["mode"] == "summoners_rift" for m in saved)
