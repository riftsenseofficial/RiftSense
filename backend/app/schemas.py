import uuid
from datetime import UTC, datetime, timedelta

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models import SubscriptionTier


class UserRegister(BaseModel):
    riot_id: str = Field(min_length=3, max_length=64, pattern=r"^.+#.+$")
    platform: str | None = Field(default=None, max_length=8)  # euw1, eun1, na1, kr, ... (default: server setting)


class UserUpdate(BaseModel):
    riot_id: str | None = Field(default=None, min_length=3, max_length=64, pattern=r"^.+#.+$")
    platform: str | None = Field(default=None, max_length=8)


class SubscriptionUpdate(BaseModel):
    subscription_tier: SubscriptionTier
    subscription_expires_at: datetime | None = None


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    user_id: uuid.UUID
    riot_id: str | None
    riot_platform: str
    subscription_tier: SubscriptionTier
    subscription_expires_at: datetime | None
    has_active_subscription: bool = False
    # VIP / Tester flag from the website (Supabase user_flags): Premium unlocked.
    is_vip: bool = False


ROLES = ("TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY")


class MatchSummaryIn(BaseModel):
    """A finished game sent by the client. Nothing here is checked against Riot, so every field is
    bounded to what a real League game can hold; a request outside that is a 422, never stored."""

    match_id: str = Field(min_length=3, max_length=32, pattern=r"^[A-Z0-9]{2,5}_[0-9]{1,15}$")  # "EUW1_7123456789"
    patch: str = Field(min_length=1, max_length=16, pattern=r"^[0-9]{1,2}\.[0-9]{1,2}(\.[0-9]{1,4})?$")
    queue_id: int | None = Field(default=None, ge=0, le=9999)
    role: str | None = Field(default=None, max_length=16)
    champion: str = Field(min_length=1, max_length=32, pattern=r"^[A-Za-z][A-Za-z0-9]{0,31}$")  # Data Dragon id
    opponent_champion: str | None = Field(default=None, max_length=32, pattern=r"^[A-Za-z][A-Za-z0-9]{0,31}$")
    items: list[int] = Field(default_factory=list, max_length=7)
    win: bool
    duration_seconds: int = Field(ge=60, le=4 * 3600)
    played_at: datetime
    kills: int | None = Field(default=None, ge=0, le=100)
    deaths: int | None = Field(default=None, ge=0, le=100)
    assists: int | None = Field(default=None, ge=0, le=150)
    cs: int | None = Field(default=None, ge=0, le=3000)
    vision_score: int | None = Field(default=None, ge=0, le=600)
    gold_earned: int | None = Field(default=None, ge=0, le=200_000)

    @field_validator("items")
    @classmethod
    def _positive_items(cls, v: list[int]) -> list[int]:
        if any(i <= 0 or i > 999_999 for i in v):
            raise ValueError("item ids must be positive Riot item ids")
        return v

    @field_validator("role")
    @classmethod
    def _role(cls, v: str | None) -> str | None:
        if v is None:
            return None
        v = v.upper()
        if v not in ROLES:
            raise ValueError(f"role must be one of {', '.join(ROLES)}")
        return v

    @field_validator("played_at")
    @classmethod
    def _not_in_future(cls, v: datetime) -> datetime:
        if v.tzinfo is None:
            v = v.replace(tzinfo=UTC)
        if v > datetime.now(UTC) + timedelta(hours=1):
            raise ValueError("played_at is in the future")
        return v

    @model_validator(mode="after")
    def _plausible_for_length(self) -> "MatchSummaryIn":
        minutes = self.duration_seconds / 60
        if self.cs is not None and self.cs > 15 * minutes + 30:
            raise ValueError("cs is not possible for this game length")
        if self.gold_earned is not None and self.gold_earned > 1500 * minutes + 5000:
            raise ValueError("gold_earned is not possible for this game length")
        if self.kills is not None and self.kills > 2 * minutes + 10:
            raise ValueError("kills are not possible for this game length")
        return self


class IngestResult(BaseModel):
    stored: bool
    duplicate: bool


class ChampionStat(BaseModel):
    champion: str
    games: int
    wins: int
    winrate: float
    score: float  # Wilson lower bound, used for ranking
    avg_duration_seconds: float


class MatchupStat(BaseModel):
    opponent_champion: str
    games: int
    wins: int
    winrate: float
    score: float


class ItemStat(BaseModel):
    item_id: int
    games: int
    wins: int
    winrate: float
    score: float


class ChampionMeta(BaseModel):
    champion: str
    patch: str | None
    opponent_champion: str | None
    games: int
    winrate: float | None
    best_items: list[ItemStat]
    matchups: list[MatchupStat]


class MistakeIn(BaseModel):
    text: str = Field(min_length=3, max_length=2000)
    category: str = Field(default="general", max_length=32)  # e.g. "positioning", "wave", "vision"
    match_id: str | None = Field(default=None, max_length=32)
    champion: str | None = Field(default=None, max_length=32)
    game_time_seconds: int | None = Field(default=None, ge=0)
    mode: str | None = Field(default=None, max_length=32)  # services.game_modes id; None = saved before modes (Rift)


class MistakeOut(MistakeIn):
    id: str
    created_at: datetime
    score: float | None = None
