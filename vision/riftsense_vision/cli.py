"""The door between the app and this module.

    riftsense-vision <command>   (the request is one line of JSON on stdin)

Every line on stdout is JSON: ``progress``, then ``result`` or ``error``. A line
with ``cancel`` on stdin, or closing stdin, stops the job. There is no network
access except for the ``assets`` command.
"""

from __future__ import annotations

import json
import sys
import threading
import time
from pathlib import Path
from typing import Any, Callable

from .video import Cancelled, VideoError

_out = threading.Lock()
_stop = threading.Event()


def _say(kind: str, **data: Any) -> None:
    with _out:
        sys.stdout.write(json.dumps({"type": kind, **data}, ensure_ascii=True) + "\n")
        sys.stdout.flush()


class _Progress:
    """At most a few lines a second."""

    def __init__(self):
        self.last, self.stage = 0.0, ""

    def __call__(self, stage: str, p: float) -> None:
        now = time.monotonic()
        if stage != self.stage or now - self.last > 0.25:
            self.last, self.stage = now, stage
            _say("progress", stage=stage, value=round(p, 4))


def _data(q: dict) -> Path:
    return Path(q["data_dir"])


def _ocr():
    from . import hardware, ocr
    hw = hardware.detect()
    return ocr.create("rapidocr", threads=hw["threads"], device=hw["device"])


def cmd_info(q, progress):
    from . import __version__, coverage, hardware
    icons = sorted(p.parent.name for p in (_data(q) / "icons").glob("*/index.*.json")) if q.get("data_dir") else []
    return {"version": __version__, "hardware": hardware.detect(), "coverage": coverage.COVERAGE, "icons": icons}


def cmd_probe(q, progress):
    from .video import ensure_completed, probe
    ensure_completed(q["path"])
    return probe(q["path"]).model_dump(mode="json")


def cmd_calibrate(q, progress):
    """Finds the interface and returns pictures with the regions, for checking by eye."""
    from . import analyze, calibration
    from .video import ensure_completed, frame_at, probe, save_image
    ensure_completed(q["path"])
    info = probe(q["path"])
    o = analyze.Options(game=q["game"], hud_scale=q.get("hud_scale"))
    if q.get("manual"):
        base = calibration.Calibration(**q["manual"]["base"]) if q["manual"].get("base") else None
        cal = calibration.manual(q["game"], (info.width, info.height), base, q["manual"].get("overrides"), q["manual"].get("groups"))
    else:
        cal = analyze.find_interface(q["path"], info, o, _ocr(), lambda p: progress("calibrating", p), _stop.is_set)
    if q.get("profile"):
        calibration.save_profile(_data(q) / "profiles", q["profile"], cal)
    t = q.get("t", (info.duration or 10) / 2)
    img = frame_at(q["path"], t)
    out = {"calibration": cal.model_dump(mode="json"), "t": t, "video": info.model_dump(mode="json"), "preview": None, "regions": {}}
    if img is not None:
        out["preview"] = save_image(_data(q) / "previews" / "calibration.jpg", img, 1600)
        for name, el in calibration.layout(q["game"])["elements"].items():
            out["regions"][name] = {**cal.region(cal.box(el, name)).model_dump(), "group": el["group"], "anchor": bool(el.get("anchor"))}
    return out


def cmd_analyze(q, progress):
    from . import analyze, classifier, clips
    data = _data(q)
    model = classifier.Neighbours.load(data / "models" / "units.npz") if q["game"] == "tft" else None
    o = analyze.Options(game=q["game"], start=float(q.get("start") or 0), end=q.get("end"), interval=min(5.0, max(0.25, float(q.get("interval") or 1))),
                        hud_scale=q.get("hud_scale"), profile=q.get("profile"), data_dir=data, classifier=model if model and model.usable else None,
                        windows={k: clips.Window(**v) for k, v in (q.get("windows") or {}).items()})
    reports = analyze.run(q["path"], o, progress=progress, cancelled=_stop.is_set)
    out = []
    folder = data / "reports"
    folder.mkdir(parents=True, exist_ok=True)
    for r in reports:
        f = folder / f"{q['id']}-{r.game_index}.json"
        tmp = f.with_suffix(".tmp")
        tmp.write_text(r.model_dump_json(), "utf-8")
        tmp.replace(f)
        out.append({"file": str(f), "game_index": r.game_index, "range": r.range, "events": len(r.events), "warnings": r.warnings})
    return {"reports": out}


def cmd_frame(q, progress):
    from .video import frame_at, save_image
    img = frame_at(q["path"], float(q["t"]))
    if img is None:
        raise VideoError("no_frame", "There is no picture at this moment.")
    return {"image": save_image(_data(q) / "previews" / f"frame-{q.get('slot', 0)}.jpg", img, q.get("width", 1920)), "width": img.shape[1], "height": img.shape[0]}


def cmd_diagnose(q, progress):
    """One picture with everything that was seen in it, and what that cost."""
    from . import analyze, calibration, classifier, diagnose
    from .video import ensure_completed, frame_at, probe
    ensure_completed(q["path"])
    data, t = _data(q), float(q["t"])
    info = probe(q["path"])
    ocr = _ocr()
    cal = calibration.load_profile(data / "profiles", q["profile"], (info.width, info.height)) if q.get("profile") else None
    saved = cal is not None
    if cal is None:
        cal = analyze.find_interface(q["path"], info, analyze.Options(game=q["game"]), ocr, lambda p: progress("calibrating", p), _stop.is_set)
        if q.get("profile") and cal.status == "ok":
            calibration.save_profile(data / "profiles", q["profile"], cal)
    progress("reading", 0.0)
    # The first picture loads the models. Without this, that time would look like reading time.
    import numpy as np
    ocr.lines([np.zeros((48, 160, 3), np.uint8)])
    meter = diagnose.Meter()
    img = frame_at(q["path"], t)
    if img is None:
        raise VideoError("no_frame", "There is no picture at this moment.")
    meter.step("picture")
    model = classifier.Neighbours.load(data / "models" / "units.npz") if q["game"] == "tft" else None
    r = diagnose.diagnose(img, t, q["game"], cal, ocr, data / "previews", meter, data / "icons", model if model and model.usable else None)
    return {**r, "video": info.model_dump(mode="json"), "saved_regions": saved}


def cmd_evaluate(q, progress):
    from . import __version__, diagnose, hardware
    from .dataset import Dataset
    r = diagnose.evaluate(Dataset(_data(q) / "dataset"), _ocr(), lambda p: progress("comparing", p), _stop.is_set)
    return {**r, "version": __version__, "hardware": hardware.detect(), "created": time.time()}


def cmd_thumbs(q, progress):
    from .video import frame_at, save_image
    out = []
    times = [float(t) for t in q["times"]][:80]
    for i, t in enumerate(times):
        if _stop.is_set():
            raise Cancelled()
        img = frame_at(q["path"], t)
        out.append({"t": t, "image": save_image(_data(q) / "thumbs" / str(q["id"]) / f"{round(t * 10):07d}.jpg", img, 320) if img is not None else None})
        progress("thumbnails", (i + 1) / len(times))
    return {"thumbs": out}


def cmd_clip(q, progress):
    from .video import extract_clip
    return extract_clip(q["path"], float(q["start"]), float(q["end"]), q["out"], _stop.is_set)


def cmd_playable(q, progress):
    """A copy the app window can play, for MKV and AVI. The picture itself is not changed."""
    from .video import make_playable
    return make_playable(q["path"], _data(q) / "playable" / f"{q['id']}.mp4", _stop.is_set)


def cmd_assets(q, progress):
    from .icons import fetch
    return fetch(_data(q) / "icons", q["version"], q.get("language", "en_US"), lambda p: progress("downloading", p))


def cmd_dataset(q, progress):
    from .dataset import Dataset
    d = Dataset(_data(q) / "dataset")
    action, a = q["action"], q.get("args", {})
    if action == "show":
        return {"manifest": d.m.model_dump(mode="json"), "splits": d.splits()}
    if action == "train_units":
        from .classifier import Neighbours
        model = Neighbours.fit(d.crops(a["version"], "champion", "train"))
        # the threshold is fixed, so val and test are both unseen; test is reported on its own
        val = model.evaluate(d.crops(a["version"], "champion", "val"))
        test = model.evaluate(d.crops(a["version"], "champion", "test"))
        model.save(_data(q) / "models" / "units.npz")
        return {"val": val, "test": test, "used_in_analysis": model.usable}
    if action not in {"add_source", "add_frames", "add_label", "correct", "remove", "publish", "verify", "export_yolo"}:
        raise ValueError(f"unknown action: {action}")
    r = getattr(d, action)(**a)
    return {"value": r.model_dump(mode="json") if hasattr(r, "model_dump") else r}


COMMANDS: dict[str, Callable[[dict, _Progress], Any]] = {n[4:]: f for n, f in globals().items() if n.startswith("cmd_")}


def _watch_stdin() -> None:
    for line in sys.stdin:
        if line.strip() == "cancel":
            break
    _stop.set()


def main() -> int:
    if len(sys.argv) != 2 or sys.argv[1] not in COMMANDS:
        sys.stderr.write(f"usage: riftsense-vision {{{','.join(sorted(COMMANDS))}}} < request.json\n")
        return 2
    for s in (sys.stdin, sys.stdout):
        s.reconfigure(encoding="utf-8")
    try:
        request = json.loads(sys.stdin.readline() or "{}")
        threading.Thread(target=_watch_stdin, daemon=True).start()
        _say("result", data=COMMANDS[sys.argv[1]](request, _Progress()))
        return 0
    except Cancelled:
        _say("error", code="cancelled", message="Stopped.")
    except VideoError as e:
        _say("error", code=e.code, message=str(e))
    except KeyError as e:
        _say("error", code="bad_request", message=f"missing: {e}")
    except (ValueError, TypeError) as e:
        _say("error", code="bad_request", message=str(e)[:500])
    except OSError as e:
        _say("error", code="io", message=e.strerror or "The file could not be read or written.")
    except Exception as e:  # noqa: BLE001 - the app must always get an answer
        import traceback
        traceback.print_exc()
        _say("error", code="internal", message=type(e).__name__)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
