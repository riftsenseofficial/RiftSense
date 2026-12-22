"""Finds where the interface is in a recording.

A layout holds the position of every element on a 1920x1080 screen together with
the edge it is attached to. Calibration then works out one scale and one offset
per group of elements from text it can recognise (the stage, the timer, "18/36").
That covers other resolutions and aspect ratios, HUD scale, black bars, windowed
and cropped recordings. Text is matched by shape, not by words, so the language
of the client does not matter. Every result can be corrected by hand and saved.
"""

from __future__ import annotations

import json
import re
import statistics
from importlib import resources
from itertools import combinations
from pathlib import Path
from typing import Any, Literal, Optional, Sequence

import cv2
import numpy as np
from pydantic import Field

from . import parse
from .models import Region, Strict
from .ocr import OcrProvider, Token

MIN_ANCHORS = 2


class GroupFit(Strict):
    """pixel = offset + reference position * scale"""

    scale: float = Field(gt=0.1, lt=8)
    dx: float
    dy: float
    source: Literal["text", "derived", "default", "manual"]


class Calibration(Strict):
    layout: str
    game: Literal["lol", "tft"]
    frame: tuple[int, int]
    content: tuple[int, int, int, int]
    groups: dict[str, GroupFit]
    overrides: dict[str, Region] = {}
    anchors_found: list[str] = []
    confidence: float = 0.0
    status: Literal["ok", "partial", "failed", "manual"] = "failed"

    def box(self, element: dict[str, Any], name: str = "", size: Optional[tuple[int, int]] = None) -> tuple[int, int, int, int]:
        w, h = size or self.frame
        if name in self.overrides:
            r = self.overrides[name]
            return round(r.x * w), round(r.y * h), max(1, round(r.w * w)), max(1, round(r.h * h))
        x, y = self.point(element["group"], *element["box"][:2], size=size)
        s = self.groups[element["group"]].scale * w / self.frame[0]
        return round(x), round(y), max(1, round(element["box"][2] * s)), max(1, round(element["box"][3] * s))

    def point(self, group: str, x: float, y: float, size: Optional[tuple[int, int]] = None) -> tuple[float, float]:
        g = self.groups[group]
        k = (size or self.frame)[0] / self.frame[0]
        return (g.dx + x * g.scale) * k, (g.dy + y * g.scale) * k

    def region(self, box: Sequence[float], size: Optional[tuple[int, int]] = None) -> Region:
        w, h = size or self.frame
        return Region(x=round(box[0] / w, 5), y=round(box[1] / h, 5), w=round(box[2] / w, 5), h=round(box[3] / h, 5))


def layout(game: str) -> dict[str, Any]:
    if game not in ("lol", "tft"):
        raise ValueError(f"unknown game: {game}")
    return json.loads(resources.files(__package__).joinpath(f"layouts/{game}.json").read_text("utf-8"))


def crop(frame: np.ndarray, box: Sequence[int], pad: int = 0) -> np.ndarray:
    x, y, w, h = box
    return frame[max(0, y - pad):max(0, y + h + pad), max(0, x - pad):max(0, x + w + pad)]


# ------------------------------------------------------------- black borders

def content_rect(frames: Sequence[np.ndarray]) -> tuple[int, int, int, int]:
    """The picture without black bars, from the brightest value each pixel ever had."""
    h, w = frames[0].shape[:2]
    top = np.max(np.stack([cv2.cvtColor(f, cv2.COLOR_BGR2GRAY) for f in frames]), axis=0)
    rows = np.flatnonzero(np.percentile(top, 98, axis=1) > 24)
    cols = np.flatnonzero(np.percentile(top, 98, axis=0) > 24)
    if not len(rows) or not len(cols):
        return 0, 0, w, h
    x, y, x2, y2 = int(cols[0]), int(rows[0]), int(cols[-1]) + 1, int(rows[-1]) + 1
    if (x2 - x) < w * 0.3 or (y2 - y) < h * 0.3:
        return 0, 0, w, h
    # one or two dark lines are compression, not bars
    x, y = (0 if x <= 3 else x), (0 if y <= 3 else y)
    x2, y2 = (w if w - x2 <= 3 else x2), (h if h - y2 <= 3 else y2)
    return x, y, x2 - x, y2 - y


def _default_groups(lay: dict, rect: Sequence[int], hud: float = 1.0) -> dict[str, GroupFit]:
    x, y, w, h = rect
    s0 = h / lay["reference"][1]
    out = {}
    for name, (ax, ay) in lay["anchors"].items():
        s = s0 * (hud if name in lay.get("scaled_by_hud", []) else 1.0)
        out[name] = GroupFit(scale=s, dx=x + ax * (w - lay["reference"][0] * s), dy=y + ay * (h - lay["reference"][1] * s), source="default")
    return out


# --------------------------------------------------------------- text anchors

def _matches(kind: str, token: Token) -> bool:
    # single numbers are everywhere on the screen, so they only count next to a fitted shape
    return token.confidence >= 0.6 and parse.KINDS[kind](token.text)[0] is not None


_SHAPED = {"stage", "clock", "kda", "xp", "pool"}


def _center(box: Sequence[float]) -> tuple[float, float]:
    return box[0] + box[2] / 2, box[1] + box[3] / 2


def _edge(name: str, box: Sequence[float], kind: str) -> tuple[float, float]:
    """The point of a text that does not move when the number gets longer."""
    return (box[0] if kind == "level_tft" else box[0] + box[2] / 2), box[1] + box[3] / 2


def _expected(name: str, el: dict[str, Any]) -> tuple[float, float]:
    """The same point in the layout. ``text_x`` is where the text itself is inside a wider region."""
    x, y = _edge(name, el["box"], el["kind"])
    return el.get("text_x", x), y


def _hits(lay, groups, tokens) -> dict[str, tuple[Token, float, float]]:
    found = {}
    for name, el in lay["elements"].items():
        if not el.get("anchor"):
            continue
        g = groups[el["group"]]
        ux, uy = _expected(name, el)
        ex, ey = g.dx + ux * g.scale, g.dy + uy * g.scale
        tol_x, tol_y = el["box"][2] * g.scale * 0.6 + 4, el["box"][3] * g.scale * 0.5 + 2
        best = None
        for t in tokens:
            tx, ty = _edge(name, t.box, el["kind"])
            if abs(tx - ex) <= tol_x and abs(ty - ey) <= tol_y and _matches(el["kind"], t):
                d = abs(tx - ex) + abs(ty - ey)
                if best is None or d < best[3]:
                    best = (t, tx - ex, ty - ey, d)
        if best:
            found[name] = best[:3]
    return found


def _solve_scale(lay, tokens, rect) -> list[dict[str, GroupFit]]:
    """Other fits, from pairs of recognisable texts that belong to one group."""
    out = []
    s0 = rect[3] / lay["reference"][1]
    shaped = [(n, e) for n, e in lay["elements"].items() if e.get("anchor")]
    for (na, a), (nb, b) in combinations(shaped, 2):
        if a["group"] != b["group"] or not ({a["kind"], b["kind"]} & _SHAPED):
            continue
        ra, rb = _expected(na, a), _expected(nb, b)
        for ta in (t for t in tokens if _matches(a["kind"], t)):
            for tb in (t for t in tokens if t is not ta and _matches(b["kind"], t)):
                pa, pb = _edge(na, ta.box, a["kind"]), _edge(nb, tb.box, b["kind"])
                far_x = abs(rb[0] - ra[0]) >= abs(rb[1] - ra[1])
                i = 0 if far_x else 1
                span = rb[i] - ra[i]
                if abs(span) < 15:
                    continue
                s = (pb[i] - pa[i]) / span
                if not 0.35 * s0 <= s <= 1.8 * s0:
                    continue
                j = 1 - i
                if abs((pb[j] - pa[j]) - s * (rb[j] - ra[j])) > 8 * s + 2:
                    continue
                # the letters must have the size this scale predicts
                if not 0.45 <= ta.box[3] / (a["box"][3] * s) <= 2.8:
                    continue
                fit = GroupFit(scale=s, dx=pa[0] - ra[0] * s, dy=pa[1] - ra[1] * s, source="text")
                out.append(_derive(lay, a["group"], fit, rect))
    return out


def _derive(lay, group: str, fit: GroupFit, rect) -> dict[str, GroupFit]:
    """The other groups, when one is known.

    If the whole picture follows the same scale the game window can be anywhere
    (windowed, cropped). If only the HUD scale differs the window is still the
    whole picture, and groups that ignore that setting keep the default scale.
    """
    base = _default_groups(lay, rect)
    ax, ay = lay["anchors"][group]
    rw, rh = lay["reference"]
    if group in lay.get("scaled_by_hud", []):
        # does the corner this group is attached to agree with the picture's edge?
        ex, ey = fit.dx + ax * rw * fit.scale, fit.dy + ay * rh * fit.scale
        x, y, w, h = rect
        if abs(ex - (x + ax * w)) < 0.02 * w and abs(ey - (y + ay * h)) < 0.02 * h:
            base[group] = fit
            return base
    s = fit.scale
    # a 16:9 game window that puts this group where it was found
    ex, ey = fit.dx + ax * rw * s, fit.dy + ay * rh * s
    win = (ex - ax * rw * s, ey - ay * rh * s, rw * s, rh * s)
    out = {}
    for name, (bx, by) in lay["anchors"].items():
        out[name] = GroupFit(scale=s, dx=win[0] + bx * (win[2] - rw * s), dy=win[1] + by * (win[3] - rh * s), source="derived")
    out[group] = fit
    return out


def _refine(lay, groups, hits, rect) -> dict[str, GroupFit]:
    """Moves every group that has text of its own to where that text really is."""
    by: dict[str, list[tuple[float, float, float, float]]] = {}
    for name, (_, dx, dy) in hits.items():
        el = lay["elements"][name]
        ux, uy = _expected(name, el)
        g = groups[el["group"]]
        by.setdefault(el["group"], []).append((ux, uy, g.dx + ux * g.scale + dx, g.dy + uy * g.scale + dy))
    out = dict(groups)
    usual = rect[3] / lay["reference"][1]
    lead = max(by, key=lambda n: len(by[n]), default=None)
    for name, pts in sorted(by.items(), key=lambda x: -len(x[1])):
        s = groups[name].scale
        if len(pts) == 1 and lead != name and groups[lead].source != "default" and name not in lay.get("scaled_by_hud", []) + [n for n in lay["anchors"] if lead in lay.get("scaled_by_hud", [])]:
            s = out[lead].scale  # one text gives a place but no size
        ux = [p[0] for p in pts]
        if len(pts) >= 2 and max(ux) - min(ux) > 150 and abs(s / usual - 1) > 0.012:
            s = float(np.polyfit(ux, [p[2] for p in pts], 1)[0])
        out[name] = GroupFit(scale=s, dx=statistics.median(p[2] - p[0] * s for p in pts), dy=statistics.median(p[3] - p[1] * s for p in pts), source="text")
    # groups without text of their own follow the one with the most
    if lead and abs(out[lead].scale / usual - 1) > 0.012 and groups[lead].source != "default":
        for name, fit in _derive(lay, lead, out[lead], rect).items():
            if name not in by:
                out[name] = fit
    return out


def calibrate(frames: Sequence[np.ndarray], game: str, ocr: OcrProvider, hud_scale: Optional[float] = None) -> Calibration:
    """Give it several frames from different moments; menus and loading screens are ignored."""
    cal = _calibrate(frames, game, ocr, hud_scale, 1)
    if cal.status == "failed":
        # small text, for example a game in a window: the same again in parts, at full size
        cal = _calibrate(frames[:3], game, ocr, hud_scale, 2)
    return cal


def _tokens(frame: np.ndarray, rect: Sequence[int], ocr: OcrProvider, parts: int) -> list[Token]:
    x, y, w, h = rect
    out: list[Token] = []
    # the parts overlap, so text on a border is whole in one of them
    pw, ph = (w, h) if parts == 1 else (round(w * 0.55), round(h * 0.55))
    for px in {x, x + w - pw}:
        for py in {y, y + h - ph}:
            img = frame[py:py + ph, px:px + pw]
            k = min(1.0, 1920 / pw) if parts == 1 else 1920 / pw
            if k != 1:
                img = cv2.resize(img, None, fx=k, fy=k, interpolation=cv2.INTER_AREA if k < 1 else cv2.INTER_CUBIC)
            found = [Token(t.text, t.confidence, (t.box[0] / k + px, t.box[1] / k + py, t.box[2] / k, t.box[3] / k)) for t in ocr.find(img)]
            out += found + [w for t in found for w in _words(t, frame)]
    return out


def _words(token: Token, frame: np.ndarray) -> list[Token]:
    """Texts next to each other are sometimes found as one ("Lvl. 6 18/36")."""
    parts = token.text.split()
    if len(parts) == 1:
        # without the space as well ("Lvl.618/36"): only the places are used, never these numbers
        m = re.fullmatch(r"(\D{1,8}?\d)(\d{1,2}/\d{1,3})", token.text)
        parts = list(m.groups()) if m else parts
    if len(parts) < 2 or token.box[2] < 3 * token.box[3]:
        return []
    x, y, w, h = token.box
    first, last = parts[0] if len(parts) == 2 else " ".join(parts[:-1]), parts[-1]
    # the box around a long text is generous, so the letters themselves say where each word is
    x0, y0 = max(0, round(x)), max(0, round(y))
    gray = cv2.cvtColor(frame[y0:round(y + h), x0:round(x + w)], cv2.COLOR_BGR2GRAY)
    ink = np.flatnonzero((cv2.threshold(gray, 0, 255, cv2.THRESH_OTSU)[1] > 0).sum(axis=0) >= max(1, 0.08 * h))
    gaps = np.diff(ink)
    if len(gaps) and gaps.max() > 0.3 * h:
        i = int(gaps.argmax())
        l1, r1, l2, r2 = x0 + ink[0], x0 + ink[i] + 1, x0 + ink[i + 1], x0 + ink[-1] + 1
    else:
        letter = min(w / len(token.text), 0.25 * h)
        l1, r1, l2, r2 = x, x + letter * len(first), x + w - letter * len(last), x + w
    return [Token(first, token.confidence * 0.95, (float(l1), y, float(r1 - l1), h)),
            Token(last, token.confidence * 0.95, (float(l2), y, float(r2 - l2), h))]


def _settle(lay, groups, per_frame, rect) -> dict[str, GroupFit]:
    """Fits the groups to the best hit of every text over all frames."""
    for _ in range(3):
        merged: dict[str, tuple[Token, float, float]] = {}
        for tokens in per_frame:
            for n, v in _hits(lay, groups, tokens).items():
                if n not in merged or v[0].confidence > merged[n][0].confidence:
                    merged[n] = v
        groups = _refine(lay, groups, merged, rect)
    return groups


def _window(lay, groups, rect) -> tuple[int, int, int, int]:
    """The part of the picture the game covers, or the whole picture."""
    g = groups["bottom"]
    rw, rh = lay["reference"]
    if g.source == "default" or "bottom" in lay.get("scaled_by_hud", []) or abs(g.scale * rh / rect[3] - 1) < 0.012:
        return tuple(rect)
    x, y, w, h = rect
    x1, y1 = max(x, round(g.dx)), max(y, round(g.dy))
    x2, y2 = min(x + w, round(g.dx + rw * g.scale)), min(y + h, round(g.dy + rh * g.scale))
    return (x1, y1, x2 - x1, y2 - y1) if x2 - x1 > 200 and y2 - y1 > 200 else tuple(rect)


def _calibrate(frames: Sequence[np.ndarray], game: str, ocr: OcrProvider, hud_scale: Optional[float], parts: int) -> Calibration:
    if not frames:
        raise ValueError("no frames")
    lay = layout(game)
    h, w = frames[0].shape[:2]
    rect = content_rect(frames)
    anchors = [n for n, e in lay["elements"].items() if e.get("anchor")]
    per_frame = [_tokens(f, rect, ocr, parts) for f in frames]

    candidates = [_default_groups(lay, rect)]
    if hud_scale:
        candidates.append(_default_groups(lay, rect, hud_scale))
    base_best = max((len(_hits(lay, candidates[0], t)) for t in per_frame), default=0)
    if base_best < len(anchors):
        for tokens in per_frame:
            candidates += _solve_scale(lay, tokens, rect)[:400]

    def score(groups) -> tuple[int, int, float]:
        hits = [_hits(lay, groups, t) for t in per_frame]
        names = {n for x in hits for n in x}
        err = statistics.mean([abs(v[1]) + abs(v[2]) for x in hits for v in x.values()] or [1e9])
        return len(names), sum(len(x) for x in hits), -err

    best = max(candidates, key=score)
    best = _settle(lay, best, per_frame, rect)
    window = _window(lay, best, rect)
    if window != tuple(rect):
        # the game is not the whole picture: look again at that part only, larger, where text boxes are tighter
        closer = [_tokens(f, window, ocr, 2) for f in frames[:3]]
        if max(len(_hits(lay, best, t)) for t in closer) >= max(len(_hits(lay, best, t)) for t in per_frame):
            best = _settle(lay, best, closer, rect)
            per_frame = per_frame + closer
    names = {n for t in per_frame for n in _hits(lay, best, t)}
    shaped = any(lay["elements"][n]["kind"] in _SHAPED for n in names)
    share = len(names) / len(anchors)
    status = "failed" if len(names) < MIN_ANCHORS or not shaped else "ok" if share >= 0.75 else "partial"
    return Calibration(layout=lay["id"], game=game, frame=(w, h), content=rect, groups=best if status != "failed" else _default_groups(lay, rect),
                       anchors_found=sorted(names), confidence=round(share, 3) if status != "failed" else 0.0, status=status)


def manual(game: str, frame: tuple[int, int], base: Optional[Calibration] = None, overrides: Optional[dict[str, dict]] = None,
           groups: Optional[dict[str, dict]] = None) -> Calibration:
    """A person's correction always wins over what was found automatically."""
    lay = layout(game)
    cal = base or Calibration(layout=lay["id"], game=game, frame=frame, content=(0, 0, *frame), groups=_default_groups(lay, (0, 0, *frame)))
    g = dict(cal.groups)
    for name, v in (groups or {}).items():
        if name not in g:
            raise ValueError(f"unknown group: {name}")
        g[name] = GroupFit(**{**g[name].model_dump(), **v, "source": "manual"})
    o = dict(cal.overrides)
    for name, r in (overrides or {}).items():
        if name not in lay["elements"]:
            raise ValueError(f"unknown field: {name}")
        o[name] = Region(**r)
    return cal.model_copy(update={"groups": g, "overrides": o, "status": "manual", "confidence": 1.0})


# ------------------------------------------------------------------- profiles

def scaled(cal: Calibration, k: float) -> Calibration:
    """The same calibration for a picture that is ``k`` times as large."""
    return cal.model_copy(update={
        "frame": tuple(round(v * k) for v in cal.frame), "content": tuple(round(v * k) for v in cal.content),
        "groups": {n: g.model_copy(update={"scale": g.scale * k, "dx": g.dx * k, "dy": g.dy * k}) for n, g in cal.groups.items()}})


def _profile_file(folder: str | Path, name: str) -> Path:
    safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in name)[:80]
    if not safe:
        raise ValueError("a profile needs a name")
    return Path(folder) / f"{safe}.json"


def save_profile(folder: str | Path, name: str, cal: Calibration) -> str:
    p = _profile_file(folder, name)
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_suffix(".tmp")
    tmp.write_text(cal.model_dump_json(indent=1), "utf-8")
    tmp.replace(p)
    return str(p)


def load_profile(folder: str | Path, name: str, frame: Optional[tuple[int, int]] = None) -> Optional[Calibration]:
    try:
        cal = Calibration.model_validate_json(_profile_file(folder, name).read_text("utf-8"))
    except (OSError, ValueError):
        return None
    if frame and cal.frame != tuple(frame):
        # same shape of picture: the profile can be scaled, otherwise it does not fit
        k = frame[0] / cal.frame[0]
        if abs(frame[1] / cal.frame[1] - k) > 0.005:
            return None
        cal = scaled(cal, k).model_copy(update={"frame": tuple(frame)})
    if cal.layout != layout(cal.game)["id"]:
        return None  # the interface changed since this was saved
    return cal


def draw(frame: np.ndarray, cal: Calibration) -> np.ndarray:
    """A picture with every region on it, to check the calibration by eye."""
    out = frame.copy()
    for name, el in layout(cal.game)["elements"].items():
        x, y, w, h = cal.box(el, name, (frame.shape[1], frame.shape[0]))
        cv2.rectangle(out, (x, y), (x + w, y + h), (0, 220, 255) if el.get("anchor") else (255, 180, 80), 1)
    return out
