"""Which League mode is being played, and what the Coach may talk about in it.

The Coach was written for Summoner's Rift. In ARAM there is no dragon, no Baron, no wards, no
recall to the shop and no laning phase; in Arena there are no towers or minions at all; TFT is
another game. Every part of the Coach (live cards, post-game mistakes, lessons, Gemini answers,
the player's memory) asks this module first:

  - `detect(queue_id=..., game_mode=..., map_id=...)` -> the mode (Match-V5 queueId, Live Client
    `gameData.gameMode`, map number; the first one that is known wins),
  - `Mode.has(feature)` -> may the Coach mention dragon / baron / wards / recall / farming ...,
  - `Mode.categories` -> which post-game mistake categories make sense,
  - `off_mode(text, mode)` -> the features a text mentions that don't exist in the mode
    (Serbian/Bosnian/Montenegrin and English words), so a line that slipped through is dropped.

Queue ids: Riot's queues.json (riven consts mirror it). Unknown values give `None`, and the
caller picks its default: the live coach and the brief keep Summoner's Rift, as before, because
older app versions don't send the mode.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

# Features the Coach can mention. A mode lists the ones that exist in it.
DRAGON, BARON, HERALD, GRUBS, ATAKHAN = "dragon", "baron", "herald", "grubs", "atakhan"
WARDS, RECALL, LANING, JUNGLE, FARMING = "wards", "recall", "laning", "jungle", "farming"
TOWERS, MINIONS, TELEPORT = "towers", "minions", "teleport"
OBJECTIVES = (DRAGON, BARON, HERALD, GRUBS, ATAKHAN)
RIFT = frozenset(OBJECTIVES + (WARDS, RECALL, LANING, JUNGLE, FARMING, TOWERS, MINIONS, TELEPORT))

# Post-game mistake / lesson categories (services.postgame, services.lessons).
ALL_CATEGORIES = ("deaths", "objective", "farming", "vision", "build")


@dataclass(frozen=True)
class Mode:
    id: str
    name: str  # shown to the player
    features: frozenset[str]
    categories: tuple[str, ...]  # post-game mistake categories that make sense here
    stats_queues: tuple[int, ...] = ()  # meta_games queues the statistics come from (empty = no stats)
    roles: bool = False  # 5 fixed roles and a lane opponent (matchups, counters)
    live: bool = True  # the in-game coach sends cards at all
    queues: tuple[int, ...] = field(default=())  # every queue id of the mode

    def has(self, feature: str) -> bool:
        return feature in self.features

    @property
    def is_rift(self) -> bool:
        return self.id == "summoners_rift"


SR_QUEUES = (400, 410, 420, 430, 440, 480, 490, 700, 720, 830, 840, 850, 870, 880, 890)
MODES: dict[str, Mode] = {m.id: m for m in (
    Mode("summoners_rift", "Summoner's Rift", RIFT, ALL_CATEGORIES, stats_queues=(420,), roles=True, queues=SR_QUEUES),
    # Event modes on the Rift: same map and objectives, but builds and tempo are their own.
    Mode("urf", "URF", RIFT - {WARDS, LANING, FARMING}, ("deaths", "objective", "build"), stats_queues=(900, 1900),
         queues=(900, 1010, 1900)),
    Mode("sr_event", "Summoner's Rift (event)", RIFT - {LANING}, ("deaths", "objective", "build"),
         queues=(1020, 1300, 1400)),
    Mode("aram", "ARAM", frozenset({TOWERS, MINIONS}), ("deaths", "build"), stats_queues=(450,),
         queues=(100, 450, 920)),
    Mode("aram_mayhem", "ARAM Mayhem", frozenset({TOWERS, MINIONS}), ("deaths", "build"), stats_queues=(2400,),
         queues=(2400,)),
    Mode("arena", "Arena", frozenset(), ("build",), stats_queues=(1700, 1710), queues=(1700, 1710)),
    Mode("tft", "Teamfight Tactics", frozenset(), (), live=False,
         queues=(1090, 1091, 1092, 1100, 1110, 1111, 1130, 1150, 1160, 1210, 1220)),
    Mode("other", "Event", frozenset(), (), live=False, queues=(1810, 1820, 1830, 1840, 2300)),
)}
SUMMONERS_RIFT = MODES["summoners_rift"]

BY_QUEUE = {q: m for m in MODES.values() for q in m.queues}
# Live Client gameData.gameMode
BY_GAME_MODE = {
    "CLASSIC": "summoners_rift", "PRACTICETOOL": "summoners_rift", "TUTORIAL": "summoners_rift",
    "TUTORIAL_MODULE_1": "summoners_rift", "TUTORIAL_MODULE_2": "summoners_rift", "TUTORIAL_MODULE_3": "summoners_rift",
    "ARAM": "aram", "KIWI": "aram_mayhem", "URF": "urf", "ARURF": "urf",
    "ONEFORALL": "sr_event", "ULTBOOK": "sr_event", "NEXUSBLITZ": "sr_event",
    "CHERRY": "arena", "TFT": "tft", "STRAWBERRY": "other",
}
# Live Client gameData.mapNumber / Match-V5 mapId
BY_MAP = {11: "summoners_rift", 12: "aram", 14: "aram", 30: "arena", 22: "tft", 33: "other"}


def get(mode_id: str | None) -> Mode | None:
    return MODES.get(str(mode_id or "").strip().lower())


def detect(*, queue_id: int | None = None, game_mode: str | None = None, map_id: int | None = None) -> Mode | None:
    """The mode from whatever the caller knows. Queue id first (it tells ARAM from ARAM Mayhem),
    then the Live Client game mode, then the map. None when nothing is recognised."""
    if queue_id and int(queue_id) in BY_QUEUE:
        return BY_QUEUE[int(queue_id)]
    if game_mode:
        gm = str(game_mode).strip().upper()
        if gm in BY_GAME_MODE:
            return MODES[BY_GAME_MODE[gm]]
        if gm.startswith("TUTORIAL"):
            return SUMMONERS_RIFT
    if map_id and int(map_id) in BY_MAP:
        return MODES[BY_MAP[int(map_id)]]
    return None


def detect_or(default: Mode = SUMMONERS_RIFT, **kw) -> Mode:
    return detect(**kw) or default


# ---- words that belong to a feature (BCS + English) -------------------------------------------

_TERMS = {
    DRAGON: r"zmaj\w*|drak\w*|dragon\w*|drake\w*|dragon soul|duš\w* zmaj\w*",
    BARON: r"baron\w*|nashor\w*",
    HERALD: r"herald\w*",
    GRUBS: r"voidgrub\w*|grub\w*|crv\w* praznine",
    ATAKHAN: r"atakhan\w*",
    WARDS: r"ward\w*|vizij\w*|vision\w*|trinket\w*|sweeper\w*|oracle\w*|vidljivost\w*",
    RECALL: r"recall\w*|(?:u|do) baz[eu]\b|to (?:the )?base|go back|vrati se\b|back u baz\w*",
    LANING: r"gank\w*|roam\w*|freeze\w*|slow ?push\w*|lane swap\w*|top ?lane\w*|mid ?lane\w*|bot ?lane\w*|laning\w*",
    JUNGLE: r"jungl\w*|džungl\w*|smite\w*|scuttl\w*|red buff\w*|blue buff\w*|kamp\w* u džungli",
    FARMING: r"cs\b|cs/min|farm\w*|last[- ]?hit\w*",
    TOWERS: r"torn\w*|toranj\w*|tower\w*|turret\w*|inhib\w*|kul[aeiou]\b",
    MINIONS: r"minion\w*|talas\w*|wave\w*",
    TELEPORT: r"teleport\w*|\btp\b",
}
_RX = {k: re.compile(rf"(?<!\w)(?:{v})", re.IGNORECASE) for k, v in _TERMS.items()}


FEATURE_NAMES = {
    DRAGON: "zmaj", BARON: "Baron", HERALD: "Rift Herald", GRUBS: "Voidgrubs", ATAKHAN: "Atakhan",
    WARDS: "wardovi i vision", RECALL: "povratak u bazu (recall)", LANING: "laning, gank i roam",
    JUNGLE: "jungle i Smite", FARMING: "farma (CS)", TOWERS: "tornjevi", MINIONS: "minioni", TELEPORT: "Teleport",
}


def missing(mode: Mode) -> list[str]:
    """Readable names of what does NOT exist in the mode (for the LLM prompt)."""
    return [FEATURE_NAMES[f] for f in FEATURE_NAMES if not mode.has(f)]


def mentions(text: str | None) -> set[str]:
    """Every feature the text talks about."""
    t = str(text or "")
    return {k for k, rx in _RX.items() if rx.search(t)}


def off_mode(text: str | None, mode: Mode) -> set[str]:
    """Features the text mentions that don't exist in this mode (empty = the text fits)."""
    return {f for f in mentions(text) if not mode.has(f)}


def fits(text: str | None, mode: Mode) -> bool:
    return not off_mode(text, mode)


def same_mode(stored: str | None, mode: Mode) -> bool:
    """Does something saved for `stored` mode (None = saved before modes existed, i.e. the Rift)
    belong to `mode`?"""
    return (stored or SUMMONERS_RIFT.id) == mode.id
