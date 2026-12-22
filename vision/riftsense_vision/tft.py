"""Everything read from one frame of a Teamfight Tactics recording.

Only the player's own numbers are read. The list of the other seven players is
deliberately not read: no opponent history is built, and boards that were not on
screen stay unknown.
"""

from __future__ import annotations

import difflib
from typing import Any, Optional

import cv2
import numpy as np

from . import board as boards
from .calibration import Calibration, crop, layout
from .icons import IconMatcher, fold, occupied
from .models import BoardState, Reading, Status
from .ocr import FieldReader
from .parse import placement

FAST = ("stage", "level", "xp", "gold", "streak")
SLOTS = 5


class TftReader:
    def __init__(self, cal: Calibration, reader: FieldReader, items: Optional[IconMatcher] = None,
                 names: Optional[dict[str, tuple[str, str]]] = None, classifier=None):
        self.cal, self.reader, self.items, self.names, self.classifier = cal, reader, items, names or {}, classifier
        self.lay = layout("tft")
        self.el = self.lay["elements"]
        self._own_row: Optional[int] = None

    def _read(self, frame, name, t) -> Reading:
        box = self.cal.box(self.el[name], name)
        return self.reader.read(name, self.el[name]["kind"], crop(frame, box), t, self.cal.region(box))

    def fields(self, frame: np.ndarray, t: float) -> dict[str, Reading]:
        out = {n: self._read(frame, n, t) for n in FAST}
        out["health"] = self._health(frame, t)
        return out

    def _health(self, frame, t) -> Reading:
        """The player's row in the list is larger and sits further to the left."""
        order = list(range(1, 9))
        if self._own_row:
            order.sort(key=lambda i: abs(i - self._own_row))
        found = []
        for i in order:
            name = f"own_health{i}"
            box = self.cal.box(self.el[name], name)
            c = crop(frame, box)
            if c.size == 0 or not self._own_frame(frame, box):
                continue
            r = self._read(frame, name, t)
            if r.value is not None:
                found.append((i, r))
        # two rows that both look like the player's: nothing is claimed
        if len(found) != 1:
            return Reading(field="health", t=t, method="ocr", status=Status.empty if not found else Status.rejected)
        self._own_row = found[0][0]
        return found[0][1].model_copy(update={"field": "health"})

    @staticmethod
    def _own_frame(frame, box) -> bool:
        """A gold line runs above and below the player's own number."""
        x, y, w, h = box
        band = frame[max(0, y - h // 4):y + h + h // 4, max(0, x):x + w]
        if band.size == 0:
            return False
        hsv = cv2.cvtColor(band, cv2.COLOR_BGR2HSV)
        gold = (hsv[:, :, 0] >= 12) & (hsv[:, :, 0] <= 32) & (hsv[:, :, 1] > 70) & (hsv[:, :, 2] > 90)
        lines = np.flatnonzero(gold.mean(axis=1) > 0.55)
        mid = band.shape[0] / 2
        return bool((lines < mid * 0.75).any() and (lines > mid * 1.25).any())

    # ------------------------------------------------------------ whole state

    def champion(self, text: Optional[str]) -> tuple[Optional[str], float]:
        """An official name, or nothing. The text that was read is kept separately."""
        if not text or not self.names:
            return None, 0.0
        key = fold(text)
        if key in self.names:
            return self.names[key][0], 1.0
        near = difflib.get_close_matches(key, self.names, n=2, cutoff=0.8) if len(key) > 3 else []
        return (self.names[near[0]][0], 0.8) if len(near) == 1 else (None, 0.0)

    def shop(self, frame, t) -> list[Optional[dict[str, Any]]]:
        out = []
        for i in range(1, SLOTS + 1):
            n, c = self._read(frame, f"shop{i}_name", t), self._read(frame, f"shop{i}_cost", t)
            if n.value is None or c.value is None:
                out.append(None)
                continue
            ident, k = self.champion(n.value)
            out.append({"text": n.value, "champion": ident, "cost": c.value, "confidence": round(min(n.confidence, c.confidence) * (k or 1), 3)})
        return out

    def traits(self, frame, t) -> list[dict[str, Any]]:
        out = []
        for i in range(1, 11):
            c, n = self._read(frame, f"trait{i}_count", t), self._read(frame, f"trait{i}_name", t)
            if c.value is None or n.value is None:
                break
            out.append({"text": n.value, "count": c.value, "confidence": min(c.confidence, n.confidence)})
        return out

    def components(self, frame) -> list[Optional[str]]:
        out: list[Optional[str]] = []
        for i in range(1, 11):
            c = crop(frame, self.cal.box(self.el[f"component{i}"], f"component{i}"))
            if not occupied(c):
                break
            hit = self.items.match(c) if self.items else None
            out.append(hit[0] if hit else None)
        return out

    def augments_offered(self, frame, t) -> Optional[list[str]]:
        """Three names at once in the places where augments are offered."""
        # the rest of the screen is darkened while choosing
        x, y, w, h = self.cal.box(self.el["gold"], "gold")
        r = [self._read(frame, f"augment{i}_name", t) for i in (1, 2, 3)]
        if any(q.value is None or q.confidence < 0.9 or len(str(q.value)) < 2 for q in r):
            return None
        if self._read(frame, "gold", t).value is not None and self._read(frame, "shop1_cost", t).value is not None:
            return None
        return [q.value for q in r]

    def board(self, frame: np.ndarray, t: float, known: dict[str, Any]) -> BoardState:
        units = boards.read_units(frame, self.cal, self.lay, self.items, self.classifier)
        opp = units["opponent_units"]
        phase = phase_of(units, known.get("stage"))
        state = BoardState(timestamp_seconds=t, phase=phase, stage=known.get("stage"), gold=known.get("gold"), health=known.get("health"),
                           level=known.get("level"), xp=known.get("xp"), units=units["units"], bench=units["bench"],
                           opponent_units=opp if phase == "combat" else [], traits=self.traits(frame, t), shop=self.shop(frame, t), components=self.components(frame))
        return validate(state)


def phase_of(units: dict, stage: Optional[str]) -> str:
    own, opp = len(units["units"]), len(units["opponent_units"])
    if opp >= 2:
        # only opposing units: the player is looking at somebody else's board
        return "combat" if own else "unknown"
    return "planning" if stage and (own or units["bench"]) else "unknown"


def validate(s: BoardState) -> BoardState:
    """Notes what cannot be right. Nothing is filled in to make it fit."""
    issues = []
    seen: dict[tuple, int] = {}
    for u in s.units:
        if u.row is None:
            continue
        seen[(u.row, u.col)] = seen.get((u.row, u.col), 0) + 1
    clash = [k for k, n in seen.items() if n > 1]
    if s.phase == "planning":
        for r, c in clash:
            issues.append(f"two units on hex {r},{c}")
            for u in s.units:
                if (u.row, u.col) == (r, c):
                    u.position_confidence = min(u.position_confidence, 0.3)
        # some traits and augments allow one or two more, and summoned units count too
        if s.level and len(s.units) > s.level + 4:
            issues.append(f"{len(s.units)} units at level {s.level}")
    if len(s.bench) > 9:
        issues.append("more than nine units on the bench")
    if s.phase == "combat":
        issues.append("positions during a fight are not the starting positions")
    scalars = [v is not None for v in (s.stage, s.gold, s.level, s.health)]
    placed = [u.position_confidence for u in s.units + s.bench]
    base = 0.5 * sum(scalars) / 4 + 0.5 * (sum(placed) / len(placed) if placed else 0.0)
    s.issues = issues
    s.confidence = round(max(0.0, base - 0.15 * sum("fight" not in i for i in issues)) * (0.6 if s.phase == "combat" else 1), 3)
    return s


def end_screen(frame: np.ndarray, reader: FieldReader, cal: Calibration) -> Optional[int]:
    """The placement shown when the player is out, e.g. "4th Place"."""
    x, y = cal.point("center", 480, 250)
    x2, y2 = cal.point("center", 1440, 600)
    c = frame[max(0, int(y)):int(y2), max(0, int(x)):int(x2)]
    if c.size == 0:
        return None
    found = {p for t in reader.provider.find(c) if t.confidence > 0.8 and (p := placement(t.text))}
    return found.pop() if len(found) == 1 else None
