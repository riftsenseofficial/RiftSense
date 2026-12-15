from app.routers.ads import DISCORD_URL, sponsor_ads


async def test_ads_default_list_is_public(client):
    r = await client.get("/api/v1/ads")
    assert r.status_code == 200
    body = r.json()
    assert body["rotate_seconds"] == 15
    kinds = [a["kind"] for a in body["ads"]]
    assert kinds[:3] == ["pro", "discord", "founder"]
    discord = next(a for a in body["ads"] if a["kind"] == "discord")
    assert discord["url"] == DISCORD_URL


def test_sponsors_only_https_and_need_a_link():
    ads = sponsor_ads([
        {"id": "ok", "title": "Partner", "url": "https://example.com/x", "image_url": "https://example.com/i.png"},
        {"id": "http", "title": "Bad", "url": "http://example.com"},
        {"id": "js", "title": "Bad", "url": "javascript:alert(1)"},
        {"id": "nolink", "title": "No link"},
        {"title": "no id", "url": "https://example.com"},
        "not a dict",
    ])
    assert [a.id for a in ads] == ["ok"]
    assert ads[0].kind == "sponsor"


def test_sponsor_cannot_pose_as_own_banner():
    ads = sponsor_ads([{"id": "x", "kind": "pro", "title": "Fake", "url": "https://example.com"}])
    assert ads[0].kind == "sponsor"
