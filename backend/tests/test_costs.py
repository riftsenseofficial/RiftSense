"""Cost accounting, the price table, model routing and the profitability calculator."""

from datetime import timedelta
from decimal import Decimal

import pytest
from fakeredis import FakeAsyncRedis
from pydantic import ValidationError
from sqlalchemy import text

from app.config import Settings
from app.models import FeatureUsage, MatchSummary, UsageDaily
from app.services import housekeeping
from app.services.allowance import Budget, PlayerLLM, PlayerTTS
from app.services.ledger import METERS, today
from app.services.llm import ProviderError
from app.services.llm_gateway import LLMGateway, build_gateway
from app.services.profitability import CalculatorIn, calculate

from .conftest import ADMIN, register
from .test_entitlements import Writes

KEY = {"X-Admin-Key": ADMIN}
SCHEMA = {"type": "OBJECT", "properties": {"text": {"type": "STRING"}}, "required": ["text"]}
MONTH = today().strftime("%Y-%m")


def price(**kw):
    return {"meter": "llm_input_tokens", "item": "fake:m1", "usd": "2", "per": 1_000_000, "source": "test price list", "effective_from": str(today().replace(day=1))} | kw


async def report(client, month=MONTH):
    r = await client.get("/api/v1/admin/costs", params={"month": month}, headers=KEY)
    assert r.status_code == 200, r.text
    return r.json()


def line(d, meter, **kw):
    return next(x for x in d["lines"] if x["meter"] == meter and all(x[k] == v for k, v in kw.items()))


# ---- the ledger -----------------------------------------------------------------------

async def test_only_an_admin_sees_costs(client):
    for method, path in (("GET", "costs"), ("GET", "prices"), ("POST", "prices"), ("POST", "profitability")):
        r = await client.request(method, f"/api/v1/admin/{path}", json={} if method == "POST" else None)
        assert r.status_code in (401, 403), path


async def test_every_meter_is_in_the_report_even_when_nothing_was_used(client):
    d = await report(client)
    assert {x["meter"] for x in d["lines"]} == set(METERS) and len(METERS) == 9
    assert "own computer" in line(d, "gpu_processing")["note"]


async def test_tokens_cost_nothing_known_until_there_is_a_price(client, app):
    g = LLMGateway([Writes({"text": "a"})], app.state.redis, ledger=app.state.ledger)
    app.state.llm = g
    assert await g.generate_json(task="t", data={"a": 1}, schema=SCHEMA, purpose="scouting") == {"text": "a"}
    d = await report(client)
    x = line(d, "llm_input_tokens", purpose="scouting")
    assert (x["quantity"], x["cost_usd"], d["complete"]) == (100, None, False) and "llm_input_tokens fake:m1" in d["unpriced"]

    assert (await client.post("/api/v1/admin/prices", headers=KEY, json=price())).status_code == 201
    assert (await client.post("/api/v1/admin/prices", headers=KEY, json=price(meter="llm_output_tokens", usd="10"))).status_code == 201
    d = await report(client)
    assert line(d, "llm_input_tokens", purpose="scouting")["cost_usd"] == "0.000200" and line(d, "llm_output_tokens", purpose="scouting")["cost_usd"] == "0.000200"
    p = line(d, "llm_input_tokens", purpose="scouting")["price"]
    assert p["source"] == "test price list" and p["updated_at"] and p["effective_from"]
    assert g.prices == {"m1": (2.0, 10.0)}, "the older report uses the same prices"


async def test_the_price_of_the_day_counts(client, app):
    first = today().replace(day=1)
    old = first - timedelta(days=1)
    async with app.state.sessionmaker() as s, s.begin():
        s.add_all([UsageDaily(day=d, meter="llm_input_tokens", item="fake:m1", purpose="x", quantity=1_000_000) for d in (old, first)])
    for body in (price(usd="1", effective_from="2020-01-01"), price(usd="3"), price(item="*", usd="50", effective_from="2020-01-01")):
        await client.post("/api/v1/admin/prices", headers=KEY, json=body)
    assert line(await report(client, old.strftime("%Y-%m")), "llm_input_tokens", purpose="x")["cost_usd"] == "1.000000"
    assert line(await report(client), "llm_input_tokens", purpose="x")["cost_usd"] == "3.000000"


async def test_storage_is_billed_for_the_part_of_the_month_it_was_held(client, app):
    async with app.state.sessionmaker() as s, s.begin():
        s.add_all([UsageDaily(day=today().replace(year=2025, month=4, day=d), meter="database_storage", item="postgres", purpose="", quantity=10**9) for d in range(1, 16)])
    await client.post("/api/v1/admin/prices", headers=KEY, json=price(meter="database_storage", item="*", usd="0.3", per=10**9, effective_from="2025-01-01"))
    x = line(await report(client, "2025-04"), "database_storage", item="postgres")
    assert (x["quantity"], x["cost_usd"]) == (10**9, "0.150000")


async def test_database_size_and_sent_bytes_are_measured(client, app):
    await client.get("/api/v1/regions")
    assert await housekeeping.daily(app.state)
    d = await report(client)
    assert line(d, "database_storage")["quantity"] > 100_000
    assert line(d, "network_transfer", purpose="other")["quantity"] > 100
    await client.get("/api/v1/made-up-by-somebody/x")
    assert not any("made" in x["purpose"] for x in (await report(client))["lines"])


async def test_a_failed_write_is_counted_later(app):
    ledger = app.state.ledger
    ledger.add("llm_input_tokens", "a:b", 5)
    keep, ledger.sessions = ledger.sessions, None
    await ledger.flush()
    ledger.sessions = keep
    ledger.add("llm_input_tokens", "a:b", 2)
    assert [r.quantity for r in await ledger.rows(today(), today() + timedelta(days=1)) if r.item == "a:b"] == [7]
    with pytest.raises(ValueError):
        ledger.add("typo", "a", 1)


@pytest.mark.parametrize("bad", [{"source": " "}, {"meter": "nope"}, {"usd": "-1"}, {"per": 0}, {"effective_from": None}, {"extra": 1}])
async def test_a_price_needs_a_source_and_a_date(client, bad):
    assert (await client.post("/api/v1/admin/prices", headers=KEY, json=price(**bad))).status_code == 422


async def test_there_is_no_built_in_price(client):
    prices = (await client.get("/api/v1/admin/prices", headers=KEY)).json()["prices"]
    assert [(p["item"], p["usd"]) for p in prices] == [("edge:edge-tts", "0")]
    assert Settings(_env_file=None).llm_prices == {}


async def test_old_counters_go_and_match_links_only_when_asked(client, app):
    uid = await register(client)
    async with app.state.sessionmaker() as s, s.begin():
        s.add_all([FeatureUsage(user_id=uid, month=m, feature="ai_text_analysis", used=1) for m in ("2024-01", MONTH)])
        s.add(MatchSummary(match_id="EUW1_1", user_id=uid, patch="15.1", champion="Ahri", items=[], win=True, duration_seconds=1500, played_at=housekeeping.datetime(2025, 1, 1, tzinfo=housekeeping.UTC)))
    gone = await housekeeping.forget_old(app.state.sessionmaker, keep_months=13, match_link_days=0)
    assert gone["feature_usage"] == 1 and "match_links" not in gone
    assert (await housekeeping.forget_old(app.state.sessionmaker, keep_months=13, match_link_days=90))["match_links"] == 1
    async with app.state.sessionmaker() as s:
        assert (await s.execute(text("SELECT count(*), count(user_id) FROM match_summaries"))).one() == (1, 0)


def test_oldest_month():
    d = today().replace(year=2026, month=12, day=1)
    assert housekeeping.oldest_month(13, d) == "2025-12" and housekeeping.oldest_month(12, d) == "2026-01" and housekeeping.oldest_month(0, d) == "2026-12"


# ---- the gateway ------------------------------------------------------------------------

class Named(Writes):
    def __init__(self, model, fails=False):
        super().__init__({"text": model})
        self.model, self.fails = model, fails

    async def complete(self, **kw):
        if self.fails:
            self.calls += 1
            raise ProviderError("down")
        return await super().complete(**kw)


async def test_the_model_follows_the_task(app):
    small, usual, big = Named("small"), Named("usual"), Named("big")
    g = LLMGateway([usual], app.state.redis, routes={"simple": [small], "complex": [big]})
    got = [(await g.generate_json(task="t", data={}, schema=SCHEMA, purpose=p))["text"] for p in ("live_card", "scouting", "postgame_deep")]
    assert got == ["small", "usual", "big"], "the same data is not answered from the cache of another model"
    assert (await g.ask(system="s", data={}, schema=SCHEMA, purpose="personal_coach", level="simple")).model == "small"


async def test_a_broken_model_does_not_put_its_provider_aside(app):
    bad, good = Named("bad", fails=True), Named("good")
    g = LLMGateway([bad, good], app.state.redis)
    for i in range(2):
        assert (await g.generate_json(task="t", data={"i": i}, schema=SCHEMA)) == {"text": "good"}
    assert (bad.calls, good.calls) == (1, 2)


async def test_equal_questions_are_answered_once(app):
    p = Writes({"text": "a"})
    g = LLMGateway([p], app.state.redis)
    for _ in range(3):
        assert await g.generate_json(task="t", data={"a": 1}, schema=SCHEMA) == {"text": "a"}
    assert p.calls == 1
    p.value = {"wrong": 1}  # returned as before, but not kept
    for _ in range(2):
        assert await g.generate_json(task="t", data={"a": 2}, schema=SCHEMA) == {"wrong": 1}
    assert p.calls == 3
    p.value = {"text": "heard"}
    for _ in range(2):
        await g.generate_json(task="t", data={"a": 3}, schema=SCHEMA, audio=(b"x", "audio/wav"))
    assert p.calls == 5, "a recording is never answered from the cache"


def test_routes_from_the_settings():
    s = Settings(_env_file=None, gemini_api_key="k", openai_model=None, llm_routes={"simple": ["gemini:tiny"], "complex": ["openai:big", "gemini:large"]})
    g = build_gateway(s, None, FakeAsyncRedis())
    assert [p.model for p in g.routes["simple"]] == ["tiny"] and [p.model for p in g.routes["complex"]] == ["big", "large"]
    for bad in ("tiny", "other:x", "gemini:"):
        with pytest.raises(ValueError, match="LLM_ROUTES"):
            build_gateway(s.model_copy(update={"llm_routes": {"simple": [bad]}}), None, FakeAsyncRedis())
    with pytest.raises(ValidationError):
        Settings(_env_file=None, llm_routes={"easy": ["gemini:tiny"]})


async def test_live_lines_have_a_monthly_end_whatever_the_number_of_connections(client, app):
    uid, p = await register(client), Writes({"text": "a"})

    class Voice:
        model, said = "eleven", 0

        async def synthesize(self, words):
            self.said += 1
            return (b"mp3", "audio/mpeg") if words != "fails" else None

    budget, voice = Budget(app.state.allowances, uid, "live_ai_text", 3), Voice()
    llm = PlayerLLM(LLMGateway([p], app.state.redis), budget, "live_card")
    tts = PlayerTTS(voice, budget, app.state.ledger)
    assert await llm.generate_json(task="t", data={"n": 1}, schema=SCHEMA) and await tts.synthesize("hej")
    assert await tts.synthesize("fails") is None  # given back
    assert await llm.generate_json(task="t", data={"n": 2}, schema=SCHEMA)
    assert await llm.generate_json(task="t", data={"n": 3}, schema=SCHEMA) is None and await tts.synthesize("hej") is None
    assert (p.calls, voice.said) == (2, 2)


async def test_public_patch_tips_have_a_limit_per_address(client, app):
    p = Writes({"title": "T", "text": "Novi broj je 5."})
    app.state.llm = LLMGateway([p], app.state.redis)
    app.state.settings.meta_tip_per_ip = 2
    body = {"patch": "15.1", "tag": "buff", "changes": [{"attr": "Q", "before": "1", "after": "5"}]}
    got = [(await client.post("/api/v1/meta/patch-tip", json=body | {"name": n})).json()["source"] for n in ("Ahri", "Jax", "Zed")]
    assert got == ["gemini", "gemini", "rules"] and p.calls == 2


# ---- the calculator ------------------------------------------------------------------------

BASE = {"free_users": 900, "paid_users": 100, "average_price": "12.10", "sales_tax_rate": "0.21", "fee_rate": "0.05", "fee_fixed": "0.395",
        "income_tax_rate": "0.1", "infrastructure": "100", "paid_player": {"ai": "1", "gpu": "0.5", "storage": "0.1"}, "free_player": {"ai": "0.05"}}


def test_calculator_by_hand():
    d = calculate(CalculatorIn(**BASE))
    # 12.10 with 21 % VAT = 10.00; fee 0.605 + 0.395 = 1.00; 1.60 of costs: 7.40 is left of one customer.
    assert d["contribution_per_paid_user"] == "7.40" and d["revenue"] == "1000.00" and d["sales_tax"] == "210.00" and d["payment_fees"] == "100.00"
    assert (d["ai"], d["gpu"], d["storage"]) == ("145.00", "50.00", "10.00")
    assert (d["result_before_tax"], d["income_tax"], d["result"], d["margin"]) == ("595.00", "59.50", "535.50", "0.5355")
    assert d["conversion_rate"] == "0.1000" and d["break_even_paid_users"] == 20  # (45 + 100) / 7.40 = 19.6


def test_calculator_conversion_vat_on_top_and_losses():
    x = {k: v for k, v in BASE.items() if k != "paid_users"} | {"conversion_rate": "0.1"}
    assert calculate(CalculatorIn(**x)) == calculate(CalculatorIn(**BASE))
    assert calculate(CalculatorIn(**BASE | {"average_price": "10", "price_includes_sales_tax": False})) == calculate(CalculatorIn(**BASE))
    d = calculate(CalculatorIn(**BASE | {"average_price": "1"}))
    assert Decimal(d["result"]) < 0 and d["income_tax"] == "0.00" and d["break_even_paid_users"] is None
    d = calculate(CalculatorIn(**BASE | {"free_users": 0, "paid_users": 0}))
    assert (d["result"], d["margin"], d["conversion_rate"]) == ("-100.00", None, None)


@pytest.mark.parametrize("bad", [{"conversion_rate": "0.1"}, {"paid_users": None}, {"paid_users": None, "conversion_rate": "1"}, {"fee_rate": None}, {"sales_tax_rate": "21"}])
def test_calculator_has_no_hidden_defaults(bad):
    with pytest.raises(ValidationError):
        CalculatorIn(**BASE | bad)


async def test_calculator_prices_use_from_the_table(client):
    use = [{"meter": "llm_input_tokens", "item": "fake:m1", "quantity": "500000"}]
    body = {"inputs": BASE | {"paid_player": {}}, "paid_player_use": use}
    r = await client.post("/api/v1/admin/profitability", headers=KEY, json=body)
    assert r.status_code == 422 and r.json()["detail"] == "usd_rate_needed"
    body["usd_rate"] = "0.9"
    r = await client.post("/api/v1/admin/profitability", headers=KEY, json=body)
    assert r.status_code == 422 and r.json()["detail"]["detail"] == "no_price"
    await client.post("/api/v1/admin/prices", headers=KEY, json=price())
    d = (await client.post("/api/v1/admin/profitability", headers=KEY, json=body)).json()
    assert d["contribution_per_paid_user"] == "8.10" and d["prices_used"][0]["price"]["source"] == "test price list"  # 9.00 - 0.5 * 2 * 0.9


async def test_the_page_is_there_and_holds_no_data(client):
    for name, kind in (("costs", "text/html"), ("costs.js", "text/javascript"), ("costs.css", "text/css"), ("gamedata", "text/html"), ("gamedata.css", "text/css")):
        r = await client.get(f"/admin/{name}")
        assert r.status_code == 200 and r.headers["content-type"].startswith(kind) and "default-src 'none'" in r.headers["content-security-policy"], name
