import enum
import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    ARRAY,
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Enum,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    Numeric,
    String,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class SubscriptionTier(str, enum.Enum):
    free = "free"
    basic = "basic"
    standard = "standard"
    premium = "premium"


PAID_TIERS = frozenset({SubscriptionTier.basic, SubscriptionTier.standard, SubscriptionTier.premium})
TIER_RANK = {SubscriptionTier.free: 0, SubscriptionTier.basic: 1, SubscriptionTier.standard: 2, SubscriptionTier.premium: 3}


class User(Base):
    """A RiftSense account and its subscription package.

    user_id is the Supabase auth user id (JWT `sub`), so the client never
    has to send it separately.
    """

    __tablename__ = "users"

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True)
    # "GameName#TAG". NULL until the player links a Riot ID (rows are made on the first valid login).
    riot_id: Mapped[str | None] = mapped_column(String(64), unique=True, index=True, nullable=True)
    subscription_tier: Mapped[SubscriptionTier] = mapped_column(
        Enum(SubscriptionTier, name="subscription_tier", values_callable=lambda e: [m.value for m in e]),
        default=SubscriptionTier.free,
        server_default=SubscriptionTier.free.value,
    )
    subscription_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Riot platform (server) of the account: euw1, eun1, na1, kr, ... See app.riot.REGIONAL.
    riot_platform: Mapped[str] = mapped_column(String(8), default="euw1", server_default="euw1")
    riot_puuid: Mapped[str | None] = mapped_column(String(78), index=True)
    # Paddle billing link; billing_updated_at guards against out-of-order webhooks.
    paddle_subscription_id: Mapped[str | None] = mapped_column(String(64), unique=True)
    paddle_customer_id: Mapped[str | None] = mapped_column(String(64))
    billing_updated_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class BillingSubscription(Base):
    """Every Paddle subscription seen for a player. `users` holds the one that gives the package now; this table
    is how a second running one is noticed and stopped (app/services/billing.py)."""

    __tablename__ = "billing_subscriptions"

    subscription_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="CASCADE"), index=True)
    status: Mapped[str] = mapped_column(String(16))  # Paddle's: active | trialing | past_due | paused | canceled
    tier: Mapped[SubscriptionTier] = mapped_column(
        Enum(SubscriptionTier, name="subscription_tier", values_callable=lambda e: [m.value for m in e]))
    access_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Money for the period up to here was given back, so the period gives no access.
    refunded_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    ends: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")  # a cancellation is scheduled
    # A second subscription next to the player's own: it still has to be cancelled in Paddle.
    surplus: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    event_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class MatchSummary(Base):
    """One finished game of one user. Feeds the collective meta database."""

    __tablename__ = "match_summaries"
    __table_args__ = (
        UniqueConstraint("match_id", "user_id", name="uq_match_user"),
        CheckConstraint("duration_seconds > 0", name="ck_duration_positive"),
        Index("ix_match_champion_patch", "champion", "patch"),
        Index("ix_match_champion_opponent", "champion", "opponent_champion"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    match_id: Mapped[str] = mapped_column(String(32))  # Riot match id, e.g. "EUW1_7123456789"
    # SET NULL keeps the anonymous stats if an account is deleted.
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="SET NULL"), index=True
    )
    patch: Mapped[str] = mapped_column(String(16), index=True)
    queue_id: Mapped[int | None] = mapped_column(Integer)
    role: Mapped[str | None] = mapped_column(String(16))
    champion: Mapped[str] = mapped_column(String(32))
    opponent_champion: Mapped[str | None] = mapped_column(String(32))
    items: Mapped[list[int]] = mapped_column(ARRAY(Integer), default=list)
    win: Mapped[bool] = mapped_column(Boolean)
    duration_seconds: Mapped[int] = mapped_column(Integer)
    # Optional performance stats (filled by post-game analysis), used as benchmarks.
    kills: Mapped[int | None] = mapped_column(Integer)
    deaths: Mapped[int | None] = mapped_column(Integer)
    assists: Mapped[int | None] = mapped_column(Integer)
    cs: Mapped[int | None] = mapped_column(Integer)
    vision_score: Mapped[int | None] = mapped_column(Integer)
    gold_earned: Mapped[int | None] = mapped_column(Integer)
    played_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class VoiceAllowance(Base):
    """What one player used of the voice coach in one UTC month. Only numbers: no audio, no text."""

    __tablename__ = "voice_allowance"

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="CASCADE"), primary_key=True)
    month: Mapped[str] = mapped_column(String(7), primary_key=True)  # "2026-12"
    input_ms: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0")
    output_ms: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0")
    answers: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0")


class VoiceModelUsage(Base):
    """The same month per provider and model, for the cost report. `cost_micro` is in millionths of a
    dollar and covers only calls with a known price; the others are counted in `unpriced`."""

    __tablename__ = "voice_model_usage"

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="CASCADE"), primary_key=True)
    month: Mapped[str] = mapped_column(String(7), primary_key=True)
    kind: Mapped[str] = mapped_column(String(8), primary_key=True)  # stt | tts | answer
    model: Mapped[str] = mapped_column(String(120), primary_key=True)  # "provider:model"
    calls: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0")
    audio_ms: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0")
    characters: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0")
    tokens_in: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0")
    tokens_out: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0")
    cost_micro: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0")
    unpriced: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0")


class FeatureUsage(Base):
    """What one player used of a feature with a monthly allowance (app/entitlements.py). Only a number."""

    __tablename__ = "feature_usage"

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="CASCADE"), primary_key=True)
    month: Mapped[str] = mapped_column(String(7), primary_key=True)
    feature: Mapped[str] = mapped_column(String(40), primary_key=True)
    used: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0")


class UsageDaily(Base):
    """What the whole service used per UTC day (app/services/ledger.py). No player in it."""

    __tablename__ = "usage_daily"

    day: Mapped[date] = mapped_column(Date, primary_key=True)
    meter: Mapped[str] = mapped_column(String(32), primary_key=True)
    item: Mapped[str] = mapped_column(String(120), primary_key=True)  # "provider:model", or what was measured
    purpose: Mapped[str] = mapped_column(String(32), primary_key=True)
    quantity: Mapped[int] = mapped_column(BigInteger, default=0, server_default="0")


class ProviderPrice(Base):
    """A price somebody read on a provider's page. Rows are only added, so an old month keeps its price."""

    __tablename__ = "provider_prices"
    __table_args__ = (Index("ix_provider_prices_lookup", "meter", "item", "effective_from"),
                      CheckConstraint("usd >= 0 AND per > 0", name="ck_provider_price"))

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    meter: Mapped[str] = mapped_column(String(32))
    item: Mapped[str] = mapped_column(String(120))  # "provider:model"; "*" = every item of this meter
    usd: Mapped[Decimal] = mapped_column(Numeric(18, 8))
    per: Mapped[int] = mapped_column(BigInteger)  # the price is for this many units of the meter
    source: Mapped[str] = mapped_column(String(300))  # the page, contract or invoice it was read from
    effective_from: Mapped[date] = mapped_column(Date)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class CoachProgress(Base):
    """LoL Coach v1 progress of one player on one skill (lesson) and one criterion.

    Kept apart from the shared lessons (app/data/lol_coach_v1). `source` keeps quiz answers apart from
    real games: quiz | self_report (what the player says) | review (checked on a replay / post-game).
    Successes and opportunities are summed only for the same skill, criterion and source;
    0 opportunities = "bez prilike", rate unknown, not a failure.
    """

    __tablename__ = "coach_progress"
    __table_args__ = (
        UniqueConstraint("user_id", "skill", "criterion", "source", name="uq_coach_progress"),
        CheckConstraint("successes >= 0 AND opportunities >= 0 AND successes <= opportunities",
                        name="ck_coach_progress_counts"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.user_id", ondelete="CASCADE"), index=True
    )
    skill: Mapped[str] = mapped_column(String(16))  # lesson id, e.g. "LAN-08"
    criterion: Mapped[str] = mapped_column(String(16))  # "mjera" (the lesson's measure) | "quiz"
    source: Mapped[str] = mapped_column(String(12))
    successes: Mapped[int] = mapped_column(Integer, default=0)
    opportunities: Mapped[int] = mapped_column(Integer, default=0)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )


class MetaGame(Base):
    """One high-elo ranked game sampled from the Riot API for the public tier list (not tied to a user)."""

    __tablename__ = "meta_games"
    __table_args__ = (Index("ix_meta_games_patch_played", "patch", "played_at"),)

    match_id: Mapped[str] = mapped_column(String(32), primary_key=True)  # "EUW1_7123456789"
    platform: Mapped[str] = mapped_column(String(8))
    patch: Mapped[str] = mapped_column(String(16))  # "16.23" (Riot gameVersion major.minor)
    queue_id: Mapped[int] = mapped_column(Integer)
    duration_seconds: Mapped[int] = mapped_column(Integer)
    # Champion keys banned in this game (both teams, -1 = no ban removed).
    bans: Mapped[list[int]] = mapped_column(ARRAY(Integer), default=list)
    played_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class MetaPick(Base):
    """One of the 10 players of a MetaGame: which champion, in which role, and whether it won."""

    __tablename__ = "meta_picks"
    __table_args__ = (Index("ix_meta_picks_role_champion", "role", "champion"),)

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    match_id: Mapped[str] = mapped_column(String(32), ForeignKey("meta_games.match_id", ondelete="CASCADE"), index=True)
    champion: Mapped[str] = mapped_column(String(32))  # Data Dragon id, e.g. "MissFortune"
    champion_key: Mapped[int] = mapped_column(Integer)  # numeric key, e.g. 21
    role: Mapped[str] = mapped_column(String(16))  # TOP | JUNGLE | MIDDLE | BOTTOM | UTILITY | ALL (other modes)
    win: Mapped[bool] = mapped_column(Boolean)
    # What the player ran (for the Highest Win Rate build): summoner spells, the 6 runes + 3 shards,
    # rune trees, and the final inventory (slots 0-5, no trinket). Empty for rows stored before v1.0.2.
    spells: Mapped[list[int]] = mapped_column(ARRAY(Integer), default=list)
    perks: Mapped[list[int]] = mapped_column(ARRAY(Integer), default=list)
    primary_style: Mapped[int] = mapped_column(Integer, default=0)
    sub_style: Mapped[int] = mapped_column(Integer, default=0)
    items: Mapped[list[int]] = mapped_column(ARRAY(Integer), default=list)


class DivisionPick(Base):
    """One player of a ranked solo game sampled per division (Iron ... Diamond, Master, Apex), for
    "compare me with my division". Separate from meta_games/meta_picks on purpose: those stay a
    pure Challenger/GM sample, so no tier list or brief changes because of these rows.

    `tier` is the tier of the ladder player the game was sampled from. Matchmaking puts players
    of similar rank together, so it stands for the whole game (an approximation, said in the API).
    Only per-player numbers that are already public in Match-V5 are kept, no names or ids.
    """

    __tablename__ = "division_picks"
    __table_args__ = (
        Index("ix_division_picks_tier_role", "tier", "role", "champion"),
        Index("ix_division_picks_played", "played_at"),
    )

    match_id: Mapped[str] = mapped_column(String(32), primary_key=True)
    slot: Mapped[int] = mapped_column(Integer, primary_key=True)  # participant 0-9
    platform: Mapped[str] = mapped_column(String(8))
    tier: Mapped[str] = mapped_column(String(12))  # IRON ... DIAMOND | MASTER | APEX (Grandmaster + Challenger)
    patch: Mapped[str] = mapped_column(String(16))
    queue_id: Mapped[int] = mapped_column(Integer)
    role: Mapped[str] = mapped_column(String(16))
    champion: Mapped[str] = mapped_column(String(32))
    win: Mapped[bool] = mapped_column(Boolean)
    duration_seconds: Mapped[int] = mapped_column(Integer)
    kills: Mapped[int] = mapped_column(Integer)
    deaths: Mapped[int] = mapped_column(Integer)
    assists: Mapped[int] = mapped_column(Integer)
    cs: Mapped[int] = mapped_column(Integer)
    vision_score: Mapped[int] = mapped_column(Integer)
    gold_earned: Mapped[int] = mapped_column(Integer)
    played_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class ValGame(Base):
    """One VALORANT competitive match sampled from val-match-v1 for the public agent statistics.

    Only the match facts are kept: no player names, PUUIDs or Riot IDs.
    """

    __tablename__ = "val_games"
    __table_args__ = (Index("ix_val_games_act_played", "act_id", "played_at"),)

    match_id: Mapped[str] = mapped_column(String(64), primary_key=True)
    region: Mapped[str] = mapped_column(String(8))  # eu | na | ap | kr | latam | br
    act_id: Mapped[str] = mapped_column(String(64))  # matchInfo.seasonId
    map_id: Mapped[str] = mapped_column(String(32))  # app map id, e.g. "ascent"
    rounds: Mapped[int] = mapped_column(Integer)
    played_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ValPick(Base):
    """One of the 10 players of a ValGame: agent, rank tier, result and totals for the match."""

    __tablename__ = "val_picks"
    __table_args__ = (Index("ix_val_picks_agent_tier", "agent", "tier"),)

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    match_id: Mapped[str] = mapped_column(String(64), ForeignKey("val_games.match_id", ondelete="CASCADE"), index=True)
    agent: Mapped[str] = mapped_column(String(32))  # app agent id, e.g. "kayo"
    tier: Mapped[int] = mapped_column(Integer)  # competitiveTier: 3-5 Iron ... 27 Radiant, 0-2 unranked
    won: Mapped[bool] = mapped_column(Boolean)
    rounds: Mapped[int] = mapped_column(Integer)
    score: Mapped[int] = mapped_column(Integer)
    kills: Mapped[int] = mapped_column(Integer)
    deaths: Mapped[int] = mapped_column(Integer)
    assists: Mapped[int] = mapped_column(Integer)
    damage: Mapped[int] = mapped_column(Integer)
    headshots: Mapped[int] = mapped_column(Integer)
    bodyshots: Mapped[int] = mapped_column(Integer)
    legshots: Mapped[int] = mapped_column(Integer)


class GameDataRelease(Base):
    """One checked data pack of the game (docs/PATCH_UPDATE_SYSTEM.md).

    `pack`, `sha256`, `version` and `revision` never change after the insert: corrected data is a new
    revision, so what a match was played with stays what it was. Only the status and what a person
    decided about single mechanics change.
    """

    __tablename__ = "gamedata_releases"
    __table_args__ = (
        UniqueConstraint("line", "version", "revision", name="uq_gamedata_revision"),
        Index("ix_gamedata_line_status", "line", "status"),
        # One release per version is out, whatever two requests do at the same time.
        Index("uq_gamedata_published", "line", "version", unique=True, postgresql_where=text("status = 'published'")),
        CheckConstraint("status IN ('ready','failed','rejected','replaced','published','superseded','withdrawn')", name="ck_gamedata_status"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    game: Mapped[str] = mapped_column(String(8))  # lol | tft
    line: Mapped[str] = mapped_column(String(16))  # lol | tft-19: each has a current release of its own
    version: Mapped[str] = mapped_column(String(24))  # 16.25 | 19-16.25
    patch: Mapped[str] = mapped_column(String(16))
    tft_set: Mapped[int | None] = mapped_column(Integer)
    revision: Mapped[int] = mapped_column(Integer)
    build: Mapped[str] = mapped_column(String(200))
    ddragon: Mapped[str] = mapped_column(String(32))
    format: Mapped[int] = mapped_column(Integer)
    live: Mapped[bool] = mapped_column(Boolean)  # False: an older TFT set kept for its fights
    sha256: Mapped[str] = mapped_column(String(64), index=True)  # of the unpacked text
    size: Mapped[int] = mapped_column(Integer)
    pack: Mapped[bytes | None] = mapped_column(LargeBinary, deferred=True)  # gzip; None after an unpublished one is cleaned up
    report: Mapped[dict] = mapped_column(JSONB, deferred=True)
    status: Mapped[str] = mapped_column(String(12))
    approved: Mapped[dict] = mapped_column(JSONB, default=dict)  # mechanic id -> fingerprint a person has read
    disabled: Mapped[list] = mapped_column(JSONB, default=list)  # mechanic ids switched off from here
    note: Mapped[str | None] = mapped_column(String(500))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class GameDataEvent(Base):
    """What happened to the releases, for the dashboard. Rows are only added."""

    __tablename__ = "gamedata_events"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    actor: Mapped[str] = mapped_column(String(8))  # worker | admin
    action: Mapped[str] = mapped_column(String(24))
    line: Mapped[str | None] = mapped_column(String(16))
    release_id: Mapped[int | None] = mapped_column(BigInteger)
    detail: Mapped[dict] = mapped_column(JSONB, default=dict)
