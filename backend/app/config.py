from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict

from app.models import SubscriptionTier


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "postgresql+asyncpg://riftsense:riftsense@localhost:5432/riftsense"
    redis_url: str = "redis://localhost:6379/0"
    qdrant_url: str = "http://localhost:6333"
    qdrant_api_key: str | None = None

    # Supabase access tokens (HS256, signed with the project's JWT secret).
    jwt_secret: str = "change-me"
    jwt_algorithm: str = "HS256"
    jwt_audience: str | None = "authenticated"

    admin_api_key: str = "change-me-admin"
    riot_api_key: str | None = None  # server-side only, never shipped in the client

    # Path prefixes that require an active paid subscription.
    paywalled_prefixes: tuple[str, ...] = ("/api/v1/coach",)

    subscription_cache_ttl: int = 60
    meta_cache_ttl: int = 300
    meta_min_games: int = 20

    memory_collection: str = "player_memory"
    embedding_dim: int = 256

    auto_create_tables: bool = True

    # Riot API (server-side only)
    riot_platform: str = "euw1"
    riot_timeout: float = 8.0
    ddragon_base: str = "https://ddragon.leagueoflegends.com"

    # LemonSqueezy billing
    lemonsqueezy_signing_secret: str = ""
    # JSON map variant_id -> tier, e.g. {"123":"basic","124":"standard","125":"premium"}
    lemonsqueezy_variant_tiers: dict[str, SubscriptionTier] = {}
    past_due_grace_days: int = 3

    # Text to speech (ElevenLabs). Without a key, voice messages carry text only.
    elevenlabs_api_key: str | None = None
    elevenlabs_voice_id: str = "21m00Tcm4TlvDzkqPrjk"
    elevenlabs_model: str = "eleven_flash_v2_5"

    # In-game coach pacing
    live_card_cooldown: int = 120  # same card kind again after N seconds of game time
    live_min_gap: int = 15  # minimum game seconds between non-critical cards
    live_voice_cooldown: int = 45
    live_back_gold: int = 1300

    # Google Gemini (AI tekst za scouting, in-game i post-game). Bez ključa koriste se pravila.
    gemini_api_key: str | None = None
    gemini_model: str = "gemini-2.5-flash"
    gemini_timeout: float = 8.0
    gemini_live_timeout: float = 2.5  # in-game: ako Gemini kasni, ide tekst iz pravila

    # Post-game benchmarks need at least this many winning games of the champion
    postgame_min_games: int = 20


@lru_cache
def get_settings() -> Settings:
    return Settings()
