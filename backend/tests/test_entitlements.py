"""What every package includes, and that the server keeps to it."""

import asyncio
import uuid

import pytest
from starlette.routing import WebSocketRoute

from app.config import Settings
from app.entitlements import FEATURES, OWN_DATA, ROUTES, TIERS, Entitlements, route_feature
from app.models import SubscriptionTier
from app.services.llm import Completion
from app.services.llm_gateway import LLMGateway

from .conftest import auth, paid_user, register, set_tier

COACH = "/api/v1/coach"
E_URL = "/api/v1/entitlements"


def all_routes(routes):
    for r in routes:
        if hasattr(r, "original_router"):
            yield from all_routes(r.original_router.routes)
        elif hasattr(r, "path"):
            yield r


def coach_routes(app):
    for r in all_routes(app.routes):
        if r.path.startswith(COACH + "/"):
            path = r.path.replace("{champion}", "Ahri").replace("{lesson_id}", "LAN-08").replace("{drill_id}", "Q01")
            for m in (["WS"] if isinstance(r, WebSocketRoute) else sorted(set(r.methods) - {"HEAD"})):
                yield m, path


def test_every_coach_route_is_mapped_on_purpose(app):
    found = list(coach_routes(app))
    assert len(found) > 25
    for _, path in found:
        assert any(path == p or path.startswith(p + "/") for p in ROUTES), f"{path} is not in app/entitlements.py"


async def test_every_route_refuses_the_packages_that_lack_it(client, app):
    app.state.settings.coach_requests_per_minute = 0
    users = {t: await register(client) for t in TIERS}
    for t in TIERS[1:]:
        await set_tier(client, users[t], t.value)
    for method, path in coach_routes(app):
        if method == "WS" or (method, path) in OWN_DATA:
            continue
        need = app.state.entitlements.required(route_feature(path))
        for t in TIERS:
            r = await client.request(method, path, headers=auth(users[t]), json={} if method != "GET" else None)
            if t == SubscriptionTier.free:
                assert r.status_code == 402, (method, path)
            elif TIERS.index(t) < TIERS.index(need):
                assert r.status_code == 403 and r.json()["detail"] == {"detail": "upgrade_required", "required": need.value, "tier": t.value}, (method, path)
            else:
                assert r.status_code not in (401, 402, 403, 429), (method, path, t, r.text)


def test_longest_prefix_wins_and_an_unknown_route_is_paid():
    assert route_feature(f"{COACH}/knowledge/recommend") == "training_plans"
    assert route_feature(f"{COACH}/knowledge/lessons/X") == "coach_library"
    assert route_feature(f"{COACH}/voicemail") == route_feature(COACH) == "coach_library"
    assert not Entitlements().allows(route_feature(f"{COACH}/something-new"), SubscriptionTier.free)


def test_a_higher_package_never_has_less():
    e = Entitlements(voice=lambda: Settings(_env_file=None).voice_limits)
    for k in FEATURES:
        got = [e.limit(k, t) if FEATURES[k].unit else int(e.allows(k, t)) for t in TIERS]
        assert got == sorted(got), k
    free = {k for k in FEATURES if e.allows(k, SubscriptionTier.free)}
    assert free == {"match_statistics", "match_history", "champion_guides", "tft_guides", "basic_postgame", "simulator"}
    assert e.required("voice_coach") == SubscriptionTier.premium and e.required("cloud_storage") is None


@pytest.mark.parametrize("bad", [{"nope": {"basic": True}}, {"simulator": {"gold": True}}, {"simulator": {"basic": 5}}, {"ai_text_analysis": {"basic": True}},
                                 {"ai_text_analysis": {"basic": -1}}, {"voice_coach": {"basic": True}}, {"cloud_storage": {"premium": True}}])
def test_a_wrong_setting_stops_the_server(bad):
    with pytest.raises(ValueError, match="ENTITLEMENTS"):
        Entitlements(bad)


async def test_a_setting_opens_and_closes_a_feature(client, app):
    free, basic = await register(client), await paid_user(client, "basic")
    assert (await client.get(f"{COACH}/drills", headers=auth(basic))).status_code == 403
    app.state.entitlements = Entitlements({"training_plans": {"free": True, "basic": True}, "coach_library": {"basic": False}})
    assert (await client.get(f"{COACH}/drills", headers=auth(basic))).status_code == 200
    assert (await client.get(f"{COACH}/drills", headers=auth(free))).status_code == 200
    r = await client.get(f"{COACH}/lessons", headers=auth(basic))
    assert r.status_code == 403 and r.json()["detail"]["required"] == "standard"


async def test_stored_data_can_be_deleted_without_a_package(client):
    uid = await paid_user(client, "basic")
    assert (await client.post(f"{COACH}/memory/mistakes", headers=auth(uid), json={"text": "Bez warda na rijeci"})).status_code == 201
    await set_tier(client, uid, "basic", expires_in_days=-1)
    for path in ("memory/mistakes", "training/progress"):
        assert (await client.get(f"{COACH}/{path}", headers=auth(uid))).status_code == 402
        assert (await client.delete(f"{COACH}/{path}", headers=auth(uid))).status_code in (200, 204)
        assert (await client.delete(f"{COACH}/{path}")).status_code == 401
    await set_tier(client, uid, "basic")
    assert (await client.get(f"{COACH}/memory/mistakes", headers=auth(uid))).json() == []


async def test_one_player_cannot_flood_the_coach(client, app):
    app.state.settings.coach_requests_per_minute = 3
    a, b = await paid_user(client), await paid_user(client)
    codes = [(await client.get(f"{COACH}/coverage", headers=auth(a))).status_code for _ in range(4)]
    assert codes == [200, 200, 200, 429]
    assert (await client.get(f"{COACH}/coverage", headers=auth(a))).headers["retry-after"] == "60"
    assert (await client.get(f"{COACH}/coverage", headers=auth(b))).status_code == 200


# ---- GET /entitlements ---------------------------------------------------------------

async def test_the_app_can_ask_without_a_login(client):
    d = (await client.get(E_URL)).json()
    assert (d["tier"], d["source"], d["expired"]) == ("free", "none", False)
    assert d["features"]["simulator"]["allowed"] and d["features"]["video_analysis"] == {"allowed": False, "required": "standard", "limit": None, "used": None}
    assert (await client.get(E_URL, headers={"Authorization": "Bearer x"})).status_code == 401


async def test_the_app_sees_the_package_and_the_allowance(client, app):
    uid = await paid_user(client, "standard")
    await app.state.allowances.take(uid, "ai_text_analysis", 5)
    d = (await client.get(E_URL, headers=auth(uid))).json()
    assert (d["tier"], d["source"]) == ("standard", "subscription")
    assert d["features"]["ai_text_analysis"] == {"allowed": True, "required": "basic", "limit": 1000, "used": 1}
    assert d["features"]["replay_review"]["allowed"] and not d["features"]["training_plans"]["allowed"] and not d["features"]["voice_coach"]["allowed"]
    await set_tier(client, uid, "standard", expires_in_days=-1)
    d = (await client.get(E_URL, headers=auth(uid))).json()
    assert (d["tier"], d["expired"], d["features"]["video_analysis"]["allowed"]) == ("free", True, False)


# ---- allowances -----------------------------------------------------------------------

async def test_parallel_requests_cannot_go_past_the_limit(client, app):
    uid = await register(client)
    got = await asyncio.gather(*[app.state.allowances.take(uid, "ai_text_analysis", 3) for _ in range(12)])
    assert sum(m is not None for m in got) == 3
    assert await app.state.allowances.used(uid) == {"ai_text_analysis": 3}
    await app.state.allowances.give_back(uid, "ai_text_analysis", got[0] or next(filter(None, got)))
    assert await app.state.allowances.take(uid, "ai_text_analysis", 3)
    assert await app.state.allowances.take(uid, "ai_text_analysis", 0) is None


class Writes:
    name, model, hears = "fake", "m1", True

    def __init__(self, value):
        self.value, self.calls = value, 0

    async def complete(self, **kw):
        self.calls += 1
        return Completion(self.value, 100, 20)


FACTS = {"question": "How is my farming?", "game": "tft", "topic": "training", "lang": "en", "personality": "professional", "facts": [{"id": "f1", "text": "You had 40 gold on level 6."}], "draft": ["Spend it."]}


async def test_an_empty_allowance_gives_the_rules_and_a_cached_answer_is_free(client, app):
    p = Writes({"paragraphs": [{"kind": "fact", "text": "You had 40 gold.", "refs": ["f1"]}]})
    app.state.llm = LLMGateway([p], app.state.redis)
    app.state.entitlements = Entitlements({"ai_text_analysis": {"basic": 1}})
    uid, other = await paid_user(client, "basic"), await paid_user(client, "basic")

    async def chat(who, **kw):
        r = await client.post(f"{COACH}/chat", headers=auth(who), json=FACTS | kw)
        assert r.status_code == 200, r.text
        return r.json()

    assert (await chat(uid))["source"] == "written"
    out = await chat(uid, question="And my level?")
    assert (out["source"], out["reason"], p.calls) == ("rules", "month_limit", 1)
    assert (await chat(other))["source"] == "written" and p.calls == 1
    assert await app.state.allowances.used(other) == {"ai_text_analysis": 0}, "it came from the cache"
    p.value = {"paragraphs": [{"kind": "fact", "text": "You had 99 gold.", "refs": ["f1"]}]}
    assert (await chat(other, question="How much gold?"))["reason"] == "check_number"
    assert await app.state.allowances.used(other) == {"ai_text_analysis": 0}, "a text that is not shown is not charged"


async def test_a_deleted_account_takes_its_counters_with_it(client, app):
    uid = await register(client)
    await app.state.allowances.take(uid, "ai_text_analysis", 5)
    r = await client.request("DELETE", "/api/v1/users/me", headers=auth(uid), json={"confirm": "DELETE"})
    assert r.status_code == 200 and await app.state.allowances.used(uid) == {}


async def test_export_has_everything_of_this_player_and_nothing_of_others(client, app):
    uid, other = await paid_user(client, "basic"), await paid_user(client, "basic")
    for who, words in ((uid, "Moja greska"), (other, "Tudja greska")):
        await client.post(f"{COACH}/memory/mistakes", headers=auth(who), json={"text": words})
        await app.state.allowances.take(who, "ai_text_analysis", 5)
    await set_tier(client, uid, "free", expires_in_days=None)
    r = await client.get("/api/v1/users/me/export", headers=auth(uid))
    d = r.json()
    assert r.status_code == 200 and d["account"]["user_id"] == str(uid) and [m["text"] for m in d["remembered_mistakes"]] == ["Moja greska"]
    assert [a["user_id"] for a in d["allowances"]] == [str(uid)] and str(other) not in r.text
    assert (await client.get("/api/v1/users/me/export")).status_code == 401
    assert (await client.get("/api/v1/users/me/export", headers=auth(uuid.uuid4()))).json()["account"] is None


async def test_ready_says_which_part_is_missing(client, app):
    assert (await client.get("/health/ready")).json() == {"status": "ok", "database": "ok", "cache": "ok"}

    class Down:
        async def ping(self):
            raise ConnectionError

    keep, app.state.redis = app.state.redis, Down()
    r = await client.get("/health/ready")
    app.state.redis = keep
    assert r.status_code == 503 and r.json()["cache"] == "failed"
