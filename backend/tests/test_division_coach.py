"""Phase 2 of the smarter Coach: advice by division, same-division benchmarks, and tracking the
same mistake from game to game per mode and champion."""

from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert

from app.models import DivisionPick, MatchSummary
from app.services import divisions, knowledge, lessons
from app.services.meta_collector import MetaCollector, division_buckets, division_rows
from tests.conftest import auth, paid_user
from tests.test_meta_tierlist import EU, EUW, match

URL = "/api/v1/coach/division"


# ---- tiers ----------------------------------------------------------------

def test_tiers_groups_and_ladder():
    assert divisions.normalize("gold") == "GOLD" and divisions.normalize("wood") is None
    assert divisions.group_of("SILVER") == "low" and divisions.group_of("EMERALD") == "mid"
    assert divisions.group_of("MASTER") == "high" and divisions.group_of("CHALLENGER") == "apex"
    assert divisions.tier_ladder("GOLD") == [("Gold", ["GOLD"]), ("Gold do Emerald", ["GOLD", "PLATINUM", "EMERALD"])]
    # Grandmaster and Challenger are one stored sample, so their ladder has one step.
    assert divisions.tier_ladder("CHALLENGER") == [("Challenger", ["APEX"])]


def test_every_division_group_has_number_free_lessons():
    for group in divisions.GROUPS:
        found = [les for les in lessons.LESSONS if f"div_{group}" in les.tags]
        assert found, group
        assert not any(ch.isdigit() for les in found for ch in les.title + les.text)


# ---- collector ------------------------------------------------------------

def test_division_rows_and_buckets():
    rows = division_rows(match("EUW1_1"), "euw1", "GOLD")
    assert len(rows) == 10 and {r["tier"] for r in rows} == {"GOLD"}
    ahri = next(r for r in rows if r["champion"] == "Ahri")
    assert ahri["role"] == "MIDDLE" and ahri["cs"] == 200 and ahri["deaths"] == 5 and ahri["win"] is True
    assert division_rows(match("EUW1_2", queue=450), "euw1", "GOLD") == []  # ranked solo only
    assert division_rows(match("EUW1_3", duration=120), "euw1", "GOLD") == []  # remake
    b = division_buckets(["GOLD", "MASTER", "CHALLENGER"])
    assert b[:4] == [("GOLD", "I"), ("GOLD", "II"), ("GOLD", "III"), ("GOLD", "IV")] and b[4] == ("MASTER", "I")
    assert len(b) == 5  # Challenger comes from the apex sample


async def test_collector_samples_divisions_with_the_same_pacer(app, settings, http_routes):
    from tests.riot_fixtures import ddragon_routes

    settings.meta_platforms = ["euw1"]
    settings.meta_players_per_cycle = 1
    settings.meta_request_interval = 0
    settings.meta_division_tiers = ["GOLD"]
    settings.meta_division_players_per_cycle = 1
    http_routes.update(ddragon_routes())
    http_routes[f"{EUW}/lol/league/v4/challengerleagues/by-queue/RANKED_SOLO_5x5"] = (200, {"entries": [{"puuid": "apex1"}]})
    http_routes[f"{EUW}/lol/league/v4/entries/RANKED_SOLO_5x5/GOLD/I"] = (200, [{"puuid": "g1"}, {"puuid": "g2"}])
    http_routes[f"{EU}/lol/match/v5/matches/by-puuid/apex1/ids"] = (200, ["EUW1_50"])
    http_routes[f"{EU}/lol/match/v5/matches/by-puuid/g1/ids"] = (200, ["EUW1_60", "EUW1_61"])
    for mid in ("EUW1_50", "EUW1_60", "EUW1_61"):
        http_routes[f"{EU}/lol/match/v5/matches/{mid}"] = (200, match(mid))

    st = app.state
    collector = MetaCollector(settings, st.riot, st.ddragon, st.redis, st.sessionmaker)
    await collector.run_cycle()
    async with st.sessionmaker() as s:
        rows = dict((await s.execute(
            select(DivisionPick.tier, func.count(func.distinct(DivisionPick.match_id))).group_by(DivisionPick.tier)
        )).all())
    assert rows == {"APEX": 1, "GOLD": 2}
    assert collector.pacer.interval == settings.meta_request_interval  # one pacer for both samples


# ---- benchmark + comparison -----------------------------------------------

async def seed_division(app, *, tier="GOLD", platform="euw1", games=24, deaths=6, cs=150, vision=15, role="MIDDLE",
                        champion="Ahri", start=0):
    rows = []
    for n in range(games):
        rows.append(dict(match_id=f"EUW1_{8000 + start + n}", slot=0, platform=platform, tier=tier, patch="16.23",
                         queue_id=420, role=role, champion=champion, win=n % 2 == 0, duration_seconds=1800,
                         kills=4, deaths=deaths + (n % 3) - 1, assists=6, cs=cs, vision_score=vision, gold_earned=12000,
                         played_at=datetime(2026, 12, 10, tzinfo=UTC)))
    async with app.state.sessionmaker() as s:
        await s.execute(insert(DivisionPick), rows)
        await s.commit()


async def my_games(app, uid, n=5, *, deaths=9, cs=90, vision=12, champion="Ahri", role="MIDDLE", queue=420,
                   prefix="EUW1_7"):
    now = datetime.now(UTC)
    async with app.state.sessionmaker() as s:
        await s.execute(insert(MatchSummary), [dict(
            match_id=f"{prefix}{i:03d}", user_id=uid, patch="16.23", queue_id=queue, role=role, champion=champion,
            opponent_champion="Zed", items=[], win=False, duration_seconds=1800, played_at=now - timedelta(hours=i),
            kills=3, deaths=deaths, assists=4, cs=cs, vision_score=vision, gold_earned=10000) for i in range(n)])
        await s.commit()


async def test_benchmark_prefers_champion_then_role_and_widens_tier(app):
    await seed_division(app, games=24)
    await seed_division(app, tier="PLATINUM", games=24, champion="Lux", start=100)
    async with app.state.sessionmaker() as s:
        b = await divisions.benchmark(s, "GOLD", role="MIDDLE", champion="Ahri", platform="euw1", min_games=20)
        lux = await divisions.benchmark(s, "GOLD", role="MIDDLE", champion="Lux", platform="euw1", min_games=20)
        none = await divisions.benchmark(s, "IRON", role="MIDDLE", platform="euw1", min_games=20)
    assert b.champion == "Ahri" and b.games == 24 and b.tier_label == "Gold" and b.scope.level == "platform"
    cs = next(x for x in b.stats if x.metric == "cs_per_min")
    assert cs.median == 5.0  # 150 CS in 30 minutes
    # Lux has games only in Platinum: Gold alone has none of her, so the Gold-Emerald group is used.
    assert lux.champion == "Lux" and lux.tier_label == "Gold do Emerald"
    assert none is None  # Iron has no games and is never compared with Gold


async def test_division_route_compares_with_same_division(client, app):
    uid = await paid_user(client)
    await seed_division(app, games=24)
    await my_games(app, uid, deaths=9, cs=90)
    r = await client.get(URL, params={"tier": "gold", "role": "MIDDLE", "champion": "Ahri", "platform": "euw1"},
                         headers=auth(uid))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["tier"] == "GOLD" and body["group"] == "mid" and body["benchmark"]["games"] == 24
    by = {c["metric"]: c for c in body["comparisons"]}
    assert by["deaths"]["verdict"] == "worse" and by["cs_per_min"]["verdict"] == "worse"
    assert by["cs_per_min"]["mine"] == 3.0 and by["cs_per_min"]["median"] == 5.0
    assert body["focus"] in ("deaths", "farming")
    assert body["focus_order"][0] == "objective"
    assert any("div_mid" in les["tags"] for les in body["lessons"])
    # Every number in the texts comes from the two tables.
    sources = [str(v) for c in body["comparisons"] for v in (c["mine"], c["median"], c["top"])]
    assert all(knowledge.grounded(c["text"].replace("25 %", ""), sources) for c in body["comparisons"])


async def test_division_route_without_data_or_rank(client, app, http_routes):
    uid = await paid_user(client)
    r = (await client.get(URL, params={"tier": "IRON"}, headers=auth(uid))).json()
    assert r["benchmark"] is None and r["note"] and r["focus"] == "deaths"  # what decides Iron games
    assert any("div_low" in les["tags"] for les in r["lessons"])
    # No tier from the app and no PUUID on the account: no guessing.
    r = (await client.get(URL, headers=auth(uid))).json()
    assert r["tier"] is None and "Rang nije poznat" in r["note"]
    # ARAM has no divisions.
    r = (await client.get(URL, params={"tier": "GOLD", "mode": "aram"}, headers=auth(uid))).json()
    assert r["tier"] is None and "ARAM" in r["note"]
    assert (await client.get(URL, params={"tier": "WOOD"}, headers=auth(uid))).status_code == 422


async def test_rank_is_read_from_riot_and_cached(client, app, http_routes):
    uid = await paid_user(client)
    async with app.state.sessionmaker() as s:
        from app.models import User
        u = await s.get(User, uid)
        u.riot_puuid = "puuid-x"
        await s.commit()
    calls = []

    def entries(req):
        calls.append(1)
        return 200, [{"queueType": "RANKED_FLEX_SR", "tier": "DIAMOND", "rank": "I"},
                     {"queueType": "RANKED_SOLO_5x5", "tier": "SILVER", "rank": "II"}]

    http_routes[f"{EUW}/lol/league/v4/entries/by-puuid/puuid-x"] = entries
    for _ in range(2):
        r = (await client.get(URL, params={"platform": "euw1"}, headers=auth(uid))).json()
        assert r["tier"] == "SILVER" and r["division"] == "II" and r["group"] == "low"
    assert len(calls) == 1


# ---- mistake tracking ------------------------------------------------------

async def add(client, uid, text, category, match_id, champion="Ahri", mode=None):
    r = await client.post("/api/v1/coach/memory/mistakes", headers=auth(uid), json={
        "text": text, "category": category, "match_id": match_id, "champion": champion, "mode": mode})
    assert r.status_code == 201, r.text


async def test_tracking_streak_and_fixed_per_champion_and_mode(client, app):
    uid = await paid_user(client)
    await my_games(app, uid, n=6)  # EUW1_7000 (newest) ... EUW1_7005
    # Deaths in the 3 newest games in a row; vision only in the 3 older ones (fixed since).
    for i in range(3):
        await add(client, uid, "Previše smrti", "deaths", f"EUW1_7{i:03d}")
    for i in range(3, 6):
        await add(client, uid, "Malo visiona", "vision", f"EUW1_7{i:03d}")
    await add(client, uid, "ARAM smrti", "deaths", "EUW1_9999", mode="aram")
    r = await client.get("/api/v1/coach/mistakes/tracking", headers=auth(uid))
    assert r.status_code == 200, r.text
    (ahri,) = r.json()
    assert ahri["champion"] == "Ahri" and ahri["games"] == 6
    by = {c["category"]: c for c in ahri["categories"]}
    assert by["deaths"]["streak"] == 3 and "3 zadnja meča zaredom" in by["deaths"]["text"]
    assert by["vision"]["fixed"] is True and by["vision"]["streak"] == 0
    aram = (await client.get("/api/v1/coach/mistakes/tracking", params={"mode": "aram"}, headers=auth(uid))).json()
    assert [c["categories"][0]["category"] for c in aram] == ["deaths"] and aram[0]["games"] == 1

    # Progress counts clean analysed games too, and can be narrowed to one champion.
    p = (await client.get("/api/v1/coach/progress", params={"window": 3, "champion": "Ahri"},
                          headers=auth(uid))).json()
    assert p["games"] == 6
    vis = next(c for c in p["categories"] if c["category"] == "vision")
    assert vis["recent"] == 0 and vis["previous"] == 3 and vis["trend"] == "better"


def test_track_pure_function():
    now = datetime(2026, 12, 20, tzinfo=UTC)

    class M:
        def __init__(self, cat, mid, champ):
            self.category, self.match_id, self.champion, self.created_at = cat, mid, champ, now

    played = [(f"m{i}", "Zed" if i % 2 else "Ahri", now - timedelta(hours=i)) for i in range(4)]
    out = knowledge.track([M("farming", "m0", "Ahri"), M("farming", "m2", "Ahri")], played=played)
    ahri = next(t for t in out if t.champion == "Ahri")
    assert ahri.categories[0].streak == 2 and ahri.summary.startswith("Ahri: farma u 2")
    zed = next(t for t in out if t.champion == "Zed")
    assert zed.categories == [] and zed.games == 2


async def test_brief_reminds_of_a_mistake_that_keeps_coming_back(client, app, http_routes):
    from tests.riot_fixtures import ddragon_routes

    http_routes.update(ddragon_routes())
    uid = await paid_user(client)
    await my_games(app, uid, n=3)
    for i in range(2):
        await add(client, uid, "Previše smrti", "deaths", f"EUW1_7{i:03d}")
    b = (await client.get("/api/v1/coach/brief", params={"champion": "Ahri", "role": "MIDDLE", "platform": "euw1"},
                          headers=auth(uid))).json()
    assert b["recurring"] == ["Ahri: previše smrti u 2 zadnja meča zaredom."]
    zed = (await client.get("/api/v1/coach/brief", params={"champion": "Zed", "platform": "euw1"},
                            headers=auth(uid))).json()
    assert zed["recurring"] == []
