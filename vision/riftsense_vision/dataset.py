"""Pictures and labels for training and for measuring accuracy.

Rules this file enforces:
  * a recording belongs to exactly one of train, val and test. Frames of one
    recording look alike, so splitting by frame would make results look better
    than they are;
  * only labels made or confirmed by a person count as truth;
  * a published version never changes and can be checked by its hash;
  * recordings need a stated right to use them before anything is exported.
"""

from __future__ import annotations

import hashlib
import json
import time
import uuid
from pathlib import Path
from typing import Literal, Optional

from pydantic import Field, model_validator

from .models import Region, Strict
from .video import frame_at, load_image, save_image

Split = Literal["train", "val", "test"]
RATIOS: dict[str, float] = {"train": 0.7, "val": 0.15, "test": 0.15}


class Source(Strict):
    id: str
    file_name: str
    game: Literal["lol", "tft"]
    patch: Optional[str] = None
    rights: Literal["own_recording", "licensed", "unknown"] = "unknown"
    license: Optional[str] = None
    synthetic: bool = False
    split: Optional[Split] = None   # set by hand; otherwise chosen automatically

    @model_validator(mode="after")
    def _license(self):
        if self.rights == "licensed" and not self.license:
            raise ValueError("a licensed source needs the name of its license")
        return self


class Frame(Strict):
    id: str
    source: str
    t: float
    image: str
    width: int
    height: int


class Label(Strict):
    id: str
    frame: str
    field: str                       # e.g. "champion", "gold", "item"
    value: str
    box: Optional[Region] = None
    author: Literal["person", "detector"]
    confidence: float = Field(1.0, ge=0, le=1)
    # what the detector said before a person changed it
    corrected_from: Optional[str] = None


class Version(Strict):
    name: str
    created: float
    labels: list[str]
    splits: dict[str, Split]
    counts: dict[str, int]
    hash: str
    note: str = ""


class Manifest(Strict):
    schema_version: int = 1
    sources: dict[str, Source] = {}
    frames: dict[str, Frame] = {}
    labels: dict[str, Label] = {}
    versions: dict[str, Version] = {}


class Dataset:
    def __init__(self, folder: str | Path):
        self.folder = Path(folder)
        self.file = self.folder / "dataset.json"
        self.m = Manifest.model_validate_json(self.file.read_text("utf-8")) if self.file.exists() else Manifest()

    def save(self) -> None:
        self.folder.mkdir(parents=True, exist_ok=True)
        tmp = self.file.with_suffix(".tmp")
        tmp.write_text(self.m.model_dump_json(indent=1), "utf-8")
        tmp.replace(self.file)

    # --------------------------------------------------------------- content

    def add_source(self, video: str | Path, game: str, rights: str = "unknown", license: Optional[str] = None,
                   patch: Optional[str] = None, synthetic: bool = False, split: Optional[Split] = None) -> str:
        p = Path(video)
        h = hashlib.sha256(str(p.stat().st_size).encode())
        with p.open("rb") as f:
            h.update(f.read(1 << 20))
        ident = h.hexdigest()[:16]
        # once marked as drawn, a recording can never become "real" by adding it again
        synthetic = synthetic or (ident in self.m.sources and self.m.sources[ident].synthetic)
        # the file name only: a folder path can hold the person's name
        self.m.sources[ident] = Source(id=ident, file_name=p.name, game=game, rights=rights, license=license, patch=patch, synthetic=synthetic, split=split)
        self.save()
        return ident

    def add_frames(self, source: str, video: str | Path, times: list[float]) -> list[str]:
        if source not in self.m.sources:
            raise ValueError("unknown recording")
        out = []
        for t in times:
            ident = f"{source}-{round(t * 1000):09d}"
            if ident not in self.m.frames:
                img = frame_at(video, t)
                if img is None:
                    continue
                rel = f"frames/{ident}.png"
                save_image(self.folder / rel, img)
                self.m.frames[ident] = Frame(id=ident, source=source, t=t, image=rel, width=img.shape[1], height=img.shape[0])
            out.append(ident)
        self.save()
        return out

    def add_label(self, frame: str, field: str, value: str, box: Optional[dict] = None, author: str = "person", confidence: float = 1.0,
                  detected: Optional[str] = None, single: bool = False) -> str:
        """``detected``: what the module had read before the person answered. ``single``: one answer per field and picture."""
        if frame not in self.m.frames:
            raise ValueError("unknown picture")
        if single:
            for n in [n for n, x in self.m.labels.items() if x.frame == frame and x.field == field]:
                del self.m.labels[n]
        ident = uuid.uuid4().hex[:12]
        self.m.labels[ident] = Label(id=ident, frame=frame, field=field, value=value, box=Region(**box) if box else None, author=author, confidence=confidence,
                                     corrected_from=detected if detected is not None and detected != value else None)
        self.save()
        return ident

    def correct(self, label: str, value: Optional[str] = None, box: Optional[dict] = None) -> None:
        """A person confirms or changes what a detector said. The old value is kept."""
        old = self.m.labels[label]
        new = old.value if value is None else value
        self.m.labels[label] = old.model_copy(update={
            "value": new, "box": Region(**box) if box else old.box, "author": "person", "confidence": 1.0,
            "corrected_from": old.value if old.author == "detector" and new != old.value else old.corrected_from})
        self.save()

    def remove(self, kind: Literal["label", "frame", "source"], ident: str) -> None:
        """Also removes everything that belongs to it. Published versions keep only the ids."""
        if kind == "label":
            self.m.labels.pop(ident, None)
        elif kind == "frame":
            f = self.m.frames.pop(ident, None)
            if f:
                (self.folder / f.image).unlink(missing_ok=True)
            for n in [n for n, x in self.m.labels.items() if x.frame == ident]:
                del self.m.labels[n]
        else:
            for n in [n for n, x in self.m.frames.items() if x.source == ident]:
                self.remove("frame", n)
            self.m.sources.pop(ident, None)
        self.save()

    # ---------------------------------------------------------------- splits

    def splits(self) -> dict[str, Split]:
        """One split per recording. The same recordings always give the same result."""
        used = sorted({f.source for f in self.m.frames.values()})
        out: dict[str, Split] = {s: self.m.sources[s].split for s in used if self.m.sources[s].split}
        for s in used:
            # drawn pictures are never used to measure accuracy
            if self.m.sources[s].synthetic:
                out[s] = "train"
        rest = sorted((s for s in used if s not in out), key=lambda s: hashlib.sha256(f"split:{s}".encode()).hexdigest())
        real = [s for s in used if not self.m.sources[s].synthetic]
        want = {k: round(len(real) * RATIOS[k]) for k in ("test", "val")}
        if len(real) >= 3:
            want = {k: max(1, v) for k, v in want.items()}
        for k in ("test", "val"):
            while rest and sum(out[s] == k for s in out) < want[k]:
                out[rest.pop(0)] = k
        for s in rest:
            out[s] = "train"
        return out

    def publish(self, name: str, note: str = "") -> Version:
        if name in self.m.versions:
            raise ValueError("a published version cannot be changed; choose another name")
        labels = sorted(i for i, x in self.m.labels.items() if x.author == "person")
        if not labels:
            raise ValueError("there are no labels confirmed by a person")
        splits = {s: k for s, k in self.splits().items() if any(self.m.frames[self.m.labels[i].frame].source == s for i in labels)}
        body = [[i, self.m.labels[i].model_dump(mode="json")] for i in labels] + [sorted(splits.items())]
        counts = {k: sum(splits[self.m.frames[self.m.labels[i].frame].source] == k for i in labels) for k in RATIOS}
        v = Version(name=name, created=time.time(), labels=labels, splits=splits, counts=counts, note=note,
                    hash=hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest())
        self.m.versions[name] = v
        self.save()
        return v

    def verify(self, name: str) -> bool:
        """False when labels were changed or removed after the version was published."""
        v = self.m.versions[name]
        if any(i not in self.m.labels for i in v.labels):
            return False
        body = [[i, self.m.labels[i].model_dump(mode="json")] for i in v.labels] + [sorted(v.splits.items())]
        return hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest() == v.hash

    # ---------------------------------------------------------------- export

    def crops(self, version: str, field: str, split: Split):
        """(picture, value) for every label of a field that has a box."""
        v = self.m.versions[version]
        for i in v.labels:
            x = self.m.labels.get(i)
            if not x or x.field != field or not x.box or v.splits[self.m.frames[x.frame].source] != split:
                continue
            f = self.m.frames[x.frame]
            img = load_image(self.folder / f.image)
            if img is not None:
                x0, y0 = round(x.box.x * f.width), round(x.box.y * f.height)
                yield img[max(0, y0):y0 + round(x.box.h * f.height), max(0, x0):x0 + round(x.box.w * f.width)], x.value

    def export_yolo(self, version: str, field: str, out: str | Path) -> dict:
        v = self.m.versions[version]
        if not self.verify(version):
            raise ValueError("labels changed after this version was published")
        unclear = sorted({self.m.sources[s].file_name for s in v.splits if self.m.sources[s].rights == "unknown"})
        if unclear:
            raise ValueError("state the right to use these recordings first: " + ", ".join(unclear))
        out = Path(out)
        picked = [self.m.labels[i] for i in v.labels if self.m.labels[i].field == field and self.m.labels[i].box]
        classes = sorted({x.value for x in picked})
        lines: dict[str, list[str]] = {}
        for x in picked:
            b = x.box
            lines.setdefault(x.frame, []).append(f"{classes.index(x.value)} {b.x + b.w / 2:.6f} {b.y + b.h / 2:.6f} {b.w:.6f} {b.h:.6f}")
        for frame, rows in lines.items():
            f, split = self.m.frames[frame], v.splits[self.m.frames[frame].source]
            for sub in ("images", "labels"):
                (out / sub / split).mkdir(parents=True, exist_ok=True)
            (out / "images" / split / f"{frame}.png").write_bytes((self.folder / f.image).read_bytes())
            (out / "labels" / split / f"{frame}.txt").write_text("\n".join(rows) + "\n", "utf-8")
        (out / "data.yaml").write_text(f"train: images/train\nval: images/val\ntest: images/test\nnames: {json.dumps(classes, ensure_ascii=False)}\n", "utf-8")
        (out / "SOURCES.json").write_text(json.dumps([{"file": s.file_name, "rights": s.rights, "license": s.license, "split": v.splits[s.id]}
                                                      for s in (self.m.sources[i] for i in v.splits)], indent=1, ensure_ascii=False), "utf-8")
        return {"classes": classes, "pictures": len(lines), "boxes": len(picked)}
