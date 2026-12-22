"""Every value the module produces. Unknown is always ``None``, never a guess."""

from __future__ import annotations

from enum import Enum
from typing import Any, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field

from . import SCHEMA_VERSION

Game = Literal["lol", "tft"]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Region(Strict):
    """A rectangle as a share of the frame, so it does not depend on resolution."""

    x: float
    y: float
    w: float
    h: float


class Status(str, Enum):
    ok = "ok"
    empty = "empty"            # nothing readable there
    rejected = "rejected"      # impossible value, e.g. level 14 in TFT
    inconsistent = "inconsistent"  # possible, but contradicts the frames around it


class Reading(Strict):
    """One field, read once, with everything needed to check it by hand."""

    field: str
    raw: Optional[str] = None
    value: Any = None
    confidence: float = Field(0.0, ge=0.0, le=1.0)
    t: float = Field(ge=0)
    region: Optional[Region] = None
    method: str
    status: Status = Status.ok

    def reject(self, status: Status) -> "Reading":
        # the raw text stays, so a person can see what was refused
        return self.model_copy(update={"value": None, "confidence": 0.0, "status": status})


class Unit(Strict):
    """A unit on the board. ``row`` 1 is the front row, ``col`` 1 is on the left."""

    side: Literal["own", "opponent"]
    row: Optional[int] = None
    col: Optional[int] = None
    champion: Optional[str] = None
    champion_confidence: float = 0.0
    stars: Optional[int] = None
    items: list[Optional[str]] = []
    health_share: Optional[float] = None
    position_confidence: float = 0.0
    region: Region


class BoardState(Strict):
    game: Literal["tft"] = "tft"
    source: Literal["completed_recording"] = "completed_recording"
    timestamp_seconds: float
    phase: Literal["planning", "combat", "unknown"] = "unknown"
    stage: Optional[str] = None
    gold: Optional[int] = None
    health: Optional[int] = None
    level: Optional[int] = None
    xp: Optional[list[int]] = None
    units: list[Unit] = []
    bench: list[Unit] = []
    opponent_units: list[Unit] = []
    traits: list[dict[str, Any]] = []
    shop: list[Optional[dict[str, Any]]] = []
    components: list[Optional[str]] = []
    issues: list[str] = []
    confidence: float = 0.0


class Event(Strict):
    kind: str
    t: float
    t_end: Optional[float] = None
    game_clock: Optional[float] = None
    stage: Optional[str] = None
    before: Any = None
    after: Any = None
    confidence: float
    evidence: list[str] = []   # which fields it was derived from


class VideoInfo(Strict):
    path: str
    container: str
    codec: Optional[str] = None
    width: int
    height: int
    fps: Optional[float] = None
    duration: Optional[float] = None
    recorded_at: Optional[str] = None
    # only what the file itself says; a file date is not a recording date
    recorded_at_source: Optional[Literal["container"]] = None
    size_bytes: int
    probed_with: str


class Report(Strict):
    schema_version: int = SCHEMA_VERSION
    source: Literal["completed_recording"] = "completed_recording"
    game: Game
    module_version: str
    video: VideoInfo
    calibration: dict[str, Any]
    hardware: dict[str, Any]
    ocr: str
    game_index: int = 0
    games_found: int = 1
    range: tuple[float, float]
    samples: int
    series: dict[str, list[Reading]] = {}
    boards: list[BoardState] = []
    events: list[Event] = []
    fields: dict[str, dict[str, Any]] = {}
    warnings: list[str] = []
    cancelled: bool = False
