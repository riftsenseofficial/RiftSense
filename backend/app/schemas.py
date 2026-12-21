import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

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
    riot_id: str
    riot_platform: str
    subscription_tier: SubscriptionTier
    subscription_expires_at: datetime | None
    has_active_subscription: bool = False
    # VIP / Tester flag from the website (Supabase user_flags): Premium unlocked.
    is_vip: bool = False


class MatchSummaryIn(BaseModel):
    match_id: str = Field(min_length=3, max_length=32)
    patch: str = Field(min_length=1, max_length=16)
    queue_id: int | None = None
    role: str | None = Field(default=None, max_length=16)
    champion: str = Field(min_length=1, max_length=32)
    opponent_champion: str | None = Field(default=None, max_length=32)
    items: list[int] = Field(default_factory=list, max_length=7)
    win: bool
    duration_seconds: int = Field(ge=60, le=4 * 3600)
    played_at: datetime
    kills: int | None = Field(default=None, ge=0)
    deaths: int | None = Field(default=None, ge=0)
    assists: int | None = Field(default=None, ge=0)
    cs: int | None = Field(default=None, ge=0)
    vision_score: int | None = Field(default=None, ge=0)
    gold_earned: int | None = Field(default=None, ge=0)

    @field_validator("items")
    @classmethod
    def _positive_items(cls, v: list[int]) -> list[int]:
        if any(i <= 0 for i in v):
            raise ValueError("item ids must be positive")
        return v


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
