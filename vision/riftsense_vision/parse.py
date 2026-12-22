"""Text to values. A value that the game cannot show is refused, not repaired."""

from __future__ import annotations

import re
from typing import Any, Optional

# letters that digit readers often return for digits; using them costs confidence
_FIX = str.maketrans({"O": "0", "o": "0", "D": "0", "Q": "0", "l": "1", "I": "1", "|": "1", "i": "1", "!": "1",
                      "Z": "2", "z": "2", "S": "5", "s": "5", "B": "8", "：": ":", "／": "/", "．": ".", "，": ",", "－": "-", "–": "-", "—": "-"})
_PUNCT = str.maketrans({"：": ":", "／": "/", "．": ".", "，": ",", "－": "-", "–": "-", "—": "-"})
LOOKALIKE_PENALTY = 0.75


def _digits(raw: str, pattern: str) -> tuple[Optional[re.Match], float]:
    plain = raw.translate(_PUNCT).strip()
    m = re.fullmatch(pattern, plain)
    if m:
        return m, 1.0
    m = re.fullmatch(pattern, plain.translate(_FIX))
    return m, LOOKALIKE_PENALTY


def integer(raw: str, lo: int, hi: int) -> tuple[Optional[int], float]:
    # coins, arrows and "Lvl." in front of the number are not part of it
    m, k = _digits(re.sub(r"^[^\dOoIlSB|]+|[^\dOoIlSB|]+$", "", raw), r"(\d{1,3}(?:[, ]?\d{3})+|\d+)")
    if not m:
        return None, 0.0
    v = int(re.sub(r"[, ]", "", m[1]))
    return (v, k) if lo <= v <= hi else (None, 0.0)


def leading_integer(raw: str, lo: int, hi: int) -> tuple[Optional[int], float]:
    """'6级', 'Lvl 6', 'Nivo 6'."""
    m = re.findall(r"\d+", raw)
    if len(m) != 1 or not lo <= int(m[0]) <= hi:
        return None, 0.0
    return int(m[0]), 1.0


def clock(raw: str) -> tuple[Optional[int], float]:
    """Game timer in seconds."""
    m, k = _digits(raw.replace(" ", "").replace(".", ":").replace(";", ":"), r"(\d{1,3}):(\d{2})")
    if not m or int(m[2]) > 59 or int(m[1]) > 119:
        return None, 0.0
    return int(m[1]) * 60 + int(m[2]), k


def pair(raw: str, top: int, allow_over: bool = False) -> tuple[Optional[list[int]], float]:
    """'1530 / 1530', '18/36'. Current above maximum is impossible unless said otherwise."""
    m, k = _digits(raw.replace(" ", "").replace(",", "").replace(".", ""), r"\D?(\d+)/(\d+)")
    if not m:
        return None, 0.0
    a, b = int(m[1]), int(m[2])
    if b > top or b == 0 or (a > b and not allow_over):
        return None, 0.0
    return [a, b], k


def kda(raw: str) -> tuple[Optional[list[int]], float]:
    m, k = _digits(raw.replace(" ", ""), r"(\d{1,2})/(\d{1,2})/(\d{1,2})")
    return ([int(m[1]), int(m[2]), int(m[3])], k) if m else (None, 0.0)


def stage(raw: str) -> tuple[Optional[str], float]:
    """TFT stage-round. Stages have 7 rounds, the first one 4."""
    m = re.search(r"(?<!\d)(\d)-(\d)(?!\d)", raw.translate(_PUNCT).replace(" ", ""))
    if not m:
        return None, 0.0
    s, r = int(m[1]), int(m[2])
    if not (1 <= s <= 9 and 1 <= r <= (4 if s == 1 else 7)):
        return None, 0.0
    return f"{s}-{r}", 1.0


def stage_number(value: str) -> int:
    s, r = value.split("-")
    return int(s) * 10 + int(r)


_CN = dict(zip("一二三四五六七八", range(1, 9)))
# Only places where the text itself is a placement: "4th Place", "4. mjesto", "第四名"
_PLACE = (re.compile(r"\b([1-8])(?:st|nd|rd|th)\b", re.I), re.compile(r"\b([1-8])\.? ?(?:mjesto|mesto|místo|miejsce|platz)\b", re.I),
          re.compile(r"第([1-8一二三四五六七八])名"), re.compile(r"\b([1-8])(?:e|er|ère|º|°)(?: place| puesto| lugar| posto)?\b", re.I))


def placement(raw: str) -> Optional[int]:
    for p in _PLACE:
        m = p.search(raw)
        if m:
            return _CN.get(m[1]) or int(m[1])
    return None


def name(raw: str) -> tuple[Optional[str], float]:
    text = raw.strip(" .·•●-|_")
    return (text, 1.0) if any(c.isalpha() for c in text) else (None, 0.0)


KINDS: dict[str, Any] = {
    "clock": clock, "stage": stage, "kda": kda, "name": name,
    "level_lol": lambda r: integer(r, 1, 20), "level_tft": lambda r: leading_integer(r, 1, 11),
    "gold": lambda r: integer(r, 0, 60000), "gold_tft": lambda r: integer(r, 0, 999),
    "health_tft": lambda r: integer(r, 0, 150), "cs": lambda r: integer(r, 0, 1500),
    "pool": lambda r: pair(r, 40000), "xp": lambda r: pair(r, 200), "small": lambda r: integer(r, 0, 99),
    "cost": lambda r: integer(r, 1, 12), "seconds": lambda r: integer(r, 0, 300),
}
