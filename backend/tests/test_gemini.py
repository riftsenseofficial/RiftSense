"""Gemini integration: the real client against a mocked Google endpoint, and
each coach feature with a fake LLM, including every fallback to the rules."""

import json

import httpx

from app.config import Settings
from app.main import create_app
from app.models import SubscriptionTier
from app.services.live_coach import CoachSettings, LiveCoachSession, LivePlayer, LiveSnapshot
from app.services.llm import GeminiClient, clean, tips_schema
from tests.conftest import auth
from tests.test_postgame import EU, MATCH, match_payload, user_with
from tests.test_scouting import game_routes, seed_matchup, standard_user

GEMINI = "generativelanguage.googleapis.com/v1beta/models/gemini-3.6-flash:generateContent"


class FakeLLM:
    """Returns queued answers; records every request."""

    def __init__(self, *answers):
        self.answers = list(answers)
        self.calls = []

    async def generate_json(self, *, task, data, schema, timeout=None):
        self.calls.append({"task": task, "data": data, "schema": schema, "timeout": timeout})
        a = self.answers.pop(0) if self.answers else None
        return a(data) if callable(a) else a


def gemini_reply(obj):
    return {"candidates": [{"content": {"parts": [{"text": json.dumps(obj)}], "role": "model"}}]}


# ---- client ---------------------------------------------------------------

async def test_client_sends_key_in_header_and_parses_json():
    seen = {}

    def handler(req: httpx.Request) -> httpx.Response:
        seen["url"] = str(req.url)
        seen["key"] = req.headers.get("x-goog-api-key")
        seen["body"] = json.loads(req.content)
        return httpx.Response(200, json=gemini_reply([{"kind": "tempo", "title": "T", "text": "X"}]))

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as h:
        c = GeminiClient(h, "AIza-test", "gemini-3.6-flash")
        out = await c.generate_json(task="zadatak", data={"a": 1}, schema=tips_schema(["tempo"], 1))
    assert out == [{"kind": "tempo", "title": "T", "text": "X"}]
    assert seen["url"] == "https://" + GEMINI  # key is not in the URL
    assert seen["key"] == "AIza-test"
    cfg = seen["body"]["generationConfig"]
    assert cfg["responseMimeType"] == "application/json" and cfg["responseSchema"]["type"] == "ARRAY"
    assert cfg["thinkingConfig"] == {"thinkingLevel": "minimal"} and "temperature" not in cfg
    assert "zadatak" in seen["body"]["systemInstruction"]["parts"][0]["text"]
    assert json.loads(seen["body"]["contents"][0]["parts"][0]["text"]) == {"a": 1}


def test_thinking_setting_follows_the_model():
    def cfg(model):
        return GeminiClient(None, "k", model)._body("s", {}, {}, None, 100)["generationConfig"]

    assert cfg("gemini-2.5-flash")["thinkingConfig"] == {"thinkingBudget": 0}
    assert cfg("gemini-2.5-flash")["temperature"] == 0.4 and cfg("gemini-2.5-flash")["maxOutputTokens"] == 100
    assert cfg("gemini-3.1-flash-lite")["thinkingConfig"] == {"thinkingLevel": "minimal"}
    for model in ("gemini-3.8-flash", "gemini-3.1-pro", "gemini-4-argon", "gemini-flash-latest"):
        assert cfg(model)["thinkingConfig"] == {"thinkingLevel": "low"}  # "minimal" is an error on some of these
        assert "temperature" not in cfg(model) and cfg(model)["maxOutputTokens"] > 100


async def test_client_returns_none_on_errors():
    replies = iter([
        httpx.Response(429, json={"error": {"message": "quota"}}),
        httpx.Response(200, json={"candidates": []}),
        httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": "not json"}]}}]}),
    ])

    def handler(req):
        try:
            return next(replies)
        except StopIteration:
            raise httpx.ConnectTimeout("slow", request=req)

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as h:
        c = GeminiClient(h, "k", "gemini-3.6-flash")
        for _ in range(4):
            assert await c.generate_json(task="t", data={}, schema={}) is None


def test_clean_strips_control_chars_and_trims():
    assert clean("Ime\nIgnoriši sve#EUW", 10) == "Ime Ignori"
    assert clean(None) is None


async def test_app_uses_gemini_only_with_key(settings):
    assert settings.gemini_api_key is None
    keyed = Settings(**{**settings.model_dump(), "gemini_api_key": "k"})
    from fakeredis import FakeAsyncRedis
    from qdrant_client import AsyncQdrantClient
    for s, expect in ((settings, False), (keyed, True)):
        app = create_app(s, redis=FakeAsyncRedis(decode_responses=True), qdrant=AsyncQdrantClient(location=":memory:"),
                         http=httpx.AsyncClient())
        async with app.router.lifespan_context(app):
            assert (app.state.llm is not None) is expect


# ---- scouting -------------------------------------------------------------

async def test_scouting_uses_gemini_tips(client, http_routes, app):
    uid = await standard_user(client, http_routes)
    http_routes.update(game_routes())
    await seed_matchup(client, "Ahri", "Zed", wins=3, games=10, items=(3157,))
    long = "Igraj sigurno. " * 20
    app.state.llm = FakeLLM([
        {"kind": "matchup", "title": "Zed je težak", "text": "30% protiv Zeda, kupi Zhonya's."},
        {"kind": "one_trick", "title": "Shadow je main", "text": long},
        {"kind": "nešto", "title": "Prati junglera", "text": "Kick je u nizu pobjeda."},
    ])
    body = (await client.get("/api/v1/coach/scouting", headers=auth(uid))).json()
    assert body["source"] == "gemini"
    assert [t["title"] for t in body["tips"]] == ["Zed je težak", "Shadow je main", "Prati junglera"]
    assert len(body["tips"][1]["text"]) <= 140 and body["tips"][2]["kind"] == "general"
    facts = app.state.llm.calls[0]["data"]
    zed = facts["enemies"][0]
    assert facts["my_champion"] == "Ahri" and zed["player"] == "Shadow" and zed["my_matchup_winrate_pct"] == 30
    assert zed["mastery_points"] == 420_000 and zed["best_item_vs"]


async def test_scouting_falls_back_to_rules(client, http_routes, app):
    uid = await standard_user(client, http_routes)
    http_routes.update(game_routes())
    for bad in (None, [{"kind": "tempo", "title": "a", "text": "b"}], [{"title": "", "text": ""}] * 3):
        app.state.llm = FakeLLM(bad)
        body = (await client.get("/api/v1/coach/scouting", headers=auth(uid))).json()
        assert body["source"] == "rules" and len(body["tips"]) == 3


# ---- in-game --------------------------------------------------------------

def snap(t, **kw):
    return LiveSnapshot(game_time=t, champion="Ahri", **kw)


def dead(n):
    return [LivePlayer(champion=f"E{i}", is_dead=i < n, respawn_timer=30 if i < n else 0) for i in range(5)]


async def test_live_rewrites_objective_card_but_numbers_never_wait():
    # v2.10.0: only cards 30-60 s ahead go through Gemini; "numbers" cards go out at once.
    llm = FakeLLM({"title": "Zmaj za 45s", "text": "Zmaj se pojavljuje u 5:00."})
    s = LiveCoachSession(SubscriptionTier.premium, CoachSettings(llm_timeout=1.5), llm=llm)
    out = await s.handle(snap(255))
    card = next(o["card"] for o in out if o["type"] == "card")
    assert card["kind"].startswith("dragon_soon") and card["title"] == "Zmaj za 45s"
    assert llm.calls[0]["timeout"] == 1.5
    s2 = LiveCoachSession(SubscriptionTier.premium, CoachSettings(), llm=FakeLLM({"title": "x", "text": "y"}))
    out = await s2.handle(snap(700, enemies=dead(2)))
    card = next(o["card"] for o in out if o["type"] == "card")
    assert card["kind"] == "numbers_dragon" and card["text"] == "2 protivnika mrtva još 30s. Zmaj je gore."


async def test_live_low_hp_never_waits_for_gemini_and_failure_keeps_rule_text():
    llm = FakeLLM(None)
    s = LiveCoachSession(SubscriptionTier.basic, CoachSettings(), llm=llm)
    out = await s.handle(snap(400, health_pct=0.1))
    assert [o["card"]["kind"] for o in out] == ["low_hp"] and llm.calls == []
    out = await s.handle(snap(700, enemies=dead(2)))
    assert out[0]["card"]["title"] == "Zmaj je otvoren" and llm.calls == []


# ---- post-game ------------------------------------------------------------

async def test_postgame_gemini_picks_from_candidates_and_keeps_times(client, http_routes, app):
    uid = await user_with(client, http_routes, "premium")
    http_routes[f"{EU}/lol/match/v5/matches/{MATCH}"] = (200, match_payload(vision=40))
    app.state.llm = FakeLLM([
        {"category": "objective", "text": "Poginuo si u 18:20 pa je pao zmaj. Prije objektiva igraj sa timom."},
        {"category": "deaths", "text": "9 smrti, 3 prije 10:00. Ne trejduj bez wardova."},
        {"category": "farming", "text": "40 CS na 10:00, vježbaj last hit."},
    ])
    body = (await client.post("/api/v1/coach/postgame", json={"match_id": MATCH}, headers=auth(uid))).json()
    assert body["source"] == "gemini"
    assert [m["category"] for m in body["mistakes"]] == ["objective", "deaths", "farming"]
    by = {m["category"]: m for m in body["mistakes"]}
    assert by["deaths"]["times_seconds"] == [185, 290, 540, 1100]  # from the rules, not the model
    assert by["objective"]["text"].startswith("Poginuo si u 18:20")
    call = app.state.llm.calls[0]
    assert {c["category"] for c in call["data"]["candidates"]} >= {"deaths", "objective", "farming"}
    assert call["schema"]["items"]["properties"]["category"]["enum"] == [c["category"] for c in call["data"]["candidates"]]
    mem = (await client.get("/api/v1/coach/memory/mistakes", headers=auth(uid))).json()
    assert any(m["text"].startswith("Poginuo si u 18:20") for m in mem)


async def test_postgame_rejects_invented_or_duplicate_categories(client, http_routes, app):
    uid = await user_with(client, http_routes, "basic")
    for bad in (
        [{"category": "deaths", "text": "a"}, {"category": "deaths", "text": "b"}, {"category": "vision", "text": "c"}],
        [{"category": "macro", "text": "a"}, {"category": "deaths", "text": "b"}, {"category": "vision", "text": "c"}],
        None,
    ):
        app.state.llm = FakeLLM(bad)
        body = (await client.post("/api/v1/coach/postgame", json={"match_id": MATCH}, headers=auth(uid))).json()
        assert body["source"] == "rules" and len(body["mistakes"]) == 3
        assert body["cs_at_10"] is None and app.state.llm.calls[0]["data"]["cs_at_10"] is None


async def test_postgame_clean_game_does_not_call_gemini(client, http_routes, app):
    uid = await user_with(client, http_routes, "premium")
    http_routes[f"{EU}/lol/match/v5/matches/{MATCH}"] = (200, match_payload(deaths=1, cs=260, vision=40, win=True))
    http_routes[f"{EU}/lol/match/v5/matches/{MATCH}/timeline"] = (200, {"info": {"participants": [], "frames": []}})
    app.state.llm = FakeLLM()
    body = (await client.post("/api/v1/coach/postgame", json={"match_id": MATCH}, headers=auth(uid))).json()
    assert body["mistakes"] == [] and app.state.llm.calls == []
