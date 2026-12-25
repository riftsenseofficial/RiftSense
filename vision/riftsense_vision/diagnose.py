"""One picture, looked at closely, and the comparison with values a person confirmed.

``diagnose`` shows everything the module sees in one frame, with what it cost.
``evaluate`` reads every confirmed picture of the dataset again and counts. Drawn
pictures are counted apart from real recordings, and never as accuracy.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Any, Callable, Optional

import cv2
import numpy as np

from .calibration import Calibration, layout
from .dataset import Dataset
from .models import Reading, Status
from .ocr import FieldReader, OcrProvider
from .video import load_image, save_image

NOT_SHOWN = "none"   # what a person confirms when the value is not on the screen
COLOURS = {"ok": (90, 200, 90), "empty": (150, 150, 150), "rejected": (60, 60, 230), "object": (240, 170, 60)}


def show(field: str, value: Any) -> Optional[str]:
    """A value the way the game writes it, so a person can compare it."""
    if value is None:
        return None
    if field == "clock":
        return f"{int(value) // 60}:{int(value) % 60:02d}"
    if isinstance(value, bool):
        return "yes" if value else "no"
    if isinstance(value, (tuple, list)):
        return "/".join(str(v) for v in value)
    return str(value)


def same(a: str, b: str) -> bool:
    plain = lambda s: "".join(s.split()).casefold()  # noqa: E731
    return plain(a) == plain(b)


# ------------------------------------------------------------------ resources

def peak_memory() -> Optional[int]:
    """The most memory this process has used, in bytes."""
    if sys.platform != "win32":
        import resource
        return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * 1024
    import ctypes
    from ctypes import wintypes

    class Counters(ctypes.Structure):
        _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD)] + [
            (n, ctypes.c_size_t) for n in ("PeakWorkingSetSize", "WorkingSetSize", "QuotaPeakPagedPoolUsage", "QuotaPagedPoolUsage",
                                           "QuotaPeakNonPagedPoolUsage", "QuotaNonPagedPoolUsage", "PagefileUsage", "PeakPagefileUsage")]

    c = Counters(cb=ctypes.sizeof(Counters))
    me = ctypes.windll.kernel32.GetCurrentProcess
    me.restype = wintypes.HANDLE
    f = ctypes.windll.psapi.GetProcessMemoryInfo
    f.argtypes = [wintypes.HANDLE, ctypes.c_void_p, wintypes.DWORD]
    return int(c.PeakWorkingSetSize) if f(me(), ctypes.byref(c), c.cb) else None


def gpu() -> Optional[dict[str, Any]]:
    """What the NVIDIA driver says about the whole computer. None = no such card or driver."""
    exe = shutil.which("nvidia-smi")
    if not exe:
        return None
    try:
        r = subprocess.run([exe, "--query-gpu=name,utilization.gpu,memory.used,memory.total", "--format=csv,noheader,nounits"],
                           capture_output=True, text=True, timeout=5, creationflags=0x08000000 if sys.platform == "win32" else 0)
        name, use, used, total = [x.strip() for x in r.stdout.splitlines()[0].split(",")]
        return {"name": name, "percent": float(use), "memory_mb": float(used), "total_mb": float(total)}
    except (OSError, ValueError, IndexError, subprocess.SubprocessError):
        return None


class Meter:
    def __init__(self):
        self.wall, self.cpu, self.steps = time.perf_counter(), time.process_time(), {}
        self._last = self.wall

    def step(self, name: str) -> None:
        now = time.perf_counter()
        self.steps[name], self._last = round((now - self._last) * 1000, 1), now

    def result(self) -> dict[str, Any]:
        wall, cpu = time.perf_counter() - self.wall, time.process_time() - self.cpu
        return {"steps_ms": self.steps, "total_ms": round(wall * 1000, 1),
                # of the whole computer, like in the Task Manager
                "cpu_percent": round(100 * cpu / wall / (os.cpu_count() or 1), 1) if wall > 0 else None,
                "memory_peak_bytes": peak_memory(), "gpu": gpu()}


# --------------------------------------------------------------- one picture

def readings(frame: np.ndarray, t: float, game: str, cal: Calibration, reader: FieldReader) -> dict[str, Reading]:
    from .lol import LolReader
    from .tft import TftReader
    return (TftReader if game == "tft" else LolReader)(cal, reader).fields(frame, t)


def objects(frame: np.ndarray, t: float, game: str, cal: Calibration, reader: FieldReader, icons: Optional[Path], classifier=None) -> list[dict[str, Any]]:
    """Everything that is found as a thing with a place, not as a line of text."""
    from . import board
    from .icons import IconMatcher
    from .lol import LolReader
    load = (lambda g: IconMatcher.load(icons, g)) if icons else (lambda g: None)
    el, out = layout(game)["elements"], []
    place = lambda n: cal.region(cal.box(el[n], n)).model_dump()  # noqa: E731
    if game == "tft":
        found = board.read_units(frame, cal, layout("tft"), load("tft"), classifier)
        for kind in ("units", "bench", "opponent_units"):
            for u in found[kind]:
                where = f"{u.row},{u.col}" if u.row is not None else None
                out.append({"kind": {"units": "unit", "bench": "bench_unit", "opponent_units": "opponent_unit"}[kind], "name": u.champion, "note": where,
                            "confidence": round(u.position_confidence, 3), "region": u.region.model_dump() if u.region else None})
        return out
    r = LolReader(cal, reader, load("lol"), load("lol_champions"), load("lol_spells"))
    champ = r.champion(frame)
    if champ:
        out.append({"kind": "champion", "name": champ[0], "note": None, "confidence": champ[1], "region": place("portrait")})
    for i in r.inventory(frame):
        if not i["empty"]:
            out.append({"kind": "item", "name": i["item"], "note": str(i["slot"]), "confidence": i["confidence"], "region": place(f"item{i['slot']}")})
    m = place("minimap")
    for c in r.minimap(frame)["champions"]:
        k = 0.045
        x, y = m["x"] + m["w"] * c["x"], m["y"] + m["h"] * c["y"]
        box = {"x": max(0.0, x - m["w"] * k), "y": max(0.0, y - m["h"] * k), "w": m["w"] * 2 * k, "h": m["h"] * 2 * k}
        box["w"], box["h"] = min(box["w"], 1 - box["x"]), min(box["h"], 1 - box["y"])
        out.append({"kind": "minimap_marker", "name": None, "note": c["side"], "confidence": c["confidence"], "region": box})
    return out


def annotate(frame: np.ndarray, fields: dict[str, Reading], things: list[dict[str, Any]]) -> np.ndarray:
    out, (h, w) = frame.copy(), frame.shape[:2]
    size = max(0.4, h / 2000)

    def one(region, colour, text):
        x, y = round(region["x"] * w), round(region["y"] * h)
        cv2.rectangle(out, (x, y), (round((region["x"] + region["w"]) * w), round((region["y"] + region["h"]) * h)), colour, max(1, h // 700))
        if text:
            at = (x, y - 5 if y > 20 else y + round(region["h"] * h) + 16)
            cv2.putText(out, text, at, cv2.FONT_HERSHEY_SIMPLEX, size, (0, 0, 0), 3, cv2.LINE_AA)
            cv2.putText(out, text, at, cv2.FONT_HERSHEY_SIMPLEX, size, colour, 1, cv2.LINE_AA)

    for n, r in fields.items():
        if r.region:
            kind = "ok" if r.value is not None else "empty" if r.status == Status.empty else "rejected"
            one(r.region.model_dump(), COLOURS[kind], f"{n} {show(n, r.value)} {r.confidence:.2f}" if r.value is not None else n)
    for o in things:
        if o["region"]:
            one(o["region"], COLOURS["object"], f"{o['name'] or o['kind']} {o['confidence']:.2f}")
    return out


def diagnose(frame: np.ndarray, t: float, game: str, cal: Calibration, ocr: OcrProvider, folder: Path, meter: Meter, icons: Optional[Path] = None, classifier=None) -> dict[str, Any]:
    reader = FieldReader(ocr)
    fields = readings(frame, t, game, cal, reader)
    meter.step("text")
    things = objects(frame, t, game, cal, reader, icons, classifier)
    meter.step("objects")
    usage = meter.result()  # before the pictures are written: that is not recognition
    return {
        "t": t, "size": [frame.shape[1], frame.shape[0]], "calibration": {"status": cal.status, "confidence": cal.confidence},
        "original": save_image(folder / "diagnose-original.jpg", frame, 1920), "annotated": save_image(folder / "diagnose-marked.jpg", annotate(frame, fields, things), 1920),
        "fields": [{"field": n, "raw": r.raw, "value": show(n, r.value), "confidence": r.confidence, "status": r.status.value if hasattr(r.status, "value") else str(r.status),
                    "method": r.method, "region": r.region.model_dump() if r.region else None, "checkable": _kind(game, n) is not None} for n, r in fields.items()],
        "objects": things, "usage": usage,
    }


# ------------------------------------------------- against confirmed values

def _kind(game: str, field: str) -> Optional[str]:
    el = layout(game)["elements"]
    e = el.get("own_health1" if game == "tft" and field == "health" else field)
    return e.get("kind") if e else None


def evaluate(d: Dataset, ocr: OcrProvider, tick: Callable[[float], None] = lambda p: None, cancelled: Callable[[], bool] = lambda: False) -> dict[str, Any]:
    """Reads the confirmed places again with this version of the module."""
    from .video import Cancelled
    work: dict[str, list] = {}
    for x in d.m.labels.values():
        f = d.m.frames.get(x.frame)
        if x.author == "person" and f and _kind(d.m.sources[f.source].game, x.field):
            work.setdefault(x.frame, []).append(x)
    rows = []
    for i, (frame, labels) in enumerate(sorted(work.items())):
        if cancelled():
            raise Cancelled()
        f, src = d.m.frames[frame], d.m.sources[d.m.frames[frame].source]
        img = load_image(d.folder / f.image)
        for x in labels if img is not None else []:
            if x.box:
                a, b = round(x.box.x * f.width), round(x.box.y * f.height)
                crop = img[max(0, b):b + round(x.box.h * f.height), max(0, a):a + round(x.box.w * f.width)]
                r = FieldReader(ocr).read(x.field, _kind(src.game, x.field), crop, f.t)
            else:
                # its place was not found. Leaving it out would make the result look better than it is
                r = Reading(field=x.field, t=f.t, method="place", status=Status.empty)
            got, want = show(x.field, r.value), None if same(x.value, NOT_SHOWN) else x.value
            verdict = ("right" if got is None else "invented") if want is None else "missed" if got is None else "right" if same(got, want) else "wrong"
            rows.append({"recording": src.id, "file_name": src.file_name, "game": src.game, "synthetic": src.synthetic, "t": f.t, "field": x.field,
                         "confirmed": want, "read": got, "raw": r.raw, "confidence": r.confidence, "verdict": verdict})
        tick((i + 1) / len(work))
    return {"real": tally([r for r in rows if not r["synthetic"]]), "drawn": tally([r for r in rows if r["synthetic"]]), "rows": rows}


def tally(rows: list[dict[str, Any]]) -> dict[str, Any]:
    def one(rs):
        n = {v: sum(r["verdict"] == v for r in rs) for v in ("right", "wrong", "missed", "invented")}
        return {**n, "confirmed": len(rs), "share_right": round(n["right"] / len(rs), 4) if rs else None}
    return {**one(rows), "recordings": len({r["recording"] for r in rows}), "pictures": len({(r["recording"], r["t"]) for r in rows}),
            "fields": {f: one([r for r in rows if r["field"] == f]) for f in sorted({r["field"] for r in rows})}}
