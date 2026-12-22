"""Everything read from one frame of a League of Legends recording.

Only what the player's own screen showed is read. Champions on the minimap are
reported when they are visible there; nothing is said about those that are not.

The positions come from the interface files of the game and still have to be
confirmed on real recordings; see ``coverage.py``.
"""

from __future__ import annotations

from typing import Any, Optional

import cv2
import numpy as np

from .calibration import Calibration, crop, layout
from .icons import IconMatcher, occupied
from .models import Reading, Status
from .ocr import FieldReader

TEXT = ("clock", "kda", "cs", "team_kills_own", "team_kills_enemy", "health", "mana", "level", "gold")
ABILITIES = "QWER"


class LolReader:
    def __init__(self, cal: Calibration, reader: FieldReader, items: Optional[IconMatcher] = None,
                 champions: Optional[IconMatcher] = None, spells: Optional[IconMatcher] = None):
        self.cal, self.reader, self.items, self.champions, self.spells = cal, reader, items, champions, spells
        self.lay = layout("lol")
        self.el = self.lay["elements"]

    def _box(self, name):
        return self.cal.box(self.el[name], name)

    def _crop(self, frame, name):
        return crop(frame, self._box(name))

    def fields(self, frame: np.ndarray, t: float) -> dict[str, Reading]:
        out = {}
        for n in TEXT:
            box = self._box(n)
            out[n] = self.reader.read(n, self.el[n]["kind"], crop(frame, box), t, self.cal.region(box))
        out["health"] = self._check_with_bar(frame, out["health"], "health_bar")
        out["dead"] = self._dead(frame, t, out["health"])
        return out

    def _check_with_bar(self, frame, r: Reading, bar: str) -> Reading:
        """The coloured bar must agree with the number written on it."""
        if r.value is None:
            return r
        share = bar_share(self._crop(frame, bar))
        if share is None:
            return r
        if abs(share - r.value[0] / r.value[1]) > 0.2:
            return r.reject(Status.inconsistent)
        return r

    def _dead(self, frame, t, health: Reading) -> Reading:
        """Out of the game: no health left, or a grey portrait and a grey world."""
        base = dict(field="dead", t=t, region=self.cal.region(self._box("portrait")))
        if health.value is not None:
            return Reading(**base, value=health.value[0] == 0, raw=health.raw, confidence=health.confidence, method="health")
        portrait = self._crop(frame, "portrait")
        x, y = self.cal.point("center", 500, 200)
        x2, y2 = self.cal.point("center", 1400, 800)
        world = frame[max(0, int(y)):int(y2), max(0, int(x)):int(x2)]
        if portrait.size == 0 or world.size == 0:
            return Reading(**base, method="colour", status=Status.empty)
        a, b = colourfulness(portrait), colourfulness(world)
        if a < 0.12 and b < 0.15:
            return Reading(**base, value=True, confidence=0.6, method="colour")
        return Reading(**base, method="colour", status=Status.empty)

    # ---------------------------------------------------------------- details

    def champion(self, frame) -> Optional[tuple[str, float]]:
        c = self._crop(frame, "portrait")
        if self.champions is None or c.size == 0:
            return None
        h, w = c.shape[:2]
        # the portrait is round, so only the square inside the circle is compared
        k = int(0.15 * w)
        return self.champions.match(c[k:h - k, k:w - k])

    def inventory(self, frame) -> list[dict[str, Any]]:
        out = []
        for i in range(1, 7):
            c = self._crop(frame, f"item{i}")
            if not occupied(c):
                out.append({"slot": i, "empty": True, "item": None, "confidence": 0.0})
                continue
            hit = self.items.match(c) if self.items else None
            out.append({"slot": i, "empty": False, "item": hit[0] if hit else None, "confidence": hit[1] if hit else 0.0})
        return out

    def abilities(self, frame, t) -> list[dict[str, Any]]:
        """Ready, on cooldown (with the seconds shown) or unknown."""
        out = []
        for a in ABILITIES:
            icon = self._crop(frame, f"ability_{a}")
            cd = self.reader.read(f"cooldown_{a}", "seconds", self._crop(frame, f"cooldown_{a}"), t)
            state, conf = None, 0.0
            if icon.size:
                bright, colour = float(cv2.cvtColor(icon, cv2.COLOR_BGR2HSV)[:, :, 2].mean()), colourfulness(icon)
                if cd.value is not None and cd.confidence > 0.8 and bright < 110:
                    state, conf = "cooldown", cd.confidence * 0.8
                elif cd.value is None and bright > 90 and colour > 0.2:
                    state, conf = "ready", 0.6
            out.append({"slot": a, "state": state, "seconds": cd.value if state == "cooldown" else None, "confidence": round(conf, 3)})
        return out

    def summoner_spells(self, frame) -> list[Optional[str]]:
        out = []
        for n in ("spell1", "spell2"):
            hit = self.spells.match(self._crop(frame, n)) if self.spells else None
            out.append(hit[0] if hit else None)
        return out

    def shop_open(self, frame) -> Optional[bool]:
        """The shop is a large, dark and mostly flat panel over the world."""
        c = self._crop(frame, "shop_panel")
        if c.size == 0:
            return None
        g = cv2.cvtColor(c, cv2.COLOR_BGR2GRAY)
        flat = float(np.mean((g < 45)))
        lines = cv2.Canny(g, 60, 150)
        # rows of icons give long straight edges
        rows = float(np.mean(lines.mean(axis=1) > 40))
        if flat > 0.55 and rows > 0.02:
            return True
        return False if flat < 0.35 else None

    def minimap(self, frame) -> dict[str, Any]:
        """Round champion markers that are visible on the minimap, from 0 to 1 on both axes."""
        m = self._crop(frame, "minimap")
        if m.size == 0 or min(m.shape[:2]) < 80:
            return {"champions": [], "confidence": 0.0}
        h, w = m.shape[:2]
        hsv = cv2.cvtColor(m, cv2.COLOR_BGR2HSV)
        hue, sat, val = hsv[:, :, 0], hsv[:, :, 1], hsv[:, :, 2]
        rings = {"ally": (hue > 88) & (hue < 118) & (sat > 110) & (val > 130), "enemy": ((hue < 8) | (hue > 172)) & (sat > 130) & (val > 130)}
        r0 = max(5, round(w * 0.036))
        found = []
        for side, mask in rings.items():
            img = cv2.GaussianBlur((mask * 255).astype(np.uint8), (3, 3), 0)
            circles = cv2.HoughCircles(img, cv2.HOUGH_GRADIENT, 1, r0 * 1.2, param1=120, param2=11, minRadius=round(r0 * 0.8), maxRadius=round(r0 * 1.35))
            for cx, cy, r in (circles[0] if circles is not None else []):
                a = np.linspace(0, 2 * np.pi, 36, endpoint=False)
                xs, ys = np.clip(cx + r * np.cos(a), 0, w - 1).astype(int), np.clip(cy + r * np.sin(a), 0, h - 1).astype(int)
                near = cv2.dilate(mask.astype(np.uint8), np.ones((3, 3), np.uint8))
                share = float(near[ys, xs].mean())
                if share >= 0.7:
                    found.append({"side": side, "x": round(float(cx) / w, 3), "y": round(float(cy) / h, 3), "confidence": round(share * 0.7, 3)})
        return {"champions": found, "confidence": max((f["confidence"] for f in found), default=0.0)}

    def details(self, frame, t) -> dict[str, Any]:
        champ = self.champion(frame)
        return {"champion": champ[0] if champ else None, "champion_confidence": champ[1] if champ else 0.0,
                "inventory": self.inventory(frame), "abilities": self.abilities(frame, t), "summoner_spells": self.summoner_spells(frame),
                "shop_open": self.shop_open(frame), "minimap": self.minimap(frame)}


def colourfulness(img: np.ndarray) -> float:
    hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
    return float(np.mean((hsv[:, :, 1] > 60) & (hsv[:, :, 2] > 40)))


def bar_share(bar: np.ndarray) -> Optional[float]:
    """How far a green or blue bar is filled, from 0 to 1. Unknown when there is no clear end."""
    if bar.size == 0 or bar.shape[1] < 40:
        return None
    hsv = cv2.cvtColor(bar, cv2.COLOR_BGR2HSV)
    lit = ((hsv[:, :, 1] > 90) & (hsv[:, :, 2] > 70)).mean(axis=0)
    on = np.convolve(lit, np.ones(5) / 5, mode="same") > 0.35
    n = len(on)
    if not on[: max(3, n // 40)].any():
        return 0.0 if on.mean() < 0.03 else None
    off = np.flatnonzero(~on)
    # the number in the middle interrupts the colour, so the last lit column decides
    last = int(np.flatnonzero(on)[-1]) + 1
    gaps = float(np.mean(~on[:last]))
    return None if gaps > 0.45 else round(last / n, 3) if len(off) else 1.0
