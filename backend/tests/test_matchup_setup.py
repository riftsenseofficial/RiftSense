"""Phase 3 of the smarter Coach: runes, summoner spells and counter items per lane matchup from our
own sample, plus hand-written lessons for wards, map control and tactics (no numbers)."""

from datetime import UTC, datetime

from sqlalchemy.dialects.postgresql import insert

from app.models import MetaGame, MetaPick
from app.services import knowledge, lessons
from tests.conftest import auth, paid_user
from tests.riot_fixtures import ddragon_routes

URL = "/api/v1/coach/matchup"
ELECTRO = [8112, 8143, 8138, 8106, 8226, 8210, 5008, 5008, 5011]
COMET = [8229, 8226, 8210, 8237, 8143, 8138, 5008, 5008, 5011]


async def seed(app, platform="euw1"):
    """40 Ahri MIDDLE games: 24 vs Zed (16 Electrocute+Sorcery, 12 Flash+Barrier, 18 Zhonya's),
    16 vs Lux (Arcane Comet, Flash+Ignite, no Zhonya's)."""
    games, picks = [], []
    for n in range(40):
        vs_zed = n < 24
        mid = f"EUW1_{5000 + n}"
        win = n % 2 == 0
        games.append(dict(match_id=mid, platform=platform, patch="16.23", queue_id=420, duration_seconds=1800,
                          bans=[], played_at=datetime(2026, 12, 10, tzinfo=UTC)))
        electro = vs_zed and n < 16
        perks, primary, sub = (ELECTRO, 8100, 8200) if electro else (COMET, 8200, 8100)
        spells = [4, 21] if vs_zed and n < 12 else [4, 14]
        items = [3020, 6655] + ([3157] if vs_zed and n < 18 else [3089])
        picks.append(dict(match_id=mid, champion="Ahri", champion_key=103, role="MIDDLE", win=win, spells=spells,
                          perks=perks, primary_style=primary, sub_style=sub, items=items + [2003]))
        picks.append(dict(match_id=mid, champion="Zed" if vs_zed else "Lux", champion_key=238 if vs_zed else 99,
                          role="MIDDLE", win=not win, items=[]))
    async with app.state.sessionmaker() as s:
        await s.execute(insert(MetaGame), games)
        await s.execute(insert(MetaPick), picks)
        await s.commit()


async def test_matchup_setup_counts_runes_spells_and_counter_items(app, http_routes):
    http_routes.update(ddragon_routes())
    await seed(app)
    static = await app.state.ddragon.load()
    async with app.state.sessionmaker() as s:
        m = await knowledge.matchup_setup(s, "Ahri", "MIDDLE", "Zed", static=static, min_games=20, platform="euw1")
    assert m.games == 24 and m.scope.level == "platform"
    top_rune = m.runes[0]
    assert top_rune.name == "Electrocute + Sorcery" and top_rune.games == 16
    assert top_rune.share == round(16 / 24, 4) and top_rune.usual_share == round(16 / 40, 4)
    assert top_rune.more_than_usual and "Electrocute + Sorcery protiv Zed: u 67 % partija (inače 40 %)" in top_rune.text
    spells = {o.name: o for o in m.spells}
    assert spells["Flash + Barrier"].more_than_usual and spells["Flash + Barrier"].games == 12
    # The counter item comes first; potions are never a build.
    assert m.items[0].name == "Zhonya's Hourglass" and m.items[0].more_than_usual
    assert all(o.ids != [2003] for o in m.items)
    # Every number in the texts is counted from the sample.
    for o in m.runes + m.spells + m.items:
        src = [str(round(100 * o.share)), str(round(100 * o.usual_share)), str(o.games),
               knowledge.pct(o.winrate) if o.winrate is not None else ""]
        assert knowledge.grounded(o.text, src), o.text


async def test_too_few_games_gives_no_numbers(app):
    await seed(app)
    async with app.state.sessionmaker() as s:
        m = await knowledge.matchup_setup(s, "Ahri", "MIDDLE", "Yasuo", min_games=20, platform="euw1")
    assert m.games == 0 and m.runes == m.spells == m.items == [] and "premalo" in m.note


async def test_matchup_route_widens_scope_and_adds_lessons(client, app, http_routes):
    http_routes.update(ddragon_routes())
    await seed(app, platform="eun1")  # nothing on EUW itself: the region (Europe) is used
    uid = await paid_user(client)
    r = await client.get(URL, params={"champion": "Ahri", "role": "MIDDLE", "opponent": "Zed", "platform": "euw1"},
                         headers=auth(uid))
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["scope"]["level"] == "region" and body["games"] == 24
    assert body["runes"] and body["spells"] and body["items"]
    topics = {les["topic"] for les in body["lessons"]}
    assert {"vision", "map", "tactics"} <= topics
    assert any("vs_assassin" in les["tags"] for les in body["lessons"])  # Zed is an assassin
    assert (await client.get(URL, params={"champion": "Ahri", "role": "MID", "opponent": "Zed"},
                             headers=auth(uid))).status_code == 422


def test_new_map_tactics_and_ward_lessons_are_number_free():
    for topic in ("map", "tactics"):
        found = [les for les in lessons.LESSONS if les.topic == topic]
        assert len(found) >= 4, topic
        assert not any(ch.isdigit() for les in found for ch in les.title + les.text)
    assert {"ward-ahead", "ward-behind"} <= set(lessons.BY_ID)
    assert all(les.modes == ["summoners_rift"] for les in lessons.LESSONS if les.topic in ("map", "tactics"))
