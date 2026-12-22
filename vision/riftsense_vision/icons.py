"""Recognises item icons by comparing them with the official pictures.

The pictures come from Riot's Data Dragon and are kept on the computer. They are
fetched only when the person starts it (``assets`` command), never while a
recording is being analysed. Without them items stay unknown.
"""

from __future__ import annotations

import json
import re
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Callable, Optional

import cv2
import numpy as np

from .video import load_image

HOST = "https://ddragon.leagueoflegends.com"
SIZE = 24


def _get(url: str) -> bytes:
    if not url.startswith(HOST + "/"):
        raise ValueError("only Data Dragon is allowed")
    req = urllib.request.Request(url, headers={"User-Agent": "RiftSense-Vision"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.read()


def fetch(folder: str | Path, version: str, language: str = "en_US", progress: Callable[[float], None] = lambda p: None) -> dict:
    """Downloads item pictures and champion names of one patch."""
    if not re.fullmatch(r"\d{1,2}\.\d{1,2}\.\d{1,2}", version) or not re.fullmatch(r"[a-z]{2}_[A-Z]{2}", language):
        raise ValueError("bad version or language")
    base = Path(folder) / version
    jobs, index = [], {}
    for game, source in (("tft", "tft-item"), ("lol", "item")):
        data = json.loads(_get(f"{HOST}/cdn/{version}/data/{language}/{source}.json"))["data"]
        index[game] = {}
        for key, v in data.items():
            img = v.get("image", {}).get("full", "")
            # tutorial and event copies share pictures with the real items
            if not re.fullmatch(r"[\w.\-' ]+\.png", img) or "Tutorial" in key or "Augment" in key:
                continue
            ident = str(v.get("id") or key)
            index[game][ident] = {"name": v.get("name", ""), "image": img}
            jobs.append((f"{HOST}/cdn/{version}/img/{source}/{img}".replace(" ", "%20"), base / game / img))
    # champion portraits and summoner spells of League of Legends
    for key, source, folder_ in (("lol_champions", "champion", "champion"), ("lol_spells", "summoner", "spell")):
        data = json.loads(_get(f"{HOST}/cdn/{version}/data/{language}/{source}.json"))["data"]
        index[key] = {k: {"name": v.get("name", ""), "image": v["image"]["full"]} for k, v in data.items() if re.fullmatch(r"\w+\.png", v["image"]["full"])}
        jobs += [(f"{HOST}/cdn/{version}/img/{folder_}/{v['image']}", base / key / v["image"]) for v in index[key].values()]
    names = json.loads(_get(f"{HOST}/cdn/{version}/data/{language}/tft-champion.json"))["data"]
    index["tft_champions"] = {str(v.get("id") or k): {"name": v.get("name", ""), "cost": v.get("tier")} for k, v in names.items()}
    done = 0

    def one(job):
        url, path = job
        if path.exists():
            return
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(_get(url))
        except OSError:
            pass  # a missing picture only means that one item stays unknown

    with ThreadPoolExecutor(8) as pool:
        for _ in pool.map(one, jobs):
            done += 1
            progress(done / len(jobs))
    (base / f"index.{language}.json").write_text(json.dumps(index, ensure_ascii=False), "utf-8")
    return {"version": version, "language": language, "pictures": sum(1 for _, p in jobs if p.exists()), "wanted": len(jobs)}


def tft_names(folder: str | Path, language: Optional[str] = None) -> dict[str, tuple[str, str]]:
    """Official champion names (every downloaded language) -> (id, name)."""
    out = {}
    for f in sorted(Path(folder).glob(f"*/index.{language or '*'}.json")):
        for ident, v in json.loads(f.read_text("utf-8")).get("tft_champions", {}).items():
            if v["name"]:
                out[fold(v["name"])] = (ident, v["name"])
    return out


def fold(text: str) -> str:
    return "".join(c for c in text.casefold() if c.isalnum())


def _vector(img: np.ndarray) -> np.ndarray:
    """Centre of the icon, with brightness and contrast removed."""
    v = cv2.resize(img, (SIZE, SIZE), interpolation=cv2.INTER_AREA)[2:-2, 2:-2].astype(np.float32)
    v = v - v.mean(axis=(0, 1))
    n = np.linalg.norm(v)
    return (v / n).ravel() if n > 60 else np.zeros(v.size, np.float32)


class IconMatcher:
    def __init__(self, names: list[str], images: list[np.ndarray], accept: float = 0.72, margin: float = 0.05):
        self.names, self.accept, self.margin = names, accept, margin
        self.bank = np.stack([_vector(i) for i in images]) if images else np.zeros((0, 1), np.float32)

    @classmethod
    def load(cls, folder: str | Path, game: str, version: Optional[str] = None, language: str = "en_US") -> Optional["IconMatcher"]:
        base = Path(folder)
        found = sorted((p for p in base.glob(f"{version or '*'}/index.{language}.json")), key=lambda p: [int(x) for x in p.parent.name.split(".")])
        if not found:
            return None
        index = json.loads(found[-1].read_text("utf-8")).get(game, {})
        names, images = [], []
        for ident, v in index.items():
            p = found[-1].parent / game / v["image"]
            img = load_image(p)
            if img is not None:
                names.append(ident)
                images.append(img)
        return cls(names, images) if names else None

    def match(self, crop: np.ndarray) -> Optional[tuple[str, float]]:
        """The item, or nothing when it does not look enough like one or looks like two."""
        if not len(self.bank) or crop.size == 0 or min(crop.shape[:2]) < 10:
            return None
        h, w = crop.shape[:2]
        best = np.full(len(self.bank), -1.0)
        m = max(1, round(w / 24))
        for dx in (0, m, -m):
            for dy in (0, m, -m):
                c = crop[max(0, m + dy):h - m + min(0, dy) + 0, max(0, m + dx):w - m + min(0, dx) + 0]
                if min(c.shape[:2]) < 8:
                    continue
                best = np.maximum(best, self.bank @ _vector(c))
        order = np.argsort(-best)
        top = float(best[order[0]])
        if top < self.accept:
            return None
        for i in order[1:]:
            # the same picture under another name (normal and event copies) is not a second candidate
            if float(self.bank[order[0]] @ self.bank[i]) > 0.97:
                continue
            if top - float(best[i]) < self.margin:
                return None
            break
        return self.names[order[0]], round(top, 3)


def occupied(crop: np.ndarray) -> bool:
    """An empty slot is dark and flat."""
    if crop.size == 0:
        return False
    g = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
    m = max(1, g.shape[0] // 6)
    g = g[m:-m, m:-m]
    return bool(g.std() > 16 or g.mean() > 70)
