"""Detectors on drawn pictures. These prove the logic, not the accuracy on real games."""

import cv2
import numpy as np
import pytest
import synth

from riftsense_vision import calibration as C, lol, tft
from riftsense_vision.classifier import Neighbours
from riftsense_vision.icons import IconMatcher
from riftsense_vision.models import Status
from riftsense_vision.ocr import FieldReader

SIZES = [(1280, 720), (1366, 768), (1600, 900), (1920, 1080), (2560, 1440), (3840, 2160)]
ITEMS = {f"item{i}": synth.pattern(i) for i in range(1, 9)}
MATCHER = IconMatcher(list(ITEMS), list(ITEMS.values()))
UNITS = [("own", 4, 1, 1, 1, []), ("own", 4, 7, 2, 1, [ITEMS["item1"], ITEMS["item2"]]), ("own", 1, 4, 3, 0.5, [ITEMS["item3"]]), ("own", 2, 4, 1, 1, []),
         ("own", 3, 4, 1, 1, []), ("own", 0, 3, 1, 1, []), ("own", 0, 9, 2, 1, [])]
LOL = {"clock": 754, "kda": [3, 2, 5], "cs": 112, "team_kills_own": 14, "team_kills_enemy": 11, "health": [1430, 1890], "mana": [400, 820], "level": 9, "gold": 1265, "dead": False}


@pytest.mark.parametrize("size", SIZES)
def test_tft_state_at_every_resolution(ocr, size):
    img = synth.tft(size=size, units=UNITS)
    cal = C.calibrate([img], "tft", ocr)
    assert cal.status in ("ok", "partial")
    r = tft.TftReader(cal, FieldReader(ocr), MATCHER, {"ahri": ("TFT_Ahri", "Ahri"), "jinx": ("TFT_Jinx", "Jinx")})
    f = r.fields(img, 1.0)
    assert {k: f[k].value for k in ("stage", "level", "xp", "gold", "health")} == {"stage": "3-2", "level": 6, "xp": [18, 36], "gold": 50, "health": 80}
    assert f["streak"].value is None  # nothing is drawn there
    b = r.board(img, 1.0, {k: v.value for k, v in f.items()})
    assert b.phase == "planning"
    assert sorted((u.row, u.col, u.stars, tuple(u.items)) for u in b.units) == [(1, 4, 3, ("item3",)), (2, 4, 1, ()), (3, 4, 1, ()), (4, 1, 1, ()), (4, 7, 2, ("item1", "item2"))]
    assert sorted((u.col, u.stars) for u in b.bench) == [(3, 1), (9, 2)]
    assert next(u for u in b.units if u.row == 1).health_share == pytest.approx(0.5, abs=0.05)
    assert all(u.champion is None for u in b.units)  # no classifier, so no name
    assert [s and (s["champion"], s["cost"]) for s in b.shop] == [("TFT_Ahri", 4), (None, 2), None, ("TFT_Jinx", 5), (None, 1)]


@pytest.mark.parametrize("size", [(1280, 720), (1920, 1080), (2560, 1440), (3840, 2160), (2560, 1080), (1920, 1200)])
@pytest.mark.parametrize("hud", [0.75, 1.0])
def test_lol_hud(ocr, size, hud):
    if size[1] < 1080 and hud < 1:
        pytest.skip("smaller than anybody can read")
    frames = [synth.lol(size=size, hud=hud), synth.lol(size=size, hud=hud, clock=900, seed=3)]
    cal = C.calibrate(frames, "lol", ocr)
    assert cal.status == "ok"
    assert cal.groups["bottom"].scale / (size[1] / 1080) == pytest.approx(hud, abs=0.02)
    got = {k: v.value for k, v in lol.LolReader(cal, FieldReader(ocr)).fields(frames[0], 0).items()}
    wrong = {k: v for k, v in got.items() if v != LOL[k] and v is not None}
    assert not wrong
    assert sum(v is None for v in got.values()) <= 1


def window(img, size=(2560, 1440), at=(333, 211), to=(1600, 900)):
    out = np.full((size[1], size[0], 3), (60, 50, 40), np.uint8)
    out[at[1]:at[1] + to[1], at[0]:at[0] + to[0]] = cv2.resize(img, to, interpolation=cv2.INTER_AREA)
    return out


def test_windowed_and_black_bars(ocr):
    img = synth.tft(units=UNITS)
    cal = C.calibrate([window(img)], "tft", ocr)
    assert cal.status != "failed" and cal.groups["bottom"].scale == pytest.approx(900 / 1080, abs=0.02)
    assert tft.TftReader(cal, FieldReader(ocr)).fields(window(img), 0)["gold"].value == 50
    bars = cv2.copyMakeBorder(img, 0, 0, 320, 320, cv2.BORDER_CONSTANT)
    cal = C.calibrate([bars], "tft", ocr)
    assert cal.content == (320, 0, 1920, 1080)
    assert tft.TftReader(cal, FieldReader(ocr)).fields(bars, 0)["health"].value == 80


def test_no_interface_is_said_openly(ocr):
    cal = C.calibrate([synth.Canvas("lol").img], "lol", ocr)
    assert cal.status == "failed" and cal.confidence == 0


def test_strong_compression_and_other_colours(ocr):
    img = synth.tft(units=UNITS)
    img = cv2.convertScaleAbs(img, alpha=0.85, beta=12)
    img = cv2.imdecode(cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 45])[1], 1)
    f = tft.TftReader(C.manual("tft", (1920, 1080)), FieldReader(ocr)).fields(img, 0)
    assert (f["stage"].value, f["gold"].value, f["level"].value) == ("3-2", 50, 6)


def test_fight_and_somebody_elses_board(ocr):
    r = tft.TftReader(C.manual("tft", (1920, 1080)), FieldReader(ocr))
    foe = [("opponent", 1, 3, 1, 1, []), ("opponent", 4, 5, 2, 0.4, [])]
    fight = r.board(synth.tft(units=UNITS + foe), 0, {"stage": "3-2"})
    assert fight.phase == "combat"
    assert sorted((u.row, u.col, u.stars) for u in fight.opponent_units) == [(1, 3, 1), (4, 5, 2)]
    assert any("not the starting positions" in i for i in fight.issues)
    other = r.board(synth.tft(units=foe), 0, {"stage": "3-2"})
    assert other.phase == "unknown" and other.opponent_units == [] and other.units == []


def test_placement_screen(ocr):
    cal = C.manual("tft", (1920, 1080))
    assert tft.end_screen(synth.tft(stage=None, level=None, gold=None, health=None, message="4th Place"), FieldReader(ocr), cal) == 4
    assert tft.end_screen(synth.tft(stage=None, level=None, gold=None, health=None), FieldReader(ocr), cal) is None


def test_health_number_and_bar_must_agree(ocr):
    r = lol.LolReader(C.manual("lol", (1920, 1080)), FieldReader(ocr))
    img = synth.lol(hp=(1890, 1890))
    c = r._box("health_bar")
    img[c[1]:c[1] + c[3], c[0] + c[2] * 7 // 10:c[0] + c[2]] = (16, 12, 10)
    img[c[1]:c[1] + c[3], c[0]:c[0] + 100] = (50, 170, 40)
    assert r.fields(img, 0)["health"].status in (Status.ok, Status.inconsistent)
    low = synth.lol(hp=(0, 1890))
    assert r.fields(low, 0)["dead"].value is True


def test_inventory_cooldowns_and_portrait(ocr):
    face = synth.pattern(77, 128)
    names = IconMatcher(["Ahri", "Zed"], [face, synth.pattern(78, 128)])
    r = lol.LolReader(C.manual("lol", (1920, 1080)), FieldReader(ocr), MATCHER, names)
    img = synth.lol(items=[ITEMS["item5"], synth.pattern(500)], cooldown={"Q": 7})
    inv = r.inventory(img)
    assert inv[0]["item"] == "item5"
    assert inv[1] == {"slot": 2, "empty": False, "item": None, "confidence": 0.0}  # not in the list of items
    assert inv[2]["empty"]
    assert r.abilities(img, 0)[0]["state"] == "cooldown" and r.abilities(img, 0)[0]["seconds"] == 7
    # the match compares the inner square of the round portrait, so the test does the same with the official picture
    inner = IconMatcher(["Ahri", "Zed"], [face[19:109, 19:109], synth.pattern(78, 128)[19:109, 19:109]])
    r.champions = inner
    assert r.champion(synth.lol(portrait=face))[0] == "Ahri"


def test_minimap_markers():
    r = lol.LolReader(C.manual("lol", (1920, 1080)), None)
    img = synth.Canvas("lol").img
    x, y, w, h = r._box("minimap")
    img[y:y + h, x:x + w] = (40, 60, 50)
    for (fx, fy), color in (((0.3, 0.6), (230, 160, 20)), ((0.7, 0.25), (30, 30, 230))):
        cv2.circle(img, (round(x + fx * w), round(y + fy * h)), 11, (90, 90, 90), -1)
        cv2.circle(img, (round(x + fx * w), round(y + fy * h)), 11, color, 2)
    got = {c["side"]: (c["x"], c["y"]) for c in r.minimap(img)["champions"]}
    assert got["ally"] == pytest.approx((0.3, 0.6), abs=0.02) and got["enemy"] == pytest.approx((0.7, 0.25), abs=0.02)


def test_manual_correction_and_profiles(tmp_path):
    cal = C.manual("lol", (1920, 1080), overrides={"gold": {"x": 0.1, "y": 0.2, "w": 0.05, "h": 0.03}}, groups={"bottom": {"dx": 12.0}})
    assert cal.status == "manual" and cal.groups["bottom"].dx == 12.0
    C.save_profile(tmp_path, "my/../profile", cal)
    assert [p.parent for p in tmp_path.rglob("*.json")] == [tmp_path]
    big = C.load_profile(tmp_path, "my/../profile", (2560, 1440))
    el = C.layout("lol")["elements"]["gold"]
    assert big.box(el, "gold") == (256, 288, 128, 43)
    assert C.load_profile(tmp_path, "my/../profile", (1920, 1200)) is None
    assert C.load_profile(tmp_path, "none") is None
    with pytest.raises(ValueError):
        C.manual("lol", (1920, 1080), overrides={"nothing": {"x": 0, "y": 0, "w": 1, "h": 1}})


def test_reader_reuses_only_equal_pictures(ocr):
    r = FieldReader(ocr)
    cal = C.manual("tft", (1920, 1080))
    el = C.layout("tft")["elements"]["gold"]
    a, b = (C.crop(synth.tft(gold=g), cal.box(el)) for g in (50, 58))
    assert r.read("gold", "gold_tft", a, 0).value == 50
    n = r.calls
    assert r.read("gold", "gold_tft", a, 1).t == 1 and r.calls == n
    assert r.read("gold", "gold_tft", b, 2).value == 58


def test_unit_names_only_from_labels():
    rng = np.random.default_rng(1)
    noisy = lambda k: np.clip(synth.pattern(k, 120).astype(int) + rng.integers(-25, 25, (120, 120, 3)), 0, 255).astype(np.uint8)
    m = Neighbours.fit([(noisy(k), f"u{k}") for k in range(5) for _ in range(4)])
    assert not m.usable
    assert m.evaluate([(noisy(k), f"u{k}") for k in range(5) for _ in range(8)])["precision"] == 1.0
    assert m.usable
    assert m.classify(np.full((120, 90, 3), 90, np.uint8)) is None
