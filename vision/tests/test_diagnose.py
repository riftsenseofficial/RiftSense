"""The diagnostics screen and the comparison with confirmed values."""

import json
import subprocess
import sys

import synth

from riftsense_vision import diagnose, video
from riftsense_vision.dataset import Dataset
from riftsense_vision.ocr import create


def ask(command, **q):
    # stdin stays open until the answer: closing it means "stop"
    with subprocess.Popen([sys.executable, "-m", "riftsense_vision", command], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, encoding="utf-8") as p:
        p.stdin.write(json.dumps(q) + "\n")
        p.stdin.flush()
        last = next(m for m in map(json.loads, p.stdout) if m["type"] != "progress")
    assert last["type"] == "result", last
    return last["data"]


def test_one_picture_with_everything_seen_and_its_cost(tmp_path):
    f = synth.video(tmp_path / "l.mp4", [(6, synth.lol(clock=754, kda=(3, 2, 5), cs=112, gold=1265))])
    r = ask("diagnose", path=str(f), data_dir=str(tmp_path / "d"), game="lol", t=3, id="r", profile="r-lol")
    got = {x["field"]: x for x in r["fields"]}
    assert (got["clock"]["value"], got["kda"]["value"], got["cs"]["value"], got["gold"]["value"]) == ("12:34", "3/2/5", "112", "1265")
    assert got["kda"]["raw"] and got["kda"]["confidence"] > 0.6 and got["kda"]["region"]
    a, b = video.load_image(r["original"]), video.load_image(r["annotated"])
    assert a.shape == b.shape and (a != b).any()
    u = r["usage"]
    assert set(u["steps_ms"]) == {"picture", "text", "objects"} and u["total_ms"] > 0 and u["memory_bytes"] > 50 << 20 and u["cpu_percent"] >= 0
    assert ask("diagnose", path=str(f), data_dir=str(tmp_path / "d"), game="lol", t=4, id="r", profile="r-lol")["saved_regions"]


def test_drawn_pictures_never_count_as_real_accuracy(tmp_path):
    f = synth.video(tmp_path / "l.mp4", [(6, synth.lol(clock=754, kda=(3, 2, 5), cs=112, gold=1265))])
    r = ask("diagnose", path=str(f), data_dir=str(tmp_path / "d"), game="lol", t=3, id="r", profile="r-lol")
    box = {x["field"]: x["region"] for x in r["fields"]}
    d = Dataset(tmp_path / "set")
    s = d.add_source(f, "lol", rights="own_recording", synthetic=True)
    (p,) = d.add_frames(s, f, [3])
    d.add_label(p, "kda", "9/9/9", box["kda"], detected="3/2/5", single=True)
    d.add_label(p, "kda", "3 / 2 / 5", box["kda"], detected="3/2/5", single=True)   # answered again: the last one counts
    wrong = d.add_label(p, "cs", "113", box["cs"], detected="112", single=True)
    d.add_label(p, "gold", diagnose.NOT_SHOWN, box["gold"], detected="1265", single=True)
    d.add_label(p, "level", "9", None, detected="none", single=True)   # its place was not found
    d.add_source(f, "lol", rights="own_recording")   # adding it again does not make it real
    assert d.m.labels[wrong].corrected_from == "112"
    e = diagnose.evaluate(d, create("rapidocr"))
    assert (e["real"]["confirmed"], e["real"]["share_right"]) == (0, None)
    assert {x["field"]: x["verdict"] for x in e["rows"]} == {"kda": "right", "cs": "wrong", "gold": "invented", "level": "missed"}
    assert (e["drawn"]["confirmed"], e["drawn"]["right"], e["drawn"]["share_right"], e["drawn"]["pictures"]) == (4, 1, 0.25, 1)


def test_tft_picture(tmp_path):
    f = synth.video(tmp_path / "t.mp4", [(6, synth.tft("3-2", 6, (18, 36), 50, 80, units=[("own", 4, 1, 1, 1, []), ("own", 1, 4, 1, 1, [])]))])
    r = ask("diagnose", path=str(f), data_dir=str(tmp_path / "d"), game="tft", t=3, id="r")
    got = {x["field"]: x["value"] for x in r["fields"]}
    assert (got["stage"], got["level"], got["xp"], got["gold"], got["health"]) == ("3-2", "6", "18/36", "50", "80")
    assert sum(o["kind"] == "unit" for o in r["objects"]) == 2
