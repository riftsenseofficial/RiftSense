"""Finds units on a TFT board and puts them on hexes.

Units are found through their health bars, because those look the same for every
champion and every set: a dark frame with a green (player) or red (opponent)
fill, a star badge on its left and item icons below. Which champion it is can
only be answered by a classifier trained on labelled pictures, so without one
``champion`` stays empty.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Literal, Optional

import cv2
import numpy as np

from .calibration import Calibration, scaled
from .models import Unit

FRONT_ROW = 1


@dataclass(frozen=True)
class Bar:
    side: Literal["own", "opponent"]
    x: float          # left end of the fill
    y: float          # top of the fill
    width: float      # full width, also the empty part
    share: float
    score: float


class Board:
    def __init__(self, cal: Calibration, lay: dict[str, Any]):
        self.cal = cal
        spec = lay["board"]
        self.bar = spec["bar"]
        self.scale = cal.groups["center"].scale
        # the board belongs to the 3D scene, which is centred like the top and bottom of the interface
        src, dst = [], []
        for r, row in enumerate(spec["hexes"], 1):
            for c, (x, y) in enumerate(row, 1):
                src.append(plane(r, c))
                dst.append((x, y))
        self.H, _ = cv2.findHomography(np.float32(src), np.float32(dst))
        self.hexes = {("own", r, c): self._screen(plane(r, c)) for r in range(1, 5) for c in range(1, 8)}
        # the opponent sits across the middle line and sees the same board turned around
        self.hexes |= {("opponent", r, c): self._screen(plane(1 - r, c, mirrored=True)) for r in range(1, 5) for c in range(1, 8)}
        self.bench = [tuple(p) for p in spec["bench"]]

    def _screen(self, p) -> tuple[float, float]:
        v = self.H @ np.array([p[0], p[1], 1.0])
        return float(v[0] / v[2]), float(v[1] / v[2])

    def reference(self, x: float, y: float) -> tuple[float, float]:
        g = self.cal.groups["center"]
        return (x - g.dx) / g.scale, (y - g.dy) / g.scale

    def locate(self, bar: Bar) -> tuple[Optional[tuple[int, int]], Optional[int], float]:
        """(row, col), bench slot, and how sure that is.

        A bar floats above its unit by an amount that depends on the champion.
        Neighbouring rows are shifted by half a hex, so the horizontal position
        decides between rows and the height only has to be plausible.
        """
        cx, y = self.reference(bar.x + bar.width / 2, bar.y)
        lo, hi = self.bar["lift"]
        options = []
        for (side, r, c), (hx, hy) in self.hexes.items():
            if side != bar.side:
                continue
            depth = 0.75 + 0.25 * (hy / 600)
            ex = (cx - (hx + (hx - 960) * self.bar["lean"])) / (55 * depth)
            lift = hy - y
            ey = 0.0 if lo * depth <= lift <= hi * depth else min(abs(lift - lo * depth), abs(lift - hi * depth)) / 25
            options.append((ex * ex + ey * ey, (r, c), None))
        if bar.side == "own":
            for i, (hx, hy) in enumerate(self.bench, 1):
                ex = (cx - (hx + (hx - 960) * self.bar["lean"])) / 55
                lift = hy - y
                ey = 0.0 if 55 <= lift <= hi else min(abs(lift - 55), abs(lift - hi)) / 25
                options.append((ex * ex + ey * ey, None, i))
        options.sort(key=lambda o: o[0])
        best, second = options[0], options[1]
        if best[0] > 1.0:
            return None, None, 0.0
        margin = 1 - best[0] / max(second[0], 1e-6)
        return best[1], best[2], round(max(0.0, min(1.0, (1 - best[0] * 0.5) * margin)), 3)


def plane(row: float, col: float, mirrored: bool = False) -> tuple[float, float]:
    """Hex centres on a flat board; the second and fourth row are shifted to the right."""
    shift = 0.5 if (int(row) % 2 == 0) else 0.0
    x = col + shift
    return (x, row * 0.866)


def find_bars(frame: np.ndarray, cal: Calibration, lay: dict[str, Any], soft: bool = False) -> list[Bar]:
    s = cal.groups["center"].scale
    full, tall = lay["board"]["bar"]["width"] * s, lay["board"]["bar"]["height"] * s
    b, g, r = (frame[:, :, i].astype(np.int16) for i in range(3))
    masks = {
        "own": (g > 120) & (g > r * 2) & (g > b * 1.8),
        "opponent": (r > 110) & (r > g * 2.2) & (r > b * 1.8),
    }
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    H, W = gray.shape
    # on small pictures a thin dark line is mixed with what is next to it
    dark = 75 if not soft else 95
    # interface panels are not part of the board
    x0, y0 = cal.point("center", 330, 40)
    x1, y1 = cal.point("center", 1660, 790)
    out: list[Bar] = []
    for side, mask in masks.items():
        m = mask.astype(np.uint8)
        # closes the thin lines that split a bar into health segments
        m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((1, max(3, round(2.5 * s) | 1)), np.uint8))
        m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((1, max(3, round(4 * s) | 1)), np.uint8))
        n, _, stats, _ = cv2.connectedComponentsWithStats(m, connectivity=4)
        for i in range(1, n):
            x, y, w, h, area = stats[i]
            if not (x0 <= x <= x1 and y0 <= y <= y1):
                continue
            if not (max(1.5, 0.3 * tall) <= h <= 1.8 * tall and 0.05 * full <= w <= 1.12 * full and area >= 0.6 * w * h):
                continue
            up, down, left = y - max(1, round(1.3 * s)), y + round(5.4 * s), x - max(1, round(2 * s))
            if up < 0 or down >= H or left < 0 or x + full >= W:
                continue
            xe = int(min(W, x + full))
            frame_top = gray[up, x:xe]
            # a dark line separates health from mana
            dark_below = np.mean(gray[down, x:xe] < dark)
            dark_top = float(np.mean(frame_top < dark))
            rest = gray[y + h // 2, x + w + 1: xe - max(1, round(2 * s))]
            hollow = 1.0 if len(rest) < 3 * s else float(np.mean((rest < 70) | (rest > 110)))
            dark_left = float(np.mean(gray[y:y + h, left] < 95))
            score = 0.4 * dark_top + 0.25 * float(dark_below) + 0.2 * hollow + 0.15 * dark_left
            if dark_top < 0.65 or dark_below < 0.65 or score < 0.75:
                continue
            out.append(Bar(side, float(x), float(y), float(full), round(min(1.0, w / full), 3), round(score, 3)))
    out.sort(key=lambda q: -q.score * (0.5 + q.share))
    keep: list[Bar] = []
    for q in out:
        if all(abs(q.x - k.x) > 0.8 * full or abs(q.y - k.y) > 2 * tall for k in keep):
            keep.append(q)
    return sorted(keep, key=lambda q: (q.y, q.x))


def stars(frame: np.ndarray, bar: Bar, s: float) -> tuple[Optional[int], float]:
    """Badge left of the bar: bronze is one star, silver two, gold three."""
    x2, x1 = round(bar.x - 1 * s), round(bar.x - 14 * s)
    y1, y2 = round(bar.y - 4 * s), round(bar.y + 11 * s)
    c = frame[max(0, y1):y2, max(0, x1):max(0, x2)]
    if c.size == 0:
        return None, 0.0
    px = c.reshape(-1, 3).astype(int)
    lit = px[px.max(axis=1) > 95]
    if len(lit) < 12 * s * s * 0.5:
        return None, 0.0
    hsv = cv2.cvtColor(lit.astype(np.uint8)[None], cv2.COLOR_BGR2HSV)[0]
    warm = (hsv[:, 0] < 40) & (hsv[:, 1] > 55)
    gold = warm & (hsv[:, 0] >= 18) & (hsv[:, 2] > 150) & (hsv[:, 1] > 90)
    silver = (hsv[:, 1] < 75) & (hsv[:, 2] > 120)
    n = len(lit)
    votes = {1: (warm.sum() - gold.sum()) / n, 2: silver.sum() / n, 3: gold.sum() / n}
    best = max(votes, key=votes.get)
    other = max(v for k, v in votes.items() if k != best)
    if votes[best] < 0.35 or votes[best] - other < 0.15:
        return None, 0.0
    return best, round(float(min(1.0, votes[best] - other + 0.4)), 3)


def item_boxes(frame: np.ndarray, bar: Bar, s: float, soft: bool = False) -> list[tuple[int, int, int, int]]:
    """Up to three icons under the bar, each inside a black frame."""
    gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
    size, step = 25 * s, 25 * s
    limit = 60 if not soft else 75

    def edge(x: int, y: int) -> float:
        c = gray[y:y + round(size), x:x + round(size)]
        if y < 0 or x < 0 or c.shape[0] < size * 0.9 or c.shape[1] < size * 0.9 or c.std() < 14:
            return 0.0
        return float(np.mean(np.concatenate([c[-1], c[:, 0]]) < limit))

    y0, first = round(bar.y + 10 * s), round(bar.x - 7 * s)
    reach = max(1, round(1.5 * s))
    # the row of icons as a whole can sit a pixel off
    best = max(((edge(first + dx, y0 + dy), -abs(dx) - abs(dy), dx, dy) for dx in range(-reach, reach + 1) for dy in range(-reach, reach + 1)))
    out = []
    for i in range(3):
        x, y = round(first + best[2] + i * step), y0 + best[3]
        if edge(x, y) < 0.8:
            break
        out.append((x, y, round(size), round(size)))
    return out


def read_units(frame: np.ndarray, cal: Calibration, lay: dict[str, Any], icons=None, classifier=None) -> dict[str, list[Unit]]:
    # small recordings are enlarged first, so that one-pixel lines stay lines
    soft = cal.groups["center"].scale < 0.9
    if soft:
        k = 1 / cal.groups["center"].scale
        frame = cv2.resize(frame, None, fx=k, fy=k, interpolation=cv2.INTER_CUBIC)
        cal = scaled(cal, k)
    board = Board(cal, lay)
    s = board.scale
    out: dict[str, list[Unit]] = {"units": [], "bench": [], "opponent_units": []}
    for bar in find_bars(frame, cal, lay, soft):
        hexagon, bench, conf = board.locate(bar)
        star, _ = stars(frame, bar, s)
        if star is None and (bar.share < 0.3 or not (hexagon or bench)):
            continue  # a small coloured shape without a badge is not a unit
        items = []
        for box in item_boxes(frame, bar, s, soft):
            x, y, w, h = box
            hit = icons.match(frame[y:y + h, x:x + w]) if icons else None
            items.append(hit[0] if hit else None)
        body = (max(0, round(bar.x - 14 * s)), max(0, round(bar.y - 4 * s)), round(94 * s), round(125 * s))
        champ, champ_conf = None, 0.0
        if classifier:
            hit = classifier.classify(frame[body[1]:body[1] + body[3], body[0]:body[0] + body[2]])
            if hit:
                champ, champ_conf = hit
        unit = Unit(side=bar.side, row=hexagon[0] if hexagon else None, col=hexagon[1] if hexagon else (bench or None),
                    champion=champ, champion_confidence=champ_conf, stars=star, items=items, health_share=bar.share,
                    position_confidence=conf, region=cal.region(body))
        out["bench" if bench else "units" if bar.side == "own" else "opponent_units"].append(unit)
    return out
