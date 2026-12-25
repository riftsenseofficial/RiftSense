"""The whole life of a subscription against a stand-in for the Paddle sandbox that keeps its own state,
the way Paddle does: what the server asks for changes it, and the webhooks say what it is."""

import json
import uuid
from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select, update

from app.models import BillingSubscription, User
from app.services.billing import stop_surplus
from tests.conftest import auth, register
from tests.test_billing import COACH, iso, send

HOST = "sandbox-api.paddle.com"
AMOUNT = {"pri_basic": 499, "pri_standard": 999, "pri_premium": 1499}


class Paddle:
    def __init__(self, client, routes):
        self.client, self.routes, self.subs, self.txns, self.calls, self.down = client, routes, {}, {}, [], False
        self.clock = datetime.now(UTC) - timedelta(minutes=30)
        routes[f"{HOST}/transactions"] = self._new_transaction

    def _tick(self) -> str:
        self.clock += timedelta(seconds=1)
        return iso(self.clock)

    def _say(self, request, data):
        self.calls.append((request.method, request.url.path, json.loads(request.content or b"null")))
        return (500, {"error": {"code": "internal_error"}}) if self.down else (200, {"data": data})

    # ---- checkout
    def _new_transaction(self, request):
        body = json.loads(request.content)
        tid = f"txn_{len(self.txns) + 1}"
        self.txns[tid] = {"id": tid, "status": "ready", "origin": "api", "items": body["items"], "custom_data": body["custom_data"],
                          "checkout": {"url": f"https://pay.example/?_ptxn={tid}"}}

        def one(req):
            if req.method == "PATCH":
                self.txns[tid].update(json.loads(req.content))
            return self._say(req, self.txns[tid])
        self.routes[f"{HOST}/transactions/{tid}"] = one
        return self._say(request, self.txns[tid])

    def pay(self, tid: str, days: int = 30) -> dict:
        t = self.txns[tid]
        t["status"] = "completed"
        sub = self.subscription(t["custom_data"]["user_id"], t["items"][0]["price_id"], days)
        t["subscription_id"], t["billing_period"] = sub["id"], sub["current_billing_period"]
        return sub

    # ---- subscriptions
    def subscription(self, uid, price: str, days: int = 30) -> dict:
        sid, now = f"sub_{len(self.subs) + 1}", datetime.now(UTC)
        self.subs[sid] = sub = {
            "id": sid, "status": "active", "customer_id": "ctm_1", "custom_data": {"user_id": str(uid)},
            "items": [{"status": "active", "quantity": 1, "price": {"id": price}}], "scheduled_change": None, "updated_at": self._tick(),
            "current_billing_period": {"starts_at": iso(now), "ends_at": iso(now + timedelta(days=days))}, "next_billed_at": iso(now + timedelta(days=days))}

        def one(req):
            if req.method == "PATCH":
                self._items(sub, json.loads(req.content))
            return self._say(req, sub)

        def cancel(req):
            now_ = json.loads(req.content)["effective_from"] == "immediately"
            if not self.down:
                sub.update(status="canceled" if now_ else sub["status"], updated_at=self._tick(),
                           scheduled_change=None if now_ else {"action": "cancel", "effective_at": sub["next_billed_at"]})
            return self._say(req, sub)

        def preview(req):
            up = json.loads(req.content)["proration_billing_mode"] == "prorated_immediately"
            money = lambda n: {"details": {"totals": {"grand_total": str(n), "currency_code": "EUR"}}}  # noqa: E731
            return self._say(req, {"immediate_transaction": money(500) if up else None, "next_transaction": money(1499), "recurring_transaction_details": money(1499)})
        base = f"{HOST}/subscriptions/{sid}"
        self.routes.update({base: one, base + "/cancel": cancel, base + "/preview": preview})
        return sub

    def _items(self, sub, body):
        assert body["proration_billing_mode"] and body["on_payment_failure"] == "prevent_change"
        if not self.down:
            sub.update(items=[{"status": "active", "quantity": i["quantity"], "price": {"id": i["price_id"]}} for i in body["items"]], updated_at=self._tick())

    def change(self, sub, **fields):
        sub.update(fields, updated_at=self._tick())
        return sub

    async def webhook(self, sub, kind="updated"):
        r = await send(self.client, {"event_id": f"evt_{uuid.uuid4().hex}", "event_type": f"subscription.{kind}", "occurred_at": sub["updated_at"], "data": json.loads(json.dumps(sub))})
        assert r.status_code == 200, r.text
        return r.json()

    async def refund(self, tid, *, action="refund", type="full", status="approved"):
        return await send(self.client, {"event_type": "adjustment.updated", "data": {
            "id": "adj_1", "action": action, "type": type, "status": status, "transaction_id": tid, "subscription_id": self.txns[tid]["subscription_id"]}})

    def charged(self) -> list[str]:
        """Subscriptions Paddle would charge again."""
        return [s["id"] for s in self.subs.values() if s["status"] != "canceled" and not s["scheduled_change"]]


@pytest.fixture
def paddle(app, client, http_routes):
    app.state.settings.paddle_api_key = "pdl_sdbx_apikey_test"
    yield Paddle(client, http_routes)
    app.state.settings.paddle_api_key = None


async def package(client, uid) -> tuple[str, bool]:
    u = (await client.get("/api/v1/users/me", headers=auth(uid))).json()
    return u["subscription_tier"], u["has_active_subscription"]


async def post(client, uid, path, tier):
    return await client.post(f"/api/v1/billing/{path}", json={"tier": tier}, headers=auth(uid))


async def buy(client, paddle, uid, tier) -> tuple[dict, str]:
    r = await post(client, uid, "checkout", tier)
    assert r.status_code == 200, r.text
    tid = r.json()["checkout_url"].split("=")[-1]
    sub = paddle.pay(tid)
    await paddle.webhook(sub, "created")
    return sub, tid


async def test_free_account(client, paddle):
    uid = await register(client)
    assert await package(client, uid) == ("free", False)
    assert (await client.get(COACH, headers=auth(uid))).status_code == 402
    for path in ("change", "change/preview"):
        r = await post(client, uid, path, "premium")
        assert (r.status_code, r.json()["detail"]) == (409, "no_subscription")
        assert (await post(client, uid, path, "free")).status_code == 422
        assert (await client.post(f"/api/v1/billing/{path}", json={"tier": "basic"})).status_code == 401


@pytest.mark.parametrize("tier", ["basic", "standard", "premium"])
async def test_buying_each_package(client, paddle, tier):
    uid = await register(client)
    await buy(client, paddle, uid, tier)
    assert await package(client, uid) == (tier, True)
    r = await post(client, uid, "checkout", tier)
    assert (r.status_code, r.json()["detail"]) == (409, "already_subscribed")


async def test_upgrade_and_downgrade_stay_in_one_subscription(client, paddle):
    uid = await register(client)
    sub, _ = await buy(client, paddle, uid, "basic")
    r = await post(client, uid, "checkout", "premium")
    assert (r.status_code, r.json()["detail"]) == (409, "change_package")  # never a second checkout

    r = await post(client, uid, "change/preview", "premium")
    assert r.json() == {"direction": "upgrade", "due_now": {"amount": "500", "currency": "EUR"}, "next_bill": {"amount": "1499", "currency": "EUR"},
                        "then": {"amount": "1499", "currency": "EUR"}, "renews_at": sub["next_billed_at"]}
    assert await package(client, uid) == ("basic", True)  # a preview changes nothing

    assert (await post(client, uid, "change", "premium")).json() == {"tier": "premium"}
    assert await package(client, uid) == ("premium", True)  # at once, before the webhook
    assert (await client.get(COACH, headers=auth(uid))).status_code == 200
    await paddle.webhook(sub)
    assert (await post(client, uid, "change", "premium")).json()["detail"] == "already_subscribed"  # a second click

    r = await post(client, uid, "change/preview", "basic")
    assert r.json()["direction"] == "downgrade" and r.json()["due_now"] is None
    assert (await post(client, uid, "change", "basic")).status_code == 200
    assert paddle.calls[-1][2]["proration_billing_mode"] == "prorated_next_billing_period"
    assert await package(client, uid) == ("basic", True)
    assert paddle.charged() == [sub["id"]] and len(paddle.subs) == 1


async def test_items_that_are_not_packages_stay_in_the_subscription(client, paddle):
    uid = await register(client)
    sub, _ = await buy(client, paddle, uid, "basic")
    sub["items"].append({"status": "active", "quantity": 2, "price": {"id": "pri_addon"}})
    await post(client, uid, "change", "standard")
    assert [(i["price"]["id"], i["quantity"]) for i in sub["items"]] == [("pri_addon", 2), ("pri_standard", 1)]


async def test_refused_changes(client, paddle):
    uid = await register(client)
    sub, _ = await buy(client, paddle, uid, "basic")
    for fields, why in (({"status": "past_due"}, "payment_due"),
                        ({"status": "active", "scheduled_change": {"action": "cancel", "effective_at": sub["next_billed_at"]}}, "cancel_scheduled"),
                        ({"scheduled_change": None, "next_billed_at": iso(datetime.now(UTC) + timedelta(minutes=10))}, "renewal_in_progress"),
                        ({"status": "canceled"}, "no_subscription")):
        paddle.change(sub, **fields)
        r = await post(client, uid, "change", "premium")
        assert (r.status_code, r.json()["detail"]) == (409, why)
    paddle.down = True
    assert (await post(client, uid, "change", "premium")).status_code == 502
    assert sub["items"][0]["price"]["id"] == "pri_basic" and await package(client, uid) == ("basic", True)


async def test_two_open_checkouts_are_one(client, paddle):
    uid = await register(client)
    first = (await post(client, uid, "checkout", "basic")).json()["checkout_url"]
    second = (await post(client, uid, "checkout", "premium")).json()["checkout_url"]
    assert first == second and len(paddle.txns) == 1
    assert paddle.txns["txn_1"]["items"][0]["price_id"] == "pri_premium"
    # Paid, but the webhook is late: no second purchase.
    sub = paddle.pay("txn_1")
    r = await post(client, uid, "checkout", "premium")
    assert (r.status_code, r.json()["detail"]) == (409, "payment_processing")
    assert await package(client, uid) == ("free", False)
    await paddle.webhook(sub, "created")
    assert await package(client, uid) == ("premium", True)


@pytest.mark.parametrize("order", [("basic", "premium"), ("premium", "basic"), ("standard", "standard")])
async def test_a_second_subscription_is_stopped_at_its_period_end(client, paddle, order):
    """It can still happen, for example with a payment link from an old app: the player pays once from then on."""
    uid = await register(client)
    subs = [paddle.subscription(uid, f"pri_{t}") for t in order]
    for s in subs:
        await paddle.webhook(s, "created")
    best = max(order, key=["basic", "standard", "premium"].index)
    assert await package(client, uid) == (best, True)
    assert len(paddle.charged()) == 1
    kept = paddle.charged()[0]
    assert paddle.subs[kept]["items"][0]["price"]["id"] == f"pri_{best}"
    for _ in range(2):  # Paddle tells about both, in any order and twice
        for s in subs:
            await paddle.webhook(s)
    assert await package(client, uid) == (best, True) and paddle.charged() == [kept]
    for s in subs:
        if s["id"] != kept:
            await paddle.webhook(paddle.change(s, status="canceled", scheduled_change=None), "canceled")
    assert await package(client, uid) == (best, True)


async def test_paddle_down_while_stopping_a_second_one_is_tried_again(app, client, paddle):
    uid = await register(client)
    a, b = paddle.subscription(uid, "pri_basic"), paddle.subscription(uid, "pri_premium")
    await paddle.webhook(a, "created")
    paddle.down = True
    await paddle.webhook(b, "created")
    assert await package(client, uid) == ("premium", True) and len(paddle.charged()) == 2
    st = app.state
    assert await stop_surplus(st.sessionmaker, st.http, st.settings) == 1
    paddle.down = False
    assert await stop_surplus(st.sessionmaker, st.http, st.settings) == 0
    assert paddle.charged() == [b["id"]]


async def test_a_second_one_next_to_a_subscription_older_than_the_table(app, client, paddle):
    uid = await register(client)
    old = paddle.subscription(uid, "pri_basic")
    async with app.state.sessionmaker() as s:
        await s.execute(update(User).where(User.user_id == uid).values(
            paddle_subscription_id=old["id"], subscription_tier="basic", subscription_expires_at=datetime.now(UTC) + timedelta(days=5)))
        await s.commit()
    assert (await post(client, uid, "change/preview", "premium")).status_code == 200
    new = paddle.subscription(uid, "pri_premium")
    await paddle.webhook(new, "created")
    assert paddle.charged() == [new["id"]] and await package(client, uid) == ("premium", True)


async def test_better_one_cancelled_falls_back_to_what_is_still_paid(client, paddle):
    uid = await register(client)
    a, b = paddle.subscription(uid, "pri_basic"), paddle.subscription(uid, "pri_premium")
    await paddle.webhook(a, "created")
    await paddle.webhook(b, "created")
    await paddle.webhook(paddle.change(b, status="canceled"), "canceled")
    assert await package(client, uid) == ("basic", True)


async def test_cancellation_renewal_and_expiration(app, client, paddle):
    uid = await register(client)
    sub, _ = await buy(client, paddle, uid, "standard")
    now = datetime.now(UTC)
    paddle.change(sub, current_billing_period={"starts_at": iso(now), "ends_at": iso(now + timedelta(days=60))}, next_billed_at=iso(now + timedelta(days=60)))
    r = await paddle.webhook(sub)  # renewal
    assert datetime.fromisoformat(r["expires_at"]) > now + timedelta(days=59)
    paddle.change(sub, scheduled_change={"action": "cancel", "effective_at": sub["next_billed_at"]})
    await paddle.webhook(sub)
    assert await package(client, uid) == ("standard", True)  # until the paid end
    assert (await post(client, uid, "change", "premium")).json()["detail"] == "cancel_scheduled"
    await paddle.webhook(paddle.change(sub, status="canceled", scheduled_change=None), "canceled")
    assert await package(client, uid) == ("free", False)
    await buy(client, paddle, uid, "basic")  # and the player can come back
    assert await package(client, uid) == ("basic", True)

    # The end passes and no message arrives (server or Paddle down): access ends by the date.
    async with app.state.sessionmaker() as s:
        await s.execute(update(User).where(User.user_id == uid).values(subscription_expires_at=now - timedelta(seconds=1)))
        await s.commit()
    await app.state.redis.flushall()
    assert (await package(client, uid))[1] is False
    assert (await client.get(COACH, headers=auth(uid))).status_code == 402


async def test_failed_payment_then_paid(client, paddle):
    uid = await register(client)
    sub, _ = await buy(client, paddle, uid, "premium")
    now = datetime.now(UTC)
    period = {"starts_at": iso(now - timedelta(days=5)), "ends_at": iso(now + timedelta(days=25))}
    # The old, paid period is over: the server knows its end from the renewal event.
    sub2 = await register(client)
    s2 = paddle.subscription(sub2, "pri_premium")
    await paddle.webhook(paddle.change(s2, status="past_due", current_billing_period=period), "past_due")
    assert await package(client, sub2) == ("premium", False)  # three days of grace are gone
    assert (await post(client, sub2, "checkout", "premium")).json()["detail"] == "already_subscribed"  # the card, not a new one
    await paddle.webhook(paddle.change(s2, status="active"))
    assert await package(client, sub2) == ("premium", True)
    assert await package(client, uid) == ("premium", True) and sub["status"] == "active"


async def test_duplicate_and_delayed_webhooks(app, client, paddle):
    uid = await register(client)
    sub, _ = await buy(client, paddle, uid, "basic")
    early = json.loads(json.dumps(sub))
    await post(client, uid, "change", "premium")
    for _ in range(3):
        assert (await paddle.webhook(sub))["tier"] == "premium"
    assert (await paddle.webhook(early, "created"))["reason"] == "stale_event"  # arrives after the change
    assert await package(client, uid) == ("premium", True)
    async with app.state.sessionmaker() as s:
        assert len(list(await s.scalars(select(BillingSubscription).where(BillingSubscription.user_id == uid)))) == 1


async def test_refund_ends_the_refunded_period_only(client, paddle):
    uid = await register(client)
    sub, tid = await buy(client, paddle, uid, "premium")
    for kw in ({"status": "pending_approval"}, {"status": "rejected"}, {"type": "partial"}, {"action": "credit"}):
        assert (await paddle.refund(tid, **kw)).json()["status"] == "ignored"
    assert await package(client, uid) == ("premium", True)
    paddle.down = True
    assert (await paddle.refund(tid)).status_code == 503  # Paddle sends it again
    paddle.down = False
    assert (await paddle.refund(tid)).json()["status"] == "updated"
    assert await package(client, uid) == ("premium", False)
    assert (await client.get(COACH, headers=auth(uid))).status_code == 402
    await paddle.webhook(paddle.change(sub))  # any later message about the same period
    assert await package(client, uid) == ("premium", False)
    end = datetime.now(UTC) + timedelta(days=61)
    await paddle.webhook(paddle.change(sub, current_billing_period={"starts_at": sub["next_billed_at"], "ends_at": iso(end)}, next_billed_at=iso(end)))
    assert await package(client, uid) == ("premium", True)  # the next period was paid


async def test_refund_of_an_upgrade_difference_and_a_won_chargeback(client, paddle):
    uid = await register(client)
    _, tid = await buy(client, paddle, uid, "standard")
    paddle.txns[tid]["origin"] = "subscription_update"
    assert (await paddle.refund(tid)).json()["reason"] == "refund_of_a_change"
    paddle.txns[tid]["origin"] = "api"
    await paddle.refund(tid, action="chargeback", type=None)
    assert await package(client, uid) == ("standard", False)
    await paddle.refund(tid, action="chargeback_reverse", type=None)
    assert await package(client, uid) == ("standard", True)


async def test_entitlements_follow_the_package(client, paddle):
    uid = await register(client)
    sub, _ = await buy(client, paddle, uid, "basic")

    async def features():
        r = (await client.get("/api/v1/entitlements", headers=auth(uid))).json()
        return {k for k, v in r["features"].items() if v["allowed"]}
    basic = await features()
    await post(client, uid, "change", "premium")
    premium = await features()
    assert "training_plans" in premium - basic
    await post(client, uid, "change", "basic")
    assert await features() == basic
    await paddle.webhook(paddle.change(sub, status="canceled"), "canceled")
    assert await features() < basic
    await buy(client, paddle, uid, "premium")
    assert await features() == premium  # everything is back


async def test_account_with_a_running_subscription_is_not_deleted(client, paddle):
    uid = await register(client)
    sub, _ = await buy(client, paddle, uid, "basic")
    await paddle.webhook(paddle.change(sub, status="paused"), "paused")  # gives no access, but can be charged again
    r = await client.request("DELETE", "/api/v1/users/me", json={"confirm": "DELETE"}, headers=auth(uid))
    assert (r.status_code, r.json()["detail"]) == (409, "active_subscription")
    await paddle.webhook(paddle.change(sub, status="canceled"), "canceled")
    assert (await client.request("DELETE", "/api/v1/users/me", json={"confirm": "DELETE"}, headers=auth(uid))).status_code == 200
