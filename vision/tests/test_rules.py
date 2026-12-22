"""Rules that hold without looking at any picture."""

import re
from pathlib import Path

import pytest

from riftsense_vision import events, parse, temporal
from riftsense_vision.clips import Window, plan
from riftsense_vision.models import BoardState, Event, Reading, Region, Status, Unit

PACKAGE = Path(__file__).parents[1] / "riftsense_vision"


def series(field, values, step=1.0, conf=0.95):
    return [Reading(field=field, value=v, raw=str(v), confidence=conf if v is not None else 0, t=i * step, method="test", status=Status.ok if v is not None else Status.empty)
            for i, v in enumerate(values)]


def values(s):
    return [r.value for r in s]


def test_no_live_capture_input_or_process_access():
    code = "\n".join(p.read_text("utf-8") for p in PACKAGE.glob("*.py")).lower()
    for word in ("mss", "imagegrab", "pyautogui", "pynput", "win32api", "sendinput", "readprocessmemory", "openprocess", "dxcam", "ctypes", "videocapture(0"):
        assert not re.search(rf"\b{re.escape(word)}", code), word


def test_only_data_dragon_is_contacted():
    from riftsense_vision import icons
    code = "\n".join(p.read_text("utf-8") for p in PACKAGE.glob("*.py"))
    assert set(re.findall(r"https?://[\w.\-]+", code)) == {"https://ddragon.leagueoflegends.com"}
    with pytest.raises(ValueError):
        icons._get("https://example.com/x")
    with pytest.raises(ValueError):
        icons._get("https://ddragon.leagueoflegends.com.example.com/x")


@pytest.mark.parametrize("kind,raw,value", [
    ("clock", "12:34", 754), ("clock", "12:74", None), ("clock", "O2:l5", 135), ("clock", "1234", None),
    ("stage", "3-2", "3-2"), ("stage", "总1-4", "1-4"), ("stage", "1-6", None), ("stage", "0-3", None), ("stage", "13-2", None),
    ("level_tft", "Lvl. 6", 6), ("level_tft", "6级", 6), ("level_tft", "14", None), ("level_lol", "18", 18), ("level_lol", "31", None),
    ("xp", "18/36", [18, 36]), ("xp", "40/36", None), ("pool", "1,430 / 1,890", [1430, 1890]), ("pool", "1990/1890", None), ("pool", "5/0", None),
    ("kda", "3/2/5", [3, 2, 5]), ("kda", "3/2", None), ("gold", "● 1265", 1265), ("gold_tft", "abc", None), ("health_tft", "173", None),
])
def test_values(kind, raw, value):
    assert parse.KINDS[kind](raw)[0] == value


def test_repaired_letters_cost_confidence():
    assert parse.KINDS["gold"]("5O")[1] < parse.KINDS["gold"]("50")[1]


@pytest.mark.parametrize("text,place", [("4th Place", 4), ("第七名", 7), ("2. mjesto", 2), ("12th", None), ("Level 4", None), ("9th", None)])
def test_placement(text, place):
    assert parse.placement(text) == place


def test_values_that_cannot_go_back_are_marked_not_changed():
    out = temporal.clean("stage", series("stage", ["2-1", "2-1", "7-1", "2-2", "2-2", None, "2-3"]))
    assert values(out) == ["2-1", "2-1", None, "2-2", "2-2", None, "2-3"]
    assert out[2].status == Status.inconsistent and out[2].raw == "7-1"
    assert out[5].status == Status.empty


def test_single_jump_is_refused_but_real_change_stays():
    assert values(temporal.clean("gold", series("gold", [50, 50, 5, 50, 48, 48]))) == [50, 50, None, 50, 48, 48]


def test_clock_must_run_with_the_video():
    assert values(temporal.clean("clock", series("clock", [100, 101, 131, 103, 104]))) == [100, 101, None, 103, 104]


def test_kda_misread_does_not_make_kills():
    s = {"kda": temporal.clean("kda", series("kda", [[1, 0, 0]] * 4 + [[7, 0, 0]] + [[1, 0, 0]] * 3 + [[1, 1, 0]] * 3))}
    assert [e.kind for e in events.lol_events(s, [])] == ["death"]


def test_second_game_in_one_recording():
    cuts = temporal.split_games(series("clock", [1500, 1501, 1502, None, 3, 4, 5, 6, 7]), "clock")
    assert cuts == [4.0]
    assert temporal.split_games(series("clock", [1500, 1501, 3, 1503, 1504, 1505]), "clock") == []


def test_edited_recording_is_noticed():
    assert temporal.looks_edited("tft", {"stage": series("stage", ["2-1"] * 10 + ["4-2"] * 10), "health": []})
    assert not temporal.looks_edited("tft", {"stage": series("stage", ["2-1"] * 40 + ["2-2"] * 40), "health": series("health", [100, 100, 92, 92])})
    assert temporal.looks_edited("lol", {"clock": series("clock", [100, 101, 400, 401])})


def test_lol_events_and_likely_recall():
    n = 60
    hp = [[1000, 1000]] * 10 + [[500, 1000]] * 5 + [[400, 1000]] * 5 + [[1000, 1000]] * 40
    gold = [1500] * 24 + [200] * 36
    inv = lambda items: {"inventory": [{"slot": i + 1, "empty": i >= len(items), "item": items[i] if i < len(items) else None} for i in range(6)]}
    s = {"health": series("health", hp), "gold": series("gold", gold), "clock": series("clock", [600 + i for i in range(n)]), "kda": series("kda", [[0, 0, 0]] * 9 + [[1, 0, 0]] * 51)}
    out = events.lol_events(s, [(20.0, inv(["1055"])), (26.0, inv(["1055", "3047"]))])
    kinds = {e.kind: e for e in out}
    assert kinds["purchase"].after["new"] == ["3047"] and kinds["kill"].game_clock == 609
    assert kinds["recall"].confidence <= events.LIKELY and kinds["fight"].confidence <= events.LIKELY
    assert kinds["health_drop"].before == 1.0


def test_unrecognised_icon_makes_no_purchase():
    a = {"inventory": [{"slot": 1, "empty": True, "item": None}]}
    b = {"inventory": [{"slot": 1, "empty": False, "item": None}]}
    assert events.lol_events({"gold": series("gold", [900, 900, 100, 100])}, [(1.0, a), (3.0, b)]) == []


def unit(row, col, stars=1, items=(), conf=0.95, side="own"):
    return Unit(side=side, row=row, col=col, stars=stars, items=list(items), position_confidence=conf, region=Region(x=0, y=0, w=0.1, h=0.1))


def board(t, units, phase="planning"):
    return BoardState(timestamp_seconds=t, phase=phase, units=units, stage="3-1", level=6)


def test_board_events_need_two_looks():
    a, b = [unit(4, 1), unit(1, 4)], [unit(4, 1, 2, ["Bow"])]
    flicker = [board(0, a), board(3, a), board(6, b), board(9, a), board(12, a)]
    assert events.tft_events({}, flicker, [], []) == []
    real = [board(0, a), board(3, a), board(6, b), board(9, b)]
    out = {e.kind: e for e in events.tft_events({}, real, [], [])}
    assert set(out) == {"unit_upgrade", "item_placed", "board_change"} and out["board_change"].before == {"left": [(1, 4)]}


def test_board_is_not_compared_during_a_fight():
    a, b = [unit(4, 1), unit(1, 4)], [unit(4, 1)]
    out = events.tft_events({}, [board(0, a), board(3, a), board(12, b), board(15, b)], [(t, "combat") for t in range(5, 20)], [])
    assert [e.kind for e in out] == ["combat"]


def test_taken_augment_stays_unknown():
    out = events.tft_events({}, [], [], [(1, ["A one", "B two", "C three"]), (3, ["A 0ne", "B two", "C three"])])
    assert len(out) == 1 and out[0].after["chosen"] is None


def test_clips():
    e = lambda kind, t, end=None: Event(kind=kind, t=t, t_end=end, confidence=0.9, evidence=[])
    out = plan([e("death", 5), e("death", 100), e("death", 112), e("combat", 200, 230), e("gold_change", 300)], 105 + 12)
    assert [(c.start, c.end) for c in out] == [(0, 15), (85, 117)]
    assert plan([e("death", 100)], None, {"death": Window(before=20, after=1)})[0].start == 80
    with pytest.raises(ValueError):
        Window(before=-1, after=0)


def test_unknown_values_are_null_in_the_board_format():
    d = BoardState(timestamp_seconds=840).model_dump(mode="json")
    assert d["game"] == "tft" and d["source"] == "completed_recording"
    assert all(d[k] is None for k in ("stage", "gold", "health", "level", "xp")) and d["units"] == [] and d["confidence"] == 0
