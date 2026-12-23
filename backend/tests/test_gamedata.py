"""Game data releases: handing in, review, publishing and rolling back."""

import base64
import gzip
import hashlib
import json

import pytest
from sqlalchemy import text

from app.config import Settings, gamedata_worker_key
from app.services import gamedata as gd
from tests.conftest import ADMIN, WORKER

A = {"X-Admin-Key": ADMIN}
W = {"X-Worker-Key": WORKER}
API = "/api/v1/gamedata"
ADM = "/api/v1/admin/gamedata"


def hand_in(patch="16.25", *, n=1, tft=None, ready=True, pending=(), checks=None, code=None, mechanics=(), correction=False, tags=(), **over):
    version = patch if tft is None else f"{tft}-{patch}"
    pack = {"kind": "lol" if tft is None else "tft", "format": 1, "version": version, "patch": patch, "build": f"{patch}.{n}", "n": n}
    if tft is not None:
        pack |= {"set": {"set": tft}, "live": True}
    body = json.dumps(pack).encode()
    report = {
        "v": 1, "game": pack["kind"], "line": "lol" if tft is None else f"tft-{tft}", "version": version, "patch": patch, "tftSet": tft, "build": pack["build"], "correction": correction, "tags": list(tags),
        "steps": [{"id": s, "status": "waiting" if s in ("review", "publish") else "done"} for s in gd.STEPS], "checks": checks or [{"id": "x", "status": "pass"}], "codeTests": code or {"passed": 5, "failed": 0, "names": []},
        "entries": [], "pending": list(pending), "mechanics": list(mechanics), "models": [], "ready": ready,
    }
    return {"sha256": hashlib.sha256(body).hexdigest(), "ddragon": f"{patch}.1", "report": report, "pack_gz": base64.b64encode(gzip.compress(body)).decode(), **over}


async def send(client, *a, status=201, **k):
    r = await client.post(f"{API}/worker/releases", json=hand_in(*a, **k), headers=W)
    assert r.status_code == status, r.text
    return r.json()


async def put_out(client, r, ack=0, status=200):
    x = await client.post(f"{ADM}/releases/{r['id']}/publish", json={"sha256": r["sha256"], "acknowledged": ack}, headers=A)
    assert x.status_code == status, x.text
    return x.json()


async def out(client):
    r = await client.get(f"{API}/manifest")
    assert r.status_code == 200
    return [(x["version"], x["revision"]) for x in r.json()["releases"]]


async def test_nothing_is_out_until_a_person_publishes(client):
    r = await send(client)
    assert r["status"] == "ready" and r["revision"] == 1
    assert await out(client) == []
    assert (await client.get(f"{API}/packs/{r['sha256']}")).status_code == 404
    await put_out(client, r)
    assert await out(client) == [("16.25", 1)]
    p = await client.get(f"{API}/packs/{r['sha256']}")
    assert p.status_code == 200 and hashlib.sha256(p.content).hexdigest() == r["sha256"]


async def test_keys(client):
    body = hand_in()
    for headers in ({}, {"X-Worker-Key": "x"}, A):
        assert (await client.post(f"{API}/worker/releases", json=body, headers=headers)).status_code == 403
        assert (await client.get(f"{API}/worker/state", headers=headers)).status_code == 403
    r = await send(client)
    for headers in ({}, W, {"X-Admin-Key": WORKER}):  # the job's key never publishes
        assert (await client.post(f"{ADM}/releases/{r['id']}/publish", json={"sha256": r["sha256"], "acknowledged": 0}, headers=headers)).status_code == 403
        assert (await client.post(f"{ADM}/lines/lol/rollback", json={"to": None}, headers=headers)).status_code == 403
        assert (await client.get(f"{ADM}/overview", headers=headers)).status_code == 403
    assert await out(client) == []


@pytest.mark.parametrize("key", [None, "", "change-me", "short", ADMIN])
def test_worker_key_is_off_when_unsafe(key):
    assert gamedata_worker_key(Settings(_env_file=None, admin_api_key=ADMIN, gamedata_worker_key=key)) is None


@pytest.mark.parametrize("bad", [
    {"ready": False}, {"checks": [{"id": "x", "status": "fail"}]}, {"code": {"passed": 5, "failed": 1}}, {"code": {"passed": 0, "failed": 0}},
])
async def test_a_failed_test_can_never_be_published(client, bad):
    r = await send(client, **bad)
    assert r["status"] == "failed"
    await put_out(client, r, status=409)
    assert await out(client) == []


async def test_ready_is_not_believed(client):
    # The report says it is ready although a step did not finish.
    body = hand_in()
    body["report"]["steps"][3]["status"] = "failed"
    r = await client.post(f"{API}/worker/releases", json=body, headers=W)
    assert r.json()["status"] == "failed"


async def test_damaged_or_foreign_packs_are_refused(client):
    good = hand_in()
    cut = base64.b64encode(base64.b64decode(good["pack_gz"])[:-12]).decode()
    bomb = base64.b64encode(gzip.compress(b"0" * (gd.MAX_PACK + 10))).decode()
    other = hand_in()
    other["report"]["patch"] = "16.24"
    for body, status in ((good | {"sha256": "0" * 64}, 422), (good | {"pack_gz": "%%"}, 422), (good | {"pack_gz": cut}, 422), (good | {"pack_gz": bomb}, 413), (other, 422)):
        r = await client.post(f"{API}/worker/releases", json=body, headers=W)
        assert r.status_code == status, r.text
    assert (await client.get(f"{API}/worker/state", headers=W)).json() == {"releases": [], "last_check": None}


async def test_open_points_have_to_be_accepted(client):
    m = {"id": "item:3153", "fingerprint": "abc", "name": "BotRK"}
    r = await send(client, pending=[{"id": "item:3153", "reason": "changed"}, {"id": "check:shift", "reason": "jump"}, {"id": "lol:timers", "reason": "gap", "known": True}], mechanics=[m])
    await put_out(client, r, ack=0, status=409)
    await put_out(client, r, ack=3, status=409)
    d = (await client.post(f"{ADM}/releases/{r['id']}/mechanics", json={"id": "item:3153", "action": "approve"}, headers=A)).json()
    assert d["approved"] == {"item:3153": "abc"} and len(d["open"]) == 1
    await put_out(client, r, ack=1)
    x = (await client.get(f"{API}/manifest")).json()["releases"][0]
    assert x["approved"] == {"item:3153": "abc"} and x["disabled"] == []


async def test_reviewed_release_only(client):
    r = await send(client)
    x = await client.post(f"{ADM}/releases/{r['id']}/publish", json={"sha256": "1" * 64, "acknowledged": 0}, headers=A)
    assert x.status_code == 409 and x.json()["detail"]["code"] == "changed"


async def test_correction_is_a_new_revision_and_old_patches_stay(client, app):
    a = await send(client, "16.24")
    await put_out(client, a)
    b = await send(client, "16.25")
    await put_out(client, b)
    c = await send(client, "16.25", n=2, correction=True, tags=["lol:item:1"])
    assert c["revision"] == 2
    await put_out(client, c)
    assert await out(client) == [("16.25", 2), ("16.24", 1)]
    m = (await client.get(f"{API}/manifest")).json()["releases"]
    assert m[0]["corrected"] == ["lol:item:1"] and m[1]["corrected"] == []
    # The content of the first revision is still there, byte for byte.
    assert (await client.get(f"{API}/packs/{b['sha256']}")).status_code == 200
    async with app.state.engine.connect() as conn:
        assert (await conn.execute(text("SELECT count(*) FROM gamedata_releases WHERE pack IS NULL"))).scalar() == 0


async def test_roll_back_and_forward(client):
    a = await send(client, "16.24")
    b = await send(client, "16.25")
    c = await send(client, "16.25", n=2)
    for r in (a, b):
        await put_out(client, r) if r["id"] != b["id"] else None
    # b was replaced by c before it was out, so it is no target.
    assert (await client.post(f"{ADM}/lines/lol/rollback", json={"to": b["id"]}, headers=A)).status_code == 409
    await put_out(client, c)
    d = await send(client, "16.25", n=3)
    await put_out(client, d)
    r = await client.post(f"{ADM}/lines/lol/rollback", json={"to": c["id"], "note": "wrong"}, headers=A)
    assert r.status_code == 200 and r.json()["current"]["revision"] == 2
    assert await out(client) == [("16.25", 2), ("16.24", 1)]
    await client.post(f"{ADM}/lines/lol/rollback", json={"to": a["id"]}, headers=A)
    assert await out(client) == [("16.24", 1)]
    assert (await client.get(f"{API}/packs/{d['sha256']}")).status_code == 404
    await client.post(f"{ADM}/lines/lol/rollback", json={"to": None}, headers=A)
    assert await out(client) == []
    await put_out(client, d)  # nothing was deleted
    assert await out(client) == [("16.25", 3)]
    events = [e["action"] for e in (await client.get(f"{ADM}/overview", headers=A)).json()["events"]]
    assert events.count("rolled_back") == 3


async def test_lines_do_not_touch_each_other(client):
    lol, tft = await send(client), await send(client, tft=19)
    await put_out(client, lol)
    await put_out(client, tft)
    assert (await client.post(f"{ADM}/lines/lol/rollback", json={"to": tft["id"]}, headers=A)).status_code == 409
    await client.post(f"{ADM}/lines/tft-19/rollback", json={"to": None}, headers=A)
    assert await out(client) == [("16.25", 1)]


async def test_handing_in_twice(client):
    r = await send(client)
    assert (await send(client))["id"] == r["id"]
    await client.post(f"{ADM}/releases/{r['id']}/reject", json={"note": "no"}, headers=A)
    assert (await send(client))["status"] == "rejected"  # stays rejected
    await put_out(client, r, status=409)
    bad = await send(client, "16.26", ready=False)
    again = await send(client, "16.26")
    assert bad["status"] == "failed" and again["status"] == "ready" and again["revision"] == 2


async def test_mechanic_switched_off_for_everybody_and_kept(client):
    a = await send(client, "16.24")
    assert (await client.post(f"{ADM}/releases/{a['id']}/mechanics", json={"id": "drop table", "action": "disable"}, headers=A)).status_code == 422
    assert (await client.post(f"{ADM}/releases/{a['id']}/mechanics", json={"id": "item:1", "action": "approve"}, headers=A)).status_code == 409
    await put_out(client, a)
    await client.get(f"{API}/manifest")  # cached
    await client.post(f"{ADM}/releases/{a['id']}/mechanics", json={"id": "item:3153", "action": "disable"}, headers=A)
    assert (await client.get(f"{API}/manifest")).json()["releases"][0]["disabled"] == ["item:3153"]
    assert (await send(client, "16.25"))["disabled"] == ["item:3153"]


async def test_publishing_clears_answers_about_the_newest_patch(client, app):
    redis = app.state.redis
    for k in ("meta:tierlist:ranked:latest", "meta:tierlist:ranked:16.24", "ddragon:static:v3"):
        await redis.set(k, "x")
    await put_out(client, await send(client))
    assert await redis.get("meta:tierlist:ranked:latest") is None and await redis.get("ddragon:static:v3") is None
    assert await redis.get("meta:tierlist:ranked:16.24") == "x"


async def test_overview(client, http_routes):
    http_routes["ddragon.leagueoflegends.com/api/versions.json"] = (200, ["16.25.1", "16.24.1"])
    o = (await client.get(f"{ADM}/overview", headers=A)).json()
    assert o["lines"] == [] and o["last_check"] is None and o["newest"] == "16.25.1"
    c = {"patch": "16.25", "ddragon": "16.25.1", "build": None, "note": "waiting", "bundled": {"lol": "16.24", "tft-19": "16.24"}, "lines": {}}
    assert (await client.post(f"{API}/worker/checkins", json=c, headers=W)).status_code == 201
    assert (await client.post(f"{API}/worker/checkins", json=c | {"run_url": "javascript:alert(1)"}, headers=W)).status_code == 422
    o = (await client.get(f"{ADM}/overview", headers=A)).json()
    assert [(x["line"], x["newer"], x["bundled"]) for x in o["lines"]] == [("lol", "16.25", "16.24"), ("tft-19", "16.25", "16.24")]
    r = await send(client)
    o = (await client.get(f"{ADM}/overview", headers=A)).json()
    assert [x["id"] for x in o["lines"][0]["waiting"]] == [r["id"]]
    assert {m["status"] for m in o["statistics"]} == {"outdated"}


async def test_dashboard_page(client):
    r = await client.get("/admin/gamedata")
    assert r.status_code == 200 and "script-src 'self'" in r.headers["content-security-policy"] and "frame-ancestors 'none'" in r.headers["content-security-policy"]
    assert "<script>" not in r.text and "style=" not in r.text
    assert (await client.get("/admin/gamedata.js")).headers["content-type"].startswith("text/javascript")
    assert (await client.get("/admin/../config.py")).status_code == 404 and (await client.get("/admin/config.py")).status_code == 422
