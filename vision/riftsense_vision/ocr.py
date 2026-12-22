"""Text recognition behind one interface, so the engine can be replaced.

Engines:
  rapidocr   default. PP-OCR models that come inside the rapidocr package; they
             run on the CPU through ONNX Runtime and nothing is downloaded.
  tesseract  optional, only when it is already installed on the computer.
"""

from __future__ import annotations

import logging
import shutil
import subprocess
from dataclasses import dataclass
from typing import Optional, Protocol, Sequence

import cv2
import numpy as np

from . import parse
from .models import Reading, Region, Status

MIN_CONFIDENCE = 0.6
# Fields next to other text (player names, panels) must be read without any repair.
STRICT_KINDS = {"health_tft": 0.9}


@dataclass(frozen=True)
class Token:
    text: str
    confidence: float
    box: tuple[float, float, float, float]  # x, y, w, h in pixels of the picture given


class OcrProvider(Protocol):
    name: str

    def lines(self, crops: Sequence[np.ndarray]) -> list[tuple[str, float]]:
        """Reads crops that each hold one line of text."""

    def find(self, image: np.ndarray) -> list[Token]:
        """Finds and reads all text in a picture."""


# ------------------------------------------------------------- preprocessing

def prepare(crop: np.ndarray, mode: str = "plain", height: int = 40) -> np.ndarray:
    """``plain`` keeps colours and only resizes; the others are for hard cases."""
    if crop.size == 0:
        return np.zeros((height, height, 3), np.uint8)
    k = height / crop.shape[0]
    out = cv2.resize(crop, (max(8, round(crop.shape[1] * k)), height), interpolation=cv2.INTER_CUBIC if k > 1 else cv2.INTER_AREA)
    if mode != "plain":
        g = cv2.cvtColor(out, cv2.COLOR_BGR2GRAY)
        g = cv2.bilateralFilter(g, 5, 40, 40)                              # noise from compression
        g = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(4, 4)).apply(g)   # contrast
        if mode == "threshold":
            _, g = cv2.threshold(g, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
            if np.count_nonzero(g) > g.size / 2:
                g = 255 - g
        out = cv2.cvtColor(g, cv2.COLOR_GRAY2BGR)
    return cv2.copyMakeBorder(out, 4, 4, 8, 8, cv2.BORDER_REPLICATE)


def text_columns(crop: np.ndarray, gap: float = 0.8) -> np.ndarray:
    """Cuts empty space at both ends, because it lowers the accuracy of short numbers."""
    g = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
    lo, hi = np.percentile(g, 20), g.max()
    if hi - lo < 40:
        return crop
    cols = np.flatnonzero((g > lo + 0.6 * (hi - lo)).any(axis=0))
    if not len(cols):
        return crop
    pad = max(2, round(crop.shape[0] * gap / 4))
    return crop[:, max(0, cols[0] - pad): cols[-1] + pad + 1]


# ------------------------------------------------------------------- engines

class RapidOcr:
    name = "rapidocr"

    def __init__(self, threads: int = 2, device: str = "cpu"):
        logging.getLogger("RapidOCR").setLevel(logging.ERROR)
        from rapidocr import RapidOCR
        self._o = RapidOCR(params={
            "Global.log_level": "error",
            "EngineConfig.onnxruntime.intra_op_num_threads": threads,
            "EngineConfig.onnxruntime.inter_op_num_threads": 1,
            "EngineConfig.onnxruntime.use_cuda": device == "cuda",
            "EngineConfig.onnxruntime.use_dml": device == "directml",
        })

    def lines(self, crops):
        out = []
        for c in crops:
            r = self._o(c, use_det=False, use_cls=False, use_rec=True)
            out.append((r.txts[0], float(r.scores[0])) if r.txts else ("", 0.0))
        return out

    def find(self, image):
        # the flags are remembered between calls, so all of them are given every time
        r = self._o(image, use_det=True, use_cls=False, use_rec=True)
        if getattr(r, "boxes", None) is None or not r.txts:
            return []
        out = []
        for text, score, box in zip(r.txts, r.scores, r.boxes):
            x, y = box.min(axis=0)
            x2, y2 = box.max(axis=0)
            out.append(Token(text, float(score), (float(x), float(y), float(x2 - x), float(y2 - y))))
        return out


class Tesseract:
    """Uses an installed tesseract program (Apache-2.0). Never bundled or downloaded."""

    name = "tesseract"

    def __init__(self, **_):
        self._exe = shutil.which("tesseract")
        if not self._exe:
            raise RuntimeError("tesseract is not installed")

    def _tsv(self, image, psm):
        ok, buf = cv2.imencode(".png", image)
        r = subprocess.run([self._exe, "stdin", "stdout", "--psm", str(psm), "tsv"], input=buf.tobytes(), capture_output=True, timeout=20)
        for row in r.stdout.decode("utf-8", "replace").splitlines()[1:]:
            c = row.split("\t")
            if len(c) >= 12 and c[11].strip() and float(c[10]) >= 0:
                yield Token(c[11].strip(), float(c[10]) / 100, tuple(map(float, c[6:10])))

    def lines(self, crops):
        out = []
        for c in crops:
            t = list(self._tsv(c, 7))
            out.append((" ".join(x.text for x in t), min((x.confidence for x in t), default=0.0)))
        return out

    def find(self, image):
        return list(self._tsv(image, 11))


PROVIDERS = {"rapidocr": RapidOcr, "tesseract": Tesseract}


def create(name: str = "rapidocr", **options) -> OcrProvider:
    if name not in PROVIDERS:
        raise ValueError(f"unknown OCR engine: {name}")
    return PROVIDERS[name](**options)


# --------------------------------------------------------------- field reader

class FieldReader:
    """Reads named fields and keeps the last result while the pixels do not change."""

    def __init__(self, provider: OcrProvider):
        self.provider = provider
        self._last: dict[str, tuple[np.ndarray, Reading]] = {}
        self.calls = 0
        self.reused = 0

    @staticmethod
    def _signature(crop: np.ndarray) -> np.ndarray:
        g = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
        return cv2.resize(g, (min(64, g.shape[1]), min(24, g.shape[0])), interpolation=cv2.INTER_AREA).astype(np.int16)

    def read(self, field: str, kind: str, crop: np.ndarray, t: float, region: Optional[Region] = None) -> Reading:
        method = f"ocr:{self.provider.name}"
        if crop.size == 0 or min(crop.shape[:2]) < 5:
            return Reading(field=field, t=t, region=region, method=method, status=Status.empty)
        sig = self._signature(crop)
        old = self._last.get(field)
        # the highest difference, not the average: one changed digit is a small part of the picture
        if old is not None and old[0].shape == sig.shape and np.abs(old[0] - sig).max() < 28:
            self.reused += 1
            return old[1].model_copy(update={"t": t})
        reading = self._recognize(field, kind, crop, t, region, method)
        self._last[field] = (sig, reading)
        return reading

    def _recognize(self, field, kind, crop, t, region, method) -> Reading:
        g = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
        if int(g.max()) - int(np.percentile(g, 10)) < 45:
            return Reading(field=field, t=t, region=region, method="contrast", status=Status.empty)
        best = Reading(field=field, t=t, region=region, method=method, status=Status.empty)
        trimmed = text_columns(crop)
        for mode in ("plain", "contrast", "threshold"):
            self.calls += 1
            raw, conf = self.provider.lines([prepare(trimmed, mode)])[0]
            raw = raw.strip()
            if not raw:
                continue
            value, factor = parse.KINDS[kind](raw)
            conf = round(min(1.0, conf) * factor, 3)
            if value is not None and conf >= STRICT_KINDS.get(kind, MIN_CONFIDENCE):
                if conf > best.confidence:
                    best = Reading(field=field, raw=raw, value=value, confidence=conf, t=t, region=region, method=f"{method}/{mode}")
                if conf >= 0.85:
                    break
            elif best.value is None:
                best = Reading(field=field, raw=raw, t=t, region=region, method=f"{method}/{mode}", status=Status.rejected)
            if kind == "name":
                break
        return best
