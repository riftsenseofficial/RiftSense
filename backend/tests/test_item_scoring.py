"""v2.4.0 smart item scoring: pure functions only, no Postgres needed."""

import pytest

from app.services.item_scoring import (
    EnemyComp,
    LiveEnemy,
    bayes_delta,
    corrected_edges,
    explain,
    item_tags,
    live_threat_shares,
    live_weights,
    score_items,
    threat_weights,
)


def test_bayes_delta_shrinks_small_samples():
    # 10/12 = 83 % raw, but 12 games say little: it stays close to the 50 % base.
    shrunk, delta = bayes_delta(10, 12, 0.50)
    assert 0.50 < shrunk < 0.53
    assert delta == pytest.approx(shrunk - 0.50)
    # A big sample keeps most of its edge.
    _, big = bayes_delta(600, 1000, 0.50)
    assert big > 0.06
    # No games: no information, zero delta.
    assert bayes_delta(0, 0, 0.52) == (0.52, 0.0)


def test_bayes_delta_is_relative_to_champion_base():
    # 53 % item win rate on a champion that wins 53 % anyway adds nothing.
    _, delta = bayes_delta(530, 1000, 0.53)
    assert delta == pytest.approx(0.0, abs=1e-9)
    _, worse = bayes_delta(500, 1000, 0.53)
    assert worse < 0


def test_item_tags_curated_and_ddragon():
    assert "anti-heal" in item_tags(3033)  # Mortal Reminder
    assert "anti-burst" in item_tags(3157)  # Zhonya's
    assert item_tags(999999) == frozenset()
    assert item_tags(999999, ["SpellBlock", "Health"]) == frozenset({"magic-resist"})


def test_threat_weights_follow_enemy_comp():
    assert set(threat_weights(EnemyComp()).values()) == {0.0}
    w = threat_weights(EnemyComp(picked=5, ad_share=80, ap_share=20, tanks=2, healers=1, burst=3, mobile=0))
    assert w["armor"] == 1.0
    assert w["magic-resist"] == 0.0
    assert w["anti-tank"] == 1.0
    assert w["anti-heal"] == 0.5
    assert w["anti-burst"] == 1.0
    assert w["mobility"] == 0.0


def test_score_items_prefers_counters_over_small_lucky_samples():
    items = [
        {"id": 3031, "games": 2000, "wins": 1060},  # IE: 53 % on a 51 % champion
        {"id": 3033, "games": 800, "wins": 408},  # Mortal Reminder: 51 %
        {"id": 3036, "games": 14, "wins": 12},  # LDR: lucky 86 % on 14 games
    ]
    neutral = score_items(items, base_wr=0.51)
    assert neutral[0]["id"] == 3031  # most real edge without enemy info
    lucky = next(r for r in neutral if r["id"] == 3036)
    assert lucky["delta"] < 0.01  # 86 % on 14 games is shrunk hard
    healers = score_items(items, base_wr=0.51, weights={"anti-heal": 1.0})
    assert healers[0]["id"] == 3033
    assert healers[0]["answers"] == ["anti-heal"]
    assert healers[0]["threat_bonus"] == pytest.approx(0.04)
    text = explain(healers[0], {"anti-heal": 1.0})
    assert "pp WR vs base" in text and "anti-heal 100 %" in text


def test_live_threat_follows_the_fed_enemy():
    enemies = [
        LiveEnemy("Zed", gold=9000, kills=9, deaths=1, assists=2, ap_share=0, burst=True, mobile=True),
        LiveEnemy("Lux", gold=4000, kills=1, deaths=4, assists=3, ap_share=100),
        LiveEnemy("Soraka", gold=2500, kills=0, deaths=3, assists=8, ap_share=100, healer=True),
        LiveEnemy("Ornn", gold=5000, kills=1, deaths=2, assists=4, ap_share=40, tank=True),
        LiveEnemy("Jinx", gold=5500, kills=2, deaths=3, assists=1, ap_share=0),
    ]
    shares = live_threat_shares(enemies)
    assert shares[0]["champion"] == "Zed"
    assert shares[0]["threat"] > 35
    assert sum(s["threat"] for s in shares) == pytest.approx(100, abs=0.5)
    w = live_weights(enemies)
    assert w["armor"] > w["magic-resist"]
    assert w["anti-burst"] > w["anti-heal"]
    ranked = score_items(
        [{"id": 6333, "games": 500, "wins": 255}, {"id": 3102, "games": 500, "wins": 255}],
        base_wr=0.51,
        weights=w,
    )
    assert ranked[0]["id"] == 6333  # Death's Dance (armor + anti-burst) vs fed Zed


def test_corrected_edges_removes_shared_lift_and_snowball():
    # Same numbers as the TypeScript test (scripts/tests/itemCoach.test.ts): both sides must agree.
    raw = {3031: {"delta": 0.03, "games": 9000}, 6672: {"delta": 0.02, "games": 9000},
           3041: {"delta": 0.12, "games": 500}, 1036: {"delta": 0.01, "games": 100}}
    legendary = {3031, 6672, 3041}
    edges, lift = corrected_edges(raw, lambda i: i in legendary)
    assert lift == pytest.approx(0.025)
    assert edges[3031]["corrected"] == pytest.approx(0.005)
    assert edges[6672]["corrected"] == pytest.approx(-0.005)
    assert edges[3041]["corrected"] == 0.0  # Mejai's: snowball, no credit
    assert edges[1036]["corrected"] == pytest.approx(0.01)  # component: untouched


def test_corrected_edges_without_legendaries_changes_nothing():
    edges, lift = corrected_edges({1036: {"delta": 0.01, "games": 50}}, lambda i: False)
    assert lift == 0.0 and edges[1036]["corrected"] == pytest.approx(0.01)
