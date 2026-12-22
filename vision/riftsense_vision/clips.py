"""Which parts of a recording are worth watching again.

A clip is a start and an end in the original recording, so playing it needs no
copy. A file is only written when the person asks for one, and only locally.
"""

from __future__ import annotations

from typing import Optional

from pydantic import Field

from .models import Event, Strict


class Window(Strict):
    before: float = Field(ge=0, le=120)
    after: float = Field(ge=0, le=120)


DEFAULT_WINDOWS: dict[str, Window] = {
    "death": Window(before=15, after=10),
    "kill": Window(before=10, after=5),
    "objective": Window(before=20, after=10),
    "fight": Window(before=10, after=8),
    "health_drop": Window(before=8, after=5),
    "combat": Window(before=3, after=3),
    "health_loss": Window(before=20, after=3),
    "augments_offered": Window(before=2, after=25),
    "elimination": Window(before=30, after=5),
}


class Clip(Strict):
    start: float
    end: float
    kinds: list[str]
    marks: list[float]
    label: str
    stage: Optional[str] = None
    game_clock: Optional[float] = None
    confidence: float


def plan(events: list[Event], duration: Optional[float], windows: Optional[dict[str, Window]] = None, limit: int = 60) -> list[Clip]:
    """Windows around events; those of the same kind that overlap become one clip."""
    w = {**DEFAULT_WINDOWS, **(windows or {})}
    out: list[Clip] = []
    for e in sorted(events, key=lambda e: e.t):
        if e.kind not in w:
            continue
        start = max(0.0, e.t - w[e.kind].before)
        end = (e.t_end or e.t) + w[e.kind].after
        end = min(end, duration) if duration else end
        if end <= start:
            continue
        same = next((c for c in reversed(out) if c.label == e.kind and start <= c.end), None)
        # whole rounds stay separate, and joined clips stay short enough to watch
        if same and e.kind != "combat" and end - same.start <= 60:
            same.end = round(max(same.end, end), 2)
            same.marks.append(e.t)
            same.confidence = min(same.confidence, e.confidence)
            continue
        out.append(Clip(start=round(start, 2), end=round(end, 2), kinds=[e.kind], marks=[e.t], label=e.kind, stage=e.stage, game_clock=e.game_clock, confidence=e.confidence))
    order = {k: i for i, k in enumerate(DEFAULT_WINDOWS)}
    best = sorted(out, key=lambda c: (order.get(c.label, 99), -c.confidence, c.start))[:limit]
    return sorted(best, key=lambda c: c.start)
