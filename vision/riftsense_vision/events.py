"""Moments worth looking at, derived from the checked values.

Each event names the fields it comes from. An event that is only likely says so
with a confidence of 0.6 or less, and coaching text must not state it as a fact.
"""

from __future__ import annotations

import difflib
from typing import Any, Optional

from .models import BoardState, Event, Reading, Unit
from .temporal import at, good, runs

LIKELY = 0.6


def _clock(series, t) -> Optional[float]:
    r = at(series.get("clock", []), t, 20)
    return round(r.value + (t - r.t), 1) if r else None


def _steps(series: list[Reading], min_count: int = 2):
    """Changes between two values that were both seen for more than one frame."""
    rs = runs(series, min_count)
    for a, b in zip(rs, rs[1:]):
        yield a, b


# ---------------------------------------------------------------------- LoL

def lol_events(series: dict[str, list[Reading]], details: list[tuple[float, dict[str, Any]]]) -> list[Event]:
    out: list[Event] = []

    def add(kind, t, conf, evidence, before=None, after=None, t_end=None):
        out.append(Event(kind=kind, t=round(t, 2), t_end=t_end, game_clock=_clock(series, t), before=before, after=after, confidence=round(conf, 3), evidence=evidence))

    for a, b in _steps(series.get("kda", [])):
        for i, kind in enumerate(("kill", "death", "assist")):
            if b[0][i] > a[0][i]:
                add(kind, b[1], min(a[3], b[3]), ["kda"], a[0], b[0])
    for a, b in _steps(series.get("level", [])):
        if b[0] > a[0]:
            add("level_up", b[1], min(a[3], b[3]), ["level"], a[0], b[0])

    hp = good(series.get("health", []))
    i = 0
    drops: list[Event] = []
    while i < len(hp):
        share = hp[i].value[0] / hp[i].value[1]
        low, j = share, i
        for k in range(i + 1, len(hp)):
            if hp[k].t - hp[i].t > 4:
                break
            s = hp[k].value[0] / hp[k].value[1]
            if s < low:
                low, j = s, k
        if share - low >= 0.35:
            drops.append(Event(kind="health_drop", t=hp[i].t, t_end=hp[j].t, game_clock=_clock(series, hp[i].t), before=round(share, 2), after=round(low, 2),
                               confidence=round(min(hp[i].confidence, hp[j].confidence), 3), evidence=["health"]))
            i = j
        i += 1
    out += drops

    buys = _purchases(series, details, add)
    deaths = [e.t for e in out if e.kind == "death"]
    # back at the fountain: full health again quickly and then something is bought
    for a, b in zip(hp, hp[1:]):
        if b.t - a.t <= 4 and a.value[0] / a.value[1] < 0.75 and b.value[0] / b.value[1] > 0.97:
            if any(0 <= x - b.t <= 45 for x in buys) and not any(0 <= b.t - d <= 70 for d in deaths):
                add("recall", b.t, LIKELY, ["health", "gold"])

    marks = sorted((e for e in out if e.kind in ("kill", "death", "assist", "health_drop")), key=lambda e: e.t)
    group: list[Event] = []
    for e in [*marks, None]:
        if e is not None and (not group or e.t - group[-1].t <= 12):
            group.append(e)
            continue
        if sum(x.kind != "health_drop" for x in group) >= 2 or (len(group) >= 2 and any(x.kind == "health_drop" for x in group) and any(x.kind != "health_drop" for x in group)):
            add("fight", group[0].t, min(LIKELY, min(x.confidence for x in group)), sorted({f for x in group for f in x.evidence}), t_end=group[-1].t_end or group[-1].t)
        group = [e] if e is not None else []
    return sorted(out, key=lambda e: e.t)


def _purchases(series, details, add) -> list[float]:
    found = []
    for (ta, a), (tb, b) in zip(details, details[1:]):
        have = [s["item"] for s in a["inventory"] if s["item"]]
        now = [s["item"] for s in b["inventory"] if s["item"]]
        # an icon that could not be recognised may be anything, so both looks must be complete
        if any(not s["empty"] and not s["item"] for s in a["inventory"] + b["inventory"]):
            continue
        new = list(now)
        for x in have:
            if x in new:
                new.remove(x)
        if not new:
            continue
        g1, g2 = at(series.get("gold", []), ta, 15), at(series.get("gold", []), tb, 15)
        spent = g1.value - g2.value if g1 and g2 else None
        if spent is None or spent < 20:
            continue
        add("purchase", tb, 0.8, ["inventory", "gold"], {"items": have, "gold": g1.value}, {"items": now, "gold": g2.value, "new": new})
        found.append(tb)
    return found


# ---------------------------------------------------------------------- TFT

def tft_events(series: dict[str, list[Reading]], boards: list[BoardState], phases: list[tuple[float, str]],
               augments: list[tuple[float, list[str]]], placement: Optional[tuple[float, int]] = None) -> list[Event]:
    out: list[Event] = []

    def add(kind, t, conf, evidence, before=None, after=None, t_end=None):
        st = at(series.get("stage", []), t, 30)
        out.append(Event(kind=kind, t=round(t, 2), t_end=t_end, stage=st.value if st else None, before=before, after=after, confidence=round(conf, 3), evidence=evidence))

    for a, b in _steps(series.get("stage", [])):
        add("round", b[1], min(a[3], b[3]), ["stage"], a[0], b[0])
    for a, b in _steps(series.get("level", [])):
        if b[0] > a[0]:
            add("level_up", b[1], min(a[3], b[3]), ["level"], a[0], b[0])
    for a, b in _steps(series.get("health", [])):
        add("health_loss" if b[0] < a[0] else "health_gain", b[1], min(a[3], b[3]), ["health"], a[0], b[0])
    for a, b in _steps(series.get("gold", [])):
        add("gold_change", b[1], min(a[3], b[3]), ["gold"], a[0], b[0])

    for t1, t2 in combats(phases):
        add("combat", t1, 0.9, ["opponent_units"], t_end=t2)

    last: Optional[list[str]] = None
    for t, names in augments:
        if last is None or any(difflib.SequenceMatcher(None, x, y).ratio() < 0.75 for x, y in zip(names, last)):
            # which one was taken is not visible, so it stays unknown
            add("augments_offered", t, 0.9, ["augments"], after={"offered": names, "chosen": None})
        last = names

    fights = combats(phases)
    _board_events([b for b in boards if b.phase == "planning" and not any(x - 1 <= b.timestamp_seconds <= y + 4 for x, y in fights)], add)
    if placement:
        add("elimination", placement[0], 0.9, ["end_screen"], after={"placement": placement[1]})
    else:
        hp = good(series.get("health", []))
        if len(hp) >= 2 and hp[-1].value == 0 == hp[-2].value:
            add("elimination", hp[-2].t, hp[-1].confidence, ["health"], after={"placement": None})
    return sorted(out, key=lambda e: e.t)


def combats(phases: list[tuple[float, str]], gap: float = 6.0, shortest: float = 4.0) -> list[tuple[float, float]]:
    """Stretches in which opposing units were on screen; short gaps are effects that hide them."""
    out: list[list[float]] = []
    for t, p in phases:
        if p != "combat":
            continue
        if out and t - out[-1][1] <= gap:
            out[-1][1] = t
        else:
            out.append([t, t])
    return [(a, b) for a, b in out if b - a >= shortest]


def _look(b: BoardState, hexagon: tuple[int, int]) -> Optional[tuple]:
    """What is on a hex: (stars, items, champion), ``()`` when empty, None when not sure."""
    here = [u for u in b.units if (u.row, u.col) == hexagon]
    if not here:
        return ()
    u = here[0]
    if len(here) > 1 or u.position_confidence < 0.6:
        return None
    return (u.stars, tuple(sorted(i or "?" for i in u.items)), u.champion)


def _board_events(planning: list[BoardState], add) -> None:
    """A hex has changed when two looks in a row agree on what is there now.

    One look is not enough: effects, the cursor and a unit being carried hide
    health bars for a moment.
    """
    sure: dict[tuple[int, int], tuple] = {}
    before: dict[tuple[int, int], Optional[tuple]] = {}
    for b in planning:
        came, left = [], []
        for hexagon in [(r, c) for r in range(1, 5) for c in range(1, 8)]:
            now = _look(b, hexagon)
            twice = now is not None and before.get(hexagon) == now
            before[hexagon] = now
            if not twice or sure.get(hexagon) == now:
                continue
            old, sure[hexagon] = sure.get(hexagon), now
            if old is None:
                continue
            if not old or not now:
                (came if now else left).append(hexagon)
                continue
            t, same = b.timestamp_seconds, old[2] == now[2]
            if same and old[0] and now[0] and now[0] > old[0]:
                add("unit_upgrade", t, 0.7, ["units"], {"hex": hexagon, "stars": old[0]}, {"hex": hexagon, "stars": now[0]})
            if same and len(now[1]) > len(old[1]) and "?" not in now[1]:
                add("item_placed", t, 0.7, ["units"], {"hex": hexagon, "items": list(old[1])}, {"hex": hexagon, "items": list(now[1])})
        if came or left:
            add("board_change", b.timestamp_seconds, 0.75, ["units"], {"left": left}, {"came": came})
