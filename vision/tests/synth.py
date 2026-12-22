"""Draws test pictures. They only imitate WHERE things are, not how the game looks.

Everything here is made up and used by tests only. It is not part of the
package and must never be shown or stored as data of a real game.
"""

from __future__ import annotations

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from riftsense_vision.calibration import _default_groups, layout

GREEN, RED, BLUE = (22, 220, 22), (30, 30, 205), (205, 130, 40)  # BGR
BADGE = {1: (90, 130, 190), 2: (225, 220, 215), 3: (40, 190, 240)}


class Canvas:
    def __init__(self, game: str, size=(1920, 1080), hud=1.0, seed=1):
        self.lay = layout(game)
        self.w, self.h = size
        self.groups = _default_groups(self.lay, (0, 0, *size), hud)
        rng = np.random.default_rng(seed)
        small = rng.integers(40, 120, (18, 32, 3), np.uint8)
        # a green and brown world with soft shapes
        self.img = cv2.resize((small * np.array([0.6, 0.9, 0.7])).astype(np.uint8), size, interpolation=cv2.INTER_CUBIC)

    def box(self, name):
        el = self.lay["elements"][name]
        g = self.groups[el["group"]]
        x, y, w, h = el["box"]
        return g.dx + x * g.scale, g.dy + y * g.scale, w * g.scale, h * g.scale

    def fill(self, name, color, share=1.0, pad=0):
        x, y, w, h = self.box(name)
        cv2.rectangle(self.img, (round(x - pad), round(y - pad)), (round(x + w * share + pad), round(y + h + pad)), color, -1)

    def text(self, name, text, align="center", color=(235, 230, 215), back=(18, 14, 10), size=0.78):
        x, y, w, h = self.box(name)
        if back is not None:
            cv2.rectangle(self.img, (round(x - 4), round(y - 1)), (round(x + w + 4), round(y + h + 1)), back, -1)
        im = Image.fromarray(self.img[:, :, ::-1])
        d = ImageDraw.Draw(im)
        font = ImageFont.load_default(size=max(6, h * size))
        l, t, r, b = d.textbbox((0, 0), text, font=font)
        px = x + 3 if align == "left" else x + w - (r - l) - 5 if align == "right" else x + (w - (r - l)) / 2 - l
        el = self.lay["elements"][name]
        if "text_x" in el:  # the same place the text has in the real game
            at = x + (el["text_x"] - el["box"][0]) * self.groups[el["group"]].scale
            # text_x of a left edge was measured on found boxes, which start a little before the letters
            px = at + 3 * self.groups[el["group"]].scale if align == "left" else at - (r - l) / 2 - l
        d.text((px, y + (h - (b - t)) / 2 - t), text, font=font, fill=color)
        self.img = np.array(im)[:, :, ::-1].copy()

    def icon(self, name, picture):
        x, y, w, h = self.box(name)
        self.img[round(y):round(y) + round(h), round(x):round(x) + round(w)] = cv2.resize(picture, (round(w), round(h)), interpolation=cv2.INTER_AREA)


def pattern(seed: int, size=64) -> np.ndarray:
    """A picture that stands in for an icon."""
    rng = np.random.default_rng(seed)
    return cv2.resize(rng.integers(0, 256, (6, 6, 3), np.uint8), (size, size), interpolation=cv2.INTER_CUBIC)


def lol(clock=754, kda=(3, 2, 5), cs=112, hp=(1430, 1890), mana=(400, 820), level=9, gold=1265, items=(), size=(1920, 1080), hud=1.0,
        cooldown=None, portrait=None, seed=1) -> np.ndarray:
    c = Canvas("lol", size, hud, seed)
    if portrait is not None:
        c.icon("portrait", portrait)
    c.text("clock", f"{clock // 60}:{clock % 60:02d}")
    c.text("kda", "/".join(map(str, kda)))
    c.text("cs", str(cs))
    c.text("team_kills_own", "14")
    c.text("team_kills_enemy", "11")
    for bar, text, v, color in (("health_bar", "health", hp, (50, 170, 40)), ("mana_bar", "mana", mana, (190, 110, 30))):
        c.fill(bar, (16, 12, 10))
        if v[0]:
            c.fill(bar, color, v[0] / v[1])
        c.text(text, f"{v[0]} / {v[1]}", back=None)
    c.text("level", str(level))
    c.text("gold", str(gold))
    for i in range(1, 7):
        c.fill(f"item{i}", (12, 10, 8))
    for i, p in enumerate(items, 1):
        c.icon(f"item{i}", p)
    for k in "QWER":
        c.icon(f"ability_{k}", pattern(100 + ord(k)))
        if cooldown and k in cooldown:
            x, y, w, h = (round(v) for v in c.box(f"ability_{k}"))
            c.img[y:y + h, x:x + w] = c.img[y:y + h, x:x + w] // 5
            c.text(f"cooldown_{k}", str(cooldown[k]), back=None)
    return c.img


def tft(stage="3-2", level=6, xp=(18, 36), gold=50, health=80, own_row=5, units=(), shop=(("Ahri", 4), ("Vi", 2), None, ("Jinx", 5), ("Zed", 1)),
        size=(1920, 1080), seed=2, message=None) -> np.ndarray:
    """units: (side, row, col, stars, share, [icons]); row 0 is the bench."""
    from riftsense_vision.board import Board
    from riftsense_vision.calibration import manual

    if size[1] < 1080:
        # a small recording is a large picture made smaller, not a small drawing
        big = tft(stage, level, xp, gold, health, own_row, units, shop, (round(size[0] * 1080 / size[1]), 1080), seed, message)
        return cv2.resize(big, size, interpolation=cv2.INTER_AREA)
    c = Canvas("tft", size, seed=seed)
    if stage:
        c.text("stage", stage)
    if level:
        c.text("level", f"Lvl. {level}", "left")
        c.text("xp", f"{xp[0]}/{xp[1]}")
    if gold is not None:
        c.text("gold", str(gold))
        for i in range(1, 6):
            for part in ("name", "cost"):
                c.fill(f"shop{i}_{part}", (18, 14, 10), pad=3)
            s = shop[i - 1] if i <= len(shop) else None
            if s:
                c.text(f"shop{i}_name", s[0], "left")
                c.text(f"shop{i}_cost", str(s[1]))
    if health is not None:
        c.text(f"own_health{own_row}", str(health))
        x, y, w, h = c.box(f"own_health{own_row}")
        for yy in (y - h * 0.15, y + h * 1.1):
            cv2.line(c.img, (round(x - 6), round(yy)), (round(x + w + 6), round(yy)), (70, 150, 190), max(1, round(2 * c.h / 1080)))
    b = Board(manual("tft", size), c.lay)
    s = size[1] / 1080
    g = c.groups["center"]
    for side, row, col, stars, share, icons in units:
        hx, hy = b.bench[col - 1] if row == 0 else b.hexes[(side, row, col)]
        x = hx + (hx - 960) * 0.045 - 33
        y = hy - (90 if row == 0 else 104 * (0.75 + 0.25 * hy / 600))
        px, py = g.dx + x * g.scale, g.dy + y * g.scale
        R = lambda a, b_, w, h, col_: cv2.rectangle(c.img, (round(px + a * s), round(py + b_ * s)), (round(px + (a + w) * s) - 1, round(py + (b_ + h) * s) - 1), col_, -1)
        R(-14, -3, 13, 14, (25, 18, 12))
        cv2.circle(c.img, (round(px - 7 * s), round(py + 4 * s)), round(5 * s), BADGE[stars], -1)
        R(-2, -2, 70, 12, (30, 18, 5))
        R(0, 0, 66 * share, 5, GREEN if side == "own" else RED)
        R(0, 6, 30, 3, BLUE)
        for i, p in enumerate(icons):
            R(-7 + 25 * i, 10, 25, 25, (4, 3, 2))
            x0, y0, n = round(px + (-6 + 25 * i) * s), round(py + 11 * s), round(23 * s)
            c.img[y0:y0 + n, x0:x0 + n] = cv2.resize(p, (n, n), interpolation=cv2.INTER_AREA)
    if message:
        im = Image.fromarray(c.img[:, :, ::-1])
        ImageDraw.Draw(im).text((size[0] * 0.42, size[1] * 0.38), message, font=ImageFont.load_default(size=60 * s), fill=(250, 240, 210))
        c.img = np.array(im)[:, :, ::-1].copy()
    return c.img


def video(path, frames, fps=2, codec="mp4v", size=None):
    """``frames`` is a list of (seconds, picture)."""
    h, w = frames[0][1].shape[:2]
    out = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*codec), fps, size or (w, h))
    assert out.isOpened()
    for seconds, img in frames:
        for _ in range(round(seconds * fps)):
            out.write(img)
    out.release()
    return path
