from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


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


@lru_cache
def get_settings() -> Settings:
    return Settings()
