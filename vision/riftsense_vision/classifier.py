"""Names units from pictures that a person labelled.

There is no public model for this with a license that allows selling the app, so
nothing is bundled. A small nearest-neighbour model is built on the computer from
the person's own dataset, and it is only switched on when it is right often
enough on recordings it has not seen.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Iterable, Optional

import cv2
import numpy as np

SIZE = (64, 80)
MIN_PRECISION = 0.95
MIN_CHECKED = 30


def describe(img: np.ndarray) -> np.ndarray:
    """Shape (directions of edges) and colours, each scaled to the same weight."""
    # the health bar on top differs from moment to moment
    body = cv2.resize(img[img.shape[0] // 6:], SIZE, interpolation=cv2.INTER_AREA)
    hog = _gradients(body)
    hsv = cv2.cvtColor(body, cv2.COLOR_BGR2HSV)
    core = hsv[12:-6, 14:-14]
    colour = np.concatenate([np.histogram(core[:, :, 0], 18, (0, 180), weights=core[:, :, 1])[0], np.histogram(core[:, :, 2], 8, (0, 256))[0]]).astype(np.float32)
    parts = [v / (np.linalg.norm(v) + 1e-6) for v in (hog.astype(np.float32), np.sqrt(colour))]
    out = np.concatenate(parts)
    return out / np.linalg.norm(out)


def _gradients(img: np.ndarray) -> np.ndarray:
    """Directions of edges in small cells. Own code, because OpenCV 5 no longer has HOG."""
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY).astype(np.float32)
    gx, gy = cv2.Sobel(g, cv2.CV_32F, 1, 0), cv2.Sobel(g, cv2.CV_32F, 0, 1)
    mag, ang = np.hypot(gx, gy), (np.degrees(np.arctan2(gy, gx)) % 180)
    out = []
    for y in range(0, img.shape[0], 16):
        for x in range(0, img.shape[1], 16):
            h = np.histogram(ang[y:y + 16, x:x + 16], 9, (0, 180), weights=mag[y:y + 16, x:x + 16])[0]
            out.append(h / (np.linalg.norm(h) + 1e-6))
    return np.concatenate(out)


class Neighbours:
    def __init__(self, vectors: np.ndarray, labels: list[str], accept: float = 0.8, margin: float = 0.04, checked: Optional[dict] = None):
        self.v, self.labels, self.accept, self.margin, self.checked = vectors, labels, accept, margin, checked or {}

    @classmethod
    def fit(cls, pairs: Iterable[tuple[np.ndarray, str]]) -> "Neighbours":
        pairs = list(pairs)
        if not pairs:
            raise ValueError("there are no labelled pictures")
        return cls(np.stack([describe(i) for i, _ in pairs]), [n for _, n in pairs])

    def classify(self, img: np.ndarray) -> Optional[tuple[str, float]]:
        if img.size == 0 or min(img.shape[:2]) < 24:
            return None
        sims = self.v @ describe(img)
        best: dict[str, float] = {}
        for n, s in zip(self.labels, sims):
            best[n] = max(best.get(n, -1.0), float(s))
        ranked = sorted(best.items(), key=lambda x: -x[1])
        if ranked[0][1] < self.accept or (len(ranked) > 1 and ranked[0][1] - ranked[1][1] < self.margin):
            return None
        return ranked[0][0], round(ranked[0][1], 3)

    def evaluate(self, pairs: Iterable[tuple[np.ndarray, str]]) -> dict:
        total = answered = right = 0
        for img, name in pairs:
            total += 1
            hit = self.classify(img)
            answered += hit is not None
            right += hit is not None and hit[0] == name
        self.checked = {"pictures": total, "answered": answered, "precision": round(right / answered, 4) if answered else None}
        return self.checked

    @property
    def usable(self) -> bool:
        return self.checked.get("answered", 0) >= MIN_CHECKED and (self.checked.get("precision") or 0) >= MIN_PRECISION

    def save(self, path: str | Path) -> None:
        p = Path(path)
        p.parent.mkdir(parents=True, exist_ok=True)
        with p.open("wb") as f:
            np.savez_compressed(f, v=self.v, meta=np.array(json.dumps({"labels": self.labels, "accept": self.accept, "margin": self.margin, "checked": self.checked})))

    @classmethod
    def load(cls, path: str | Path) -> Optional["Neighbours"]:
        try:
            with np.load(path, allow_pickle=False) as z:
                m = json.loads(str(z["meta"]))
                return cls(z["v"], m["labels"], m["accept"], m["margin"], m["checked"])
        except (OSError, ValueError, KeyError):
            return None
