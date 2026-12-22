"""Checks readings against the frames around them.

A completed recording can be read in both directions, so a value is judged by
what came before and after it. A reading that does not fit is marked, not
changed: nothing is interpolated and no missing value is filled in.
"""

from __future__ import annotations

from bisect import bisect_right
from typing import Any, Callable, Iterable, Optional

from .models import Reading, Status
from .parse import stage_number

MONOTONE: dict[str, Callable[[Any], Any]] = {
    "clock": lambda v: v, "stage": stage_number, "cs": lambda v: v, "team_kills_own": lambda v: v, "team_kills_enemy": lambda v: v,
    "level": lambda v: v,
}
# values that can go both ways but do not jump away and back within a moment
STEADY = {"gold", "health", "mana", "xp", "streak"}
CLOCK_SLACK = 4.0


def good(series: Iterable[Reading]) -> list[Reading]:
    return [r for r in series if r.status == Status.ok and r.value is not None]


def _heaviest_rising(items: list[tuple[Any, float]]) -> set[int]:
    """Indices of the non-decreasing chain with the highest total weight."""
    keys = sorted({v for v, _ in items})
    pos = {k: i + 1 for i, k in enumerate(keys)}
    tree: list[tuple[float, int]] = [(0.0, -1)] * (len(keys) + 1)
    prev = [-1] * len(items)
    best = (0.0, -1)
    for i, (v, w) in enumerate(items):
        p, top = pos[v], (0.0, -1)
        while p > 0:
            top = max(top, tree[p])
            p -= p & -p
        prev[i] = top[1]
        cur = (top[0] + w, i)
        best = max(best, cur)
        p = pos[v]
        while p <= len(keys):
            tree[p] = max(tree[p], cur)
            p += p & -p
    out, i = set(), best[1]
    while i >= 0:
        out.add(i)
        i = prev[i]
    return out


def rising(series: list[Reading], key: Callable[[Any], Any]) -> list[Reading]:
    idx = [i for i, r in enumerate(series) if r.status == Status.ok and r.value is not None]
    keep = _heaviest_rising([(key(series[i].value), series[i].confidence) for i in idx])
    out = list(series)
    for n, i in enumerate(idx):
        if n not in keep:
            out[i] = series[i].reject(Status.inconsistent)
    return out


def clock_rate(series: list[Reading]) -> list[Reading]:
    """The game timer runs at the speed of the video, unless the video was cut or paused.

    Small steps forward that no cut explains are reading mistakes: a value must
    agree with a neighbour within a few seconds.
    """
    ok = good(series)
    bad = set()
    for i, r in enumerate(ok):
        near = [q for q in (ok[i - 1] if i else None, ok[i + 1] if i + 1 < len(ok) else None) if q]
        if near and all(abs((r.value - q.value) - (r.t - q.t)) > CLOCK_SLACK for q in near) and len(near) == 2:
            bad.add(id(r))
    return [r.reject(Status.inconsistent) if id(r) in bad else r for r in series]


def steady(series: list[Reading], window: float = 6.0) -> list[Reading]:
    """Refuses a value that appears once between two equal ones."""
    ok = good(series)
    bad = set()
    for a, b, c in zip(ok, ok[1:], ok[2:]):
        if a.value == c.value != b.value and c.t - a.t <= window and id(a) not in bad:
            bad.add(id(b))
    return [r.reject(Status.inconsistent) if id(r) in bad else r for r in series]


def kda(series: list[Reading]) -> list[Reading]:
    out = rising(series, lambda v: v[0])
    out = rising(out, lambda v: v[1])
    return rising(out, lambda v: v[2])


def clean(field: str, series: list[Reading]) -> list[Reading]:
    if field == "kda":
        return kda(series)
    if field in MONOTONE:
        out = rising(series, MONOTONE[field])
        return clock_rate(out) if field == "clock" else out
    if field in STEADY:
        return steady(series)
    return series


def split_games(series: list[Reading], field: str, need: int = 4) -> list[float]:
    """Moments at which another game begins in the same recording."""
    ok = good(series)
    key = MONOTONE[field]
    cuts: list[float] = []
    high = None
    i = 0
    while i < len(ok):
        v = key(ok[i].value)
        drop = high is not None and (v < high - 60 if field == "clock" else v < 20 <= high)
        if drop:
            nxt = [key(q.value) for q in ok[i:i + need]]
            if len(nxt) == need and all(n < high for n in nxt) and nxt == sorted(nxt):
                cuts.append(ok[i].t)
                high = v
        else:
            # one wrong high value must not hide the start of a new game
            later = [key(q.value) for q in ok[i:i + need]]
            if high is None or sum(n >= v for n in later) * 2 >= len(later):
                high = v if high is None else max(high, v)
        i += 1
    return cuts


def at(series: list[Reading], t: float, max_age: float = 10.0) -> Optional[Reading]:
    """Last accepted value before ``t``, if it is not too old."""
    ok = good(series)
    i = bisect_right([r.t for r in ok], t) - 1
    return ok[i] if i >= 0 and t - ok[i].t <= max_age else None


def runs(series: list[Reading], min_count: int = 1) -> list[tuple[Any, float, float, float, int]]:
    """(value, first time, last time, best confidence, readings) for every stretch of one value."""
    out: list[list[Any]] = []
    for r in good(series):
        if out and out[-1][0] == r.value:
            out[-1][2], out[-1][3], out[-1][4] = r.t, max(out[-1][3], r.confidence), out[-1][4] + 1
        else:
            out.append([r.value, r.t, r.t, r.confidence, 1])
    return [tuple(x) for x in out if x[4] >= min_count]


def compact(series: list[Reading]) -> list[Reading]:
    """Keeps the first and last reading of every stretch, so a report stays small."""
    out: list[Reading] = []
    for i, r in enumerate(series):
        same = lambda q: (q.value, q.status, q.raw if q.status != Status.ok else None) == (r.value, r.status, r.raw if r.status != Status.ok else None)
        if 0 < i < len(series) - 1 and same(series[i - 1]) and same(series[i + 1]):
            continue
        out.append(r)
    return out


def summary(series: list[Reading]) -> dict[str, Any]:
    n = len(series)
    ok = good(series)
    return {"frames": n, "read": len(ok), "share": round(len(ok) / n, 3) if n else 0.0,
            "rejected": sum(r.status == Status.rejected for r in series), "inconsistent": sum(r.status == Status.inconsistent for r in series),
            "confidence": round(sum(r.confidence for r in ok) / len(ok), 3) if ok else 0.0}


def _round_index(value: str) -> int:
    s, r = (int(x) for x in value.split("-"))
    return r if s == 1 else 4 + 7 * (s - 2) + r


def looks_edited(game: str, series: dict[str, list[Reading]]) -> bool:
    """True when the values move faster than a game can."""
    if game == "tft":
        rounds = runs(series.get("stage", []), 2)
        for a, b in zip(rounds, rounds[1:]):
            # a round takes about half a minute or more
            if _round_index(b[0]) - _round_index(a[0]) > 1 + (b[1] - a[1]) / 20:
                return True
        health = runs(series.get("health", []), 2)
        return any(b[0] - a[0] > 15 for a, b in zip(health, health[1:]))
    ok = good(series.get("clock", []))
    return any(abs((b.value - a.value) - (b.t - a.t)) > 20 for a, b in zip(ok, ok[1:]))
