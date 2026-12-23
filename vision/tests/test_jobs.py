"""Files, whole jobs, stopping and going on, and the dataset."""

import json
import subprocess
import sys
from pathlib import Path

import pytest
import synth

from riftsense_vision import analyze, video
from riftsense_vision.dataset import Dataset

U = [("own", 4, 1, 1, 1, []), ("own", 4, 7, 2, 1, []), ("own", 1, 4, 1, 1, [])]
FOE = [("opponent", 1, 3, 1, 1, []), ("opponent", 4, 5, 2, 0.4, [])]


@pytest.fixture(scope="module")
def tft_video(tmp_path_factory):
    f = tmp_path_factory.mktemp("v") / "snimak čas.mp4"
    return synth.video(f, [
        (10, synth.tft("2-1", 4, (2, 10), 12, 100, units=U)), (10, synth.tft("2-1", 4, (2, 10), 12, 100, units=U + FOE)),
        (10, synth.tft("2-2", 5, (0, 20), 20, 92, units=U)), (6, synth.tft(None, None, None, None, None, message="7th Place"))])


def test_formats(tmp_path):
    img = synth.lol(size=(1280, 720))
    for name, codec in (("a.mp4", "mp4v"), ("a.mkv", "mp4v"), ("a.mov", "mp4v"), ("a.avi", "MJPG")):
        f = synth.video(tmp_path / name, [(3, img)], codec=codec)
        i = video.probe(f)
        assert (i.width, i.height, i.fps, i.container) == (1280, 720, 2, name[2:]) and i.duration == pytest.approx(3, abs=0.6)
        assert i.recorded_at is None or i.recorded_at_source == "container"
        assert video.frame_at(f, 1.5) is not None
        assert len(list(video.Sampler(str(f), interval=1.0))) == 3


def test_refuses_bad_and_unfinished_files(tmp_path):
    (tmp_path / "x.txt").write_text("a")
    (tmp_path / "x.mp4").write_bytes(b"not a video")
    (tmp_path / "e.mp4").touch()
    growing = tmp_path / "g.mp4"
    growing.write_bytes(b"1")
    code = lambda f, **k: pytest.raises(video.VideoError, video.ensure_completed, f, **k).value.code
    assert code(tmp_path / "none.mp4") == "not_found" and code(tmp_path / "x.txt") == "unsupported" and code(tmp_path / "e.mp4") == "empty"
    assert code(growing, sleep=lambda s: growing.write_bytes(b"12")) == "still_recording"
    assert pytest.raises(video.VideoError, video.probe, tmp_path / "x.mp4").value.code == "unreadable"


def test_damaged_file_gives_what_can_be_read(tmp_path):
    f = synth.video(tmp_path / "a.avi", [(20, synth.lol(size=(1280, 720)))], codec="MJPG")
    raw = bytearray(f.read_bytes())
    raw[len(raw) // 2: len(raw) // 2 + 4000] = b"\x00" * 4000
    f.write_bytes(raw[: len(raw) * 9 // 10])
    assert len(list(video.Sampler(str(f), interval=1.0))) >= 8


def test_whole_tft_job(ocr, tft_video, tmp_path):
    stages = []
    (r,) = analyze.run(str(tft_video), analyze.Options("tft", data_dir=tmp_path), ocr, lambda s, p: stages.append(s))
    kinds = [e.kind for e in r.events]
    assert {"round", "level_up", "health_loss", "gold_change", "combat", "elimination"} <= set(kinds)
    loss = next(e for e in r.events if e.kind == "health_loss")
    assert (loss.before, loss.after, loss.stage) == (100, 92, "2-2") and loss.t == pytest.approx(20, abs=1.1)
    fight = next(e for e in r.events if e.kind == "combat")
    assert fight.t == pytest.approx(10, abs=1.1) and fight.t_end == pytest.approx(19, abs=1.1)
    assert next(e for e in r.events if e.kind == "elimination").after == {"placement": 7}
    assert {"calibrating", "reading", "checking"} <= set(stages)
    assert any(b.phase == "combat" and b.opponent_units for b in r.boards) and r.boards[0].stage == "2-1"
    assert "combat" in {c["label"] for c in r.fields["_clips"]["list"]}
    assert not list((tmp_path / "jobs").iterdir())


def test_whole_lol_job(ocr, tmp_path):
    frames = [(1, synth.lol(clock=600 + i, kda=(1, 0, 0) if i < 8 else (1, 1, 0), hp=(1800, 1890) if i < 4 else (700, 1890) if i < 8 else (0, 1890), size=(1920, 1080))) for i in range(14)]
    (r,) = analyze.run(str(synth.video(tmp_path / "l.mp4", frames)), analyze.Options("lol", data_dir=tmp_path), ocr)
    by = {e.kind: e for e in r.events}
    assert by["death"].game_clock == pytest.approx(608, abs=1.1) and by["death"].before == [1, 0, 0]
    drops = [e.after for e in r.events if e.kind == "health_drop"]
    assert drops[0] == pytest.approx(0.37, abs=0.02)
    clip = next(c for c in r.fields["_clips"]["list"] if c["label"] == "death")
    assert clip["start"] == 0 and clip["marks"][0] == pytest.approx(8, abs=1.1)


def test_stop_and_go_on(ocr, tft_video, tmp_path):
    o = analyze.Options("tft", data_dir=tmp_path)
    count = [0]

    def stop():
        count[0] += 1
        return count[0] > 22

    with pytest.raises(video.Cancelled):
        analyze.run(str(tft_video), o, ocr, cancelled=stop)
    (part,) = (tmp_path / "jobs").iterdir()
    lines = len(part.read_text("utf-8").splitlines())
    assert lines >= 5
    with part.open("a", encoding="utf-8") as f:
        f.write('{"t": 99, "f": {"sta')  # as if the computer went off while writing
    seen = []
    (r,) = analyze.run(str(tft_video), o, ocr, lambda s, p: seen.append(p) if s == "reading" else None)
    assert seen[0] > (lines - 1) / 36 and r.range[0] < 1 and "health_loss" in {e.kind for e in r.events}


def test_the_same_recording_is_read_once(ocr, tft_video, tmp_path, monkeypatch):
    o = analyze.Options("tft", data_dir=tmp_path, profile="0123456789abcdef-tft", interval=2)
    reads, samples = [], analyze.samples
    monkeypatch.setattr(analyze, "samples", lambda *a: (reads.append(1), samples(*a))[1])
    (a,), (b,) = analyze.run(str(tft_video), o, ocr), analyze.run(str(tft_video), o, ocr)
    assert len(reads) == 1 and [e.model_dump(exclude={"id"}) for e in a.events] == [e.model_dump(exclude={"id"}) for e in b.events] and a.samples == b.samples
    (kept,) = (tmp_path / "jobs").iterdir()
    assert kept.name.startswith("0123456789abcdef-tft.") and kept.name.endswith(".done.jsonl")
    (tmp_path / "models").mkdir()
    (tmp_path / "models" / "units.npz").write_bytes(b"new examples")
    analyze.run(str(tft_video), o, ocr)
    assert len(reads) == 2, "new examples can give other results"
    monkeypatch.setattr(analyze, "KEEP", 1)
    analyze.run(str(tft_video), analyze.Options("tft", data_dir=tmp_path, profile="0123456789abcdef-tft", interval=3), ocr)
    assert len(list((tmp_path / "jobs").iterdir())) == 1


def test_wrong_game_or_no_game(ocr, tmp_path):
    f = synth.video(tmp_path / "n.mp4", [(6, synth.Canvas("lol").img)])
    e = pytest.raises(video.VideoError, analyze.run, str(f), analyze.Options("lol"), ocr)
    assert e.value.code == "no_interface"


def test_clip_files(tft_video, tmp_path, monkeypatch):
    a = video.extract_clip(tft_video, 2, 6, tmp_path / "c")
    assert video.probe(a["path"]).duration == pytest.approx(4, abs=0.6)
    monkeypatch.setattr(video.shutil, "which", lambda n: None)
    b = video.extract_clip(tft_video, 2, 6, tmp_path / "d")
    assert b["encoder"] == "opencv" and not b["sound"] and Path(b["path"]).stat().st_size > 1000
    assert video.probe(b["path"]).duration == pytest.approx(4, abs=0.6)  # not faster than the recording
    with pytest.raises(video.Cancelled):
        video.extract_clip(tft_video, 2, 6, tmp_path / "e", lambda: True)
    assert not list(tmp_path.glob("e*"))
    with pytest.raises(video.VideoError):
        video.extract_clip(tft_video, 6, 2, tmp_path / "f")


def call(command, request, lines=()):
    p = subprocess.Popen([sys.executable, "-m", "riftsense_vision", command], stdin=subprocess.PIPE, stdout=subprocess.PIPE, cwd=Path(__file__).parents[1], text=True, encoding="utf-8")
    p.stdin.write(json.dumps(request) + "\n" + "".join(lines))
    p.stdin.flush()
    out = [json.loads(x) for x in p.stdout]
    p.stdin.close()
    p.wait(20)
    return out


def test_command_line(tft_video, tmp_path):
    assert call("probe", {"path": str(tft_video)})[-1]["data"]["width"] == 1920
    assert call("probe", {"path": str(tmp_path / "x.mp4")})[-1]["code"] == "not_found"
    assert call("probe", {})[-1]["code"] == "bad_request"
    assert "tft" in call("info", {"data_dir": str(tmp_path)})[-1]["data"]["coverage"]
    out = call("analyze", {"path": str(tft_video), "game": "tft", "data_dir": str(tmp_path), "id": "r1"}, ["cancel\n"])
    assert out[-1]["code"] == "cancelled"


# ------------------------------------------------------------------ dataset

@pytest.fixture
def data(tmp_path):
    d = Dataset(tmp_path / "ds")
    for i in range(6):
        f = synth.video(tmp_path / f"rec{i}.avi", [(2, synth.lol(size=(1280, 720), seed=i, clock=100 + i))], codec="MJPG")
        s = d.add_source(f, "lol", rights="own_recording")
        for k, fr in enumerate(d.add_frames(s, f, [0, 1])):
            d.add_label(fr, "champion", ["Ahri", "Zed"][k], {"x": 0.1, "y": 0.1, "w": 0.2, "h": 0.3})
    return d


def test_one_recording_is_in_one_split(data):
    v = data.publish("v1")
    assert set(v.splits.values()) == {"train", "val", "test"} and sum(v.counts.values()) == 12
    assert all(c % 2 == 0 for c in v.counts.values())  # both frames of a recording stay together
    assert data.splits() == Dataset(data.folder).splits()


def test_detector_labels_need_a_person(data):
    f = next(iter(data.m.frames))
    i = data.add_label(f, "gold", "1200", author="detector", confidence=0.7)
    assert i not in data.publish("v1").labels
    data.correct(i, "1290")
    x = data.m.labels[i]
    assert (x.value, x.corrected_from, x.author, x.confidence) == ("1290", "1200", "person", 1.0)
    assert i in data.publish("v2").labels


def test_versions_are_fixed(data):
    v = data.publish("v1")
    assert data.verify("v1")
    with pytest.raises(ValueError):
        data.publish("v1")
    data.correct(v.labels[0], "Lux")
    assert not data.verify("v1")


def test_export_needs_rights_and_drawn_pictures_never_measure(data, tmp_path):
    data.publish("v1")
    out = data.export_yolo("v1", "champion", tmp_path / "out")
    assert out == {"classes": ["Ahri", "Zed"], "pictures": 12, "boxes": 12} and (tmp_path / "out/data.yaml").exists()
    s = next(iter(data.m.sources))
    data.m.sources[s].synthetic = True
    assert data.splits()[s] == "train"
    data.m.sources[s].rights = "unknown"
    data.publish("v2")
    with pytest.raises(ValueError, match="right"):
        data.export_yolo("v2", "champion", tmp_path / "out2")
    with pytest.raises(ValueError):
        data.add_source(tmp_path / "rec0.avi", "lol", rights="licensed")


def test_removing_a_recording_removes_its_pictures(data):
    s = next(iter(data.m.sources))
    files = [data.folder / f.image for f in data.m.frames.values() if f.source == s]
    data.remove("source", s)
    assert not any(f.exists() for f in files) and len(data.m.labels) == 10
