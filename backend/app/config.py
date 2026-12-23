from functools import lru_cache
from typing import Literal

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from app.models import SubscriptionTier


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # Cloud hosts (Render, Railway, Heroku) hand out postgres:// or postgresql:// URLs;
    # the async engine needs the asyncpg driver, so the scheme is rewritten below.
    database_url: str = "postgresql+asyncpg://riftsense:riftsense@localhost:5432/riftsense"

    @field_validator("database_url")
    @classmethod
    def _asyncpg_driver(cls, v: str) -> str:
        for prefix in ("postgres://", "postgresql://"):
            if v.startswith(prefix):
                return "postgresql+asyncpg://" + v[len(prefix):]
        return v

    redis_url: str = "redis://localhost:6379/0"
    # Empty = player memory off (the server still starts). Qdrant Cloud in production.
    qdrant_url: str | None = "http://localhost:6333"
    qdrant_api_key: str | None = None

    # Legacy Supabase access tokens (HS256, signed with the project's JWT secret). Optional: the
    # RiftSense project signs with ES256 (JWKS below). Empty = HS256 tokens are refused; a
    # placeholder or a short value stops the server at startup (see check_secrets).
    jwt_secret: str | None = None
    jwt_algorithm: str = "HS256"
    jwt_audience: str | None = "authenticated"
    # New Supabase projects (JWT signing keys): tokens are verified with the project's JWKS.
    # RiftSense's own project is the default, so a missing SUPABASE_URL on the host can't reject every login.
    supabase_url: str | None = "https://jczkzdbyaryhtjenmnji.supabase.co"
    supabase_jwks_url: str | None = None  # override, normally derived from supabase_url
    # Optional public (anon / publishable) key, sent as `apikey` when fetching the JWKS.
    supabase_anon_key: str | None = None
    # Allowed clock difference between Supabase and this server when checking exp / iat.
    jwt_leeway_seconds: int = 30

    # Required: the server refuses to start without a real value (see check_secrets).
    admin_api_key: str | None = None
    # Lets the update job hand in game data for review (docs/PATCH_UPDATE_SYSTEM.md). It cannot publish.
    # Empty, short or a placeholder = nothing can be handed in.
    gamedata_worker_key: str | None = None
    # Statistics on a new patch count as outdated until this many sampled matches of it exist.
    gamedata_min_patch_games: int = 500
    riot_api_key: str | None = None  # server-side only, never shipped in the client
    # v2.8.0 VALORANT production API key (server-side only). Without it /api/v1/valorant serves preview data.
    valorant_api_key: str | None = None
    # v2.9.0 real agent statistics: a background sampler stores the competitive matches that just
    # ended (val-match-v1 recent-matches) for these regions. Agent stats switch from preview to
    # these matches once the current act has `valorant_min_matches` of them.
    valorant_collector_enabled: bool = True
    valorant_regions: list[str] = ["eu"]
    valorant_request_interval: float = 1.0
    valorant_matches_per_cycle: int = 60
    valorant_cycle_pause: float = 120.0
    valorant_retention_days: int = 90
    valorant_min_matches: int = 200
    valorant_stats_cache_ttl: int = 600

    # Origins of the RiftSense desktop app webview (Tauri dev server and production) and the website.
    cors_origins: list[str] = [
        "http://localhost:1420", "tauri://localhost", "http://tauri.localhost",
        "https://riftsense.live", "https://www.riftsense.live",
    ]

    # Path prefixes that require an active paid subscription.
    paywalled_prefixes: tuple[str, ...] = ("/api/v1/coach",)

    # What every package includes: changes to the defaults in app/entitlements.py, for example
    # {"training_plans":{"standard":true},"ai_text_analysis":{"basic":500}} (docs/SUBSCRIPTION_ENTITLEMENTS.md).
    entitlements: dict[str, dict[str, bool | int]] = {}
    # One player on everything under /api/v1/coach; 0 = no limit.
    coach_requests_per_minute: int = 120

    subscription_cache_ttl: int = 60

    # Proxies in front of the app that append to X-Forwarded-For (Render: 1). Per-IP rate limits
    # use the entry that many places from the right; 0 = ignore the header (direct exposure).
    trusted_proxy_hops: int = 1
    # Header with the real client address when the host's edge sets it. Empty = CF-Connecting-IP on
    # Render, X-Forwarded-For elsewhere (app/net.py).
    client_ip_header: str | None = None
    # POST /api/v1/matches: games one account may send per hour.
    match_ingest_per_hour: int = 30

    # VIP / Tester flags (table public.user_flags, set by the site admin) unlock every Premium
    # feature. Read server-side with the Supabase service role key (secret, never in the client).
    # Without the key the flags are simply not checked.
    supabase_service_role_key: str | None = None
    user_flags_cache_ttl: int = 60
    user_flags_timeout: float = 4.0
    # v2.8.1 FOUNDER 100 guard (app/founder.py): a spot needs a real League account (this level or
    # higher) proven by setting a given profile icon, a confirmed e-mail, and the service role key.
    founder_min_level: int = 30
    founder_attempts_per_hour: int = 20
    founder_challenge_ttl: int = 900
    # v2.5.0 welcome e-mail after the first sign-up (POST /api/v1/welcome-email), sent through Resend
    # (https://resend.com). Without RESEND_API_KEY the endpoint answers {"sent": false} and nothing is sent.
    resend_api_key: str | None = None
    welcome_email_from: str = "RiftSense <welcome@riftsense.live>"
    welcome_email_timeout: float = 8.0

    meta_cache_ttl: int = 300
    meta_min_games: int = 20
    # Coach brief / knowledge facts: a champion, matchup or game-length bucket needs this many
    # sampled Challenger/GM games before the Coach states a number about it.
    knowledge_min_games: int = 20
    # LoL Coach v1 knowledge base (questions, drills, progress: /api/v1/coach/ask|knowledge|drills|training).
    # LOL_COACH_KB_ENABLED=false switches all of it off (routes answer 404); nothing else depends on it.
    lol_coach_kb_enabled: bool = True

    memory_collection: str = "player_memory"
    embedding_dim: int = 256

    auto_create_tables: bool = True

    # Riot API (server-side only)
    riot_platform: str = "euw1"
    riot_timeout: float = 8.0
    ddragon_base: str = "https://ddragon.leagueoflegends.com"

    # v2.7.1 outside sponsors for GET /api/v1/ads: JSON list of {id,title,text,cta,url,image_url,sponsor}.
    ads_sponsors: list[dict] = []

    # Paddle Billing (radi i za Crnu Goru). Notifications -> destination secret key.
    paddle_webhook_secret: str = ""
    paddle_api_key: str | None = None  # server-side API key, for creating checkouts
    paddle_environment: str = "sandbox"  # "sandbox" | "production"
    # JSON map price_id -> tier, e.g. {"pri_01..":"basic","pri_02..":"standard","pri_03..":"premium"}
    paddle_price_tiers: dict[str, SubscriptionTier] = {}
    # Shown on the paywall, e.g. {"basic":"4,99 € / mjesec"}
    paddle_price_labels: dict[str, str] = {}
    # Optional approved page with Paddle.js that opens the checkout; empty = Paddle's default payment link
    paddle_checkout_url: str | None = None
    past_due_grace_days: int = 3

    # Text to speech (ElevenLabs). Without a key, voice messages carry text only.
    elevenlabs_api_key: str | None = None
    elevenlabs_voice_id: str = "21m00Tcm4TlvDzkqPrjk"
    elevenlabs_model: str = "eleven_flash_v2_5"

    # Free Voice Alerts speech (POST /api/v1/tts, Microsoft Edge voices via edge-tts).
    # Only clean plain text is sent (Microsoft's free endpoint refuses any SSML); see edge_voice.py.
    tts_cache_size: int = 300

    # In-game coach pacing
    live_card_cooldown: int = 120  # same card kind again after N seconds of game time
    live_min_gap: int = 15  # minimum game seconds between non-critical cards
    live_voice_cooldown: int = 45
    live_back_gold: int = 1300
    live_question_cooldown: float = 3.0  # Premium voice coach: seconds between questions
    live_max_questions: int = 60  # per game

    # Google Gemini (AI tekst za scouting, in-game i post-game). Bez ključa koriste se pravila.
    gemini_api_key: str | None = None
    gemini_model: str = "gemini-3.6-flash"  # Google already sends 3.5-flash calls here
    gemini_timeout: float = 25.0
    gemini_live_timeout: float = 2.5  # in-game: ako Gemini kasni, ide tekst iz pravila
    gemini_question_timeout: float = 8.0  # odgovor na pitanje igrača (glas/tekst)

    # Language models (app/services/llm_gateway.py). Providers are asked in this order; one without
    # its settings is skipped. "openai" is any server with the OpenAI chat-completions format.
    llm_providers: list[str] = ["gemini", "openai"]
    openai_api_key: str | None = None
    openai_base_url: str = "https://api.openai.com/v1"
    openai_model: str | None = None  # empty = this provider is off
    # USD per 1M tokens, {"model": [input, output]}. A model that is not here has no known cost.
    llm_prices: dict[str, tuple[float, float]] = {}
    # Which models to ask, by how hard the task is: {"simple": ["gemini:<model>"], "complex": [...]}. A level that
    # is not here uses the providers above. simple = one short line, normal = most answers, complex = long analyses.
    llm_routes: dict[Literal["simple", "normal", "complex"], list[str]] = {}
    llm_daily_token_limit: int = 0  # all features together, per UTC day; 0 = no limit
    llm_player_daily_limit: int = 100  # written coach answers per player and day
    llm_max_input_chars: int = 60_000
    llm_cache_ttl: int = 6 * 3600
    personal_coach_timeout: float = 20.0

    # Voice coach (app/services/voice.py, docs/VOICE_COST_CONTROLS.md). Per package and UTC month:
    # speech in and out in seconds, and answers worded by a language model. A package that is not
    # listed has no voice coach.
    voice_enabled: bool = True
    voice_limits: dict[SubscriptionTier, dict[str, int]] = {
        SubscriptionTier.premium: {"input_seconds": 3600, "output_seconds": 7200, "answers": 1000},
    }
    # Everybody together per UTC day; 0 = no limit.
    voice_daily_input_seconds: int = 0
    voice_requests_per_minute: int = 40  # one player, new recordings and spoken sentences together
    voice_max_clip_seconds: int = 30
    # Asked in this order; one without its settings is skipped.
    voice_stt_providers: list[str] = ["gemini", "openai"]
    voice_tts_providers: list[str] = ["edge", "openai", "elevenlabs"]
    # "openai" here is any server with the OpenAI /audio/transcriptions and /audio/speech formats.
    # An empty model = that part is off.
    voice_openai_base_url: str = "https://api.openai.com/v1"
    voice_openai_api_key: str | None = None
    voice_openai_stt_model: str | None = None
    voice_openai_tts_model: str | None = None
    voice_openai_tts_voice: str = "alloy"
    # {"provider:model": USD}. Speech recognition: per minute of audio. Speech: per 1M characters.
    # What is not here has no known cost; it is counted as unpriced, never guessed.
    voice_stt_prices: dict[str, float] = {}
    voice_tts_prices: dict[str, float] = {"edge:edge-tts": 0.0}
    voice_stt_timeout: float = 12.0
    voice_tts_timeout: float = 10.0
    voice_answer_timeout: float = 15.0

    # Pre-game scouting (all 10 players): ranked games read per player, enemy jungler timelines,
    # parallel Riot requests. A dev key (100 req / 2 min) runs out fast: lower scout_recent_matches.
    scout_recent_matches: int = 10
    scout_jungle_timelines: int = 4
    scout_concurrency: int = 10

    # Post-game benchmarks need at least this many winning games of the champion
    postgame_min_games: int = 20

    # Public tier list (Live Meta & Patch Highlights): ranked solo games of Challenger / Grandmaster
    # players, sampled in the background with the server's Riot key. The development key allows
    # 100 requests / 2 min for everything, so the collector stays well under that (one request
    # every `meta_request_interval` seconds) and leaves room for scouting and the live coach.
    meta_collector_enabled: bool = True
    meta_platforms: list[str] = ["euw1", "eun1"]
    meta_apex_tiers: list[str] = ["challenger", "grandmaster"]
    meta_request_interval: float = 3.0
    meta_players_per_cycle: int = 8
    meta_matches_per_player: int = 10
    meta_lookback_days: int = 4
    meta_retention_days: int = 30
    meta_cycle_pause: float = 20.0
    # A champion needs this many games in a role to get a tier; below `meta_sample_ok` games in the
    # patch the response says the sample is still small.
    meta_tier_min_games: int = 20
    meta_role_share: float = 0.15
    meta_sample_ok: int = 1500
    meta_tierlist_cache_ttl: int = 600
    # Tier list per game mode: mode id -> Match-V5 queue ids. Ranked keeps the 5 roles; the other
    # modes are one list for all champions. A mode with no queue ids is reported as unavailable.
    # (Arena 3v3 has no public queue id yet: set META_MODES to add it when Riot publishes one.)
    meta_modes: dict[str, list[int]] = {
        "ranked": [420],
        "aram": [450],
        "aram_mayhem": [2400],
        "urf": [900, 1900],
        "arena": [1700],
        "arena_3v3": [],
    }
    # Division sample (Coach "compare me with my division"): every cycle also takes a few players of
    # one division of every tier below (League-V4 entries, one page cached 6 h, a cursor walks through
    # tiers and divisions) and stores their ranked solo games in division_picks. Same pacer as the
    # apex sample: the request rate does not change, cycles only get longer. 0 players = off.
    meta_division_tiers: list[str] = ["IRON", "BRONZE", "SILVER", "GOLD", "PLATINUM", "EMERALD", "DIAMOND", "MASTER"]
    meta_division_players_per_cycle: int = 2
    meta_division_matches_per_player: int = 5
    # Fewer games per player for the side modes (apex players mostly play ranked).
    meta_side_matches_per_player: int = 4
    # A champion needs this many games of a mode for its tier there (side modes have smaller samples).
    meta_side_min_games: int = 10
    # Build stats (spells, rune pages, finished items) need this many games of a champion in a role.
    meta_build_min_games: int = 8
    # Short AI tips for patch changes (Gemini, cached per change); hard daily cap on Gemini calls.
    meta_tip_cache_days: int = 14
    meta_tip_daily_limit: int = 400
    # One address per 10 minutes; above it the tip comes from the rules. 0 = no limit.
    meta_tip_per_ip: int = 60

    # Cost accounting and housekeeping (docs/AI_COST_MODEL.md, docs/PRIVACY_AND_RETENTION.md).
    usage_flush_seconds: float = 15.0
    # Monthly counters of one player are deleted after this many months.
    usage_keep_months: int = 13
    # After this many days a stored match summary loses its link to the player and stays as an anonymous
    # statistic. 0 = the link is kept while the account exists.
    match_link_days: int = 0


PLACEHOLDER_SECRETS = {"change-me", "change-me-admin", "changeme", "secret", "admin", "test", "password"}
MIN_JWT_SECRET_LEN = 32
MIN_ADMIN_KEY_LEN = 24


class InsecureConfig(RuntimeError):
    """Raised at startup when a secret is missing or is a known placeholder."""


def hs256_secret(settings: Settings) -> str | None:
    """JWT_SECRET when it is usable for HS256, else None (HS256 tokens are then refused)."""
    v = (settings.jwt_secret or "").strip()
    if not v or v.lower() in PLACEHOLDER_SECRETS or len(v) < MIN_JWT_SECRET_LEN:
        return None
    return v


def admin_key(settings: Settings) -> str | None:
    v = (settings.admin_api_key or "").strip()
    if not v or v.lower() in PLACEHOLDER_SECRETS or len(v) < MIN_ADMIN_KEY_LEN:
        return None
    return v


def gamedata_worker_key(settings: Settings) -> str | None:
    v = (settings.gamedata_worker_key or "").strip()
    if not v or v.lower() in PLACEHOLDER_SECRETS or len(v) < MIN_ADMIN_KEY_LEN or v == admin_key(settings):
        return None
    return v


def check_secrets(settings: Settings) -> None:
    """Stops the server at startup with a clear message instead of running with guessable secrets.

    ADMIN_API_KEY is required. JWT_SECRET may be left empty (the project's ES256 tokens are checked
    with the Supabase JWKS), but when it is set it must be the real Supabase JWT secret: a
    placeholder such as "change-me" would let anyone forge a login token.
    """
    problems = []
    if admin_key(settings) is None:
        problems.append(
            f"ADMIN_API_KEY is missing, a placeholder or shorter than {MIN_ADMIN_KEY_LEN} characters "
            "(generate one, e.g. `python -c \"import secrets; print(secrets.token_urlsafe(32))\"`)"
        )
    if (settings.jwt_secret or "").strip() and hs256_secret(settings) is None:
        problems.append(
            f"JWT_SECRET is a placeholder or shorter than {MIN_JWT_SECRET_LEN} characters: set the Supabase "
            "JWT secret (Project Settings -> API -> JWT secret) or leave JWT_SECRET empty"
        )
    if problems:
        raise InsecureConfig("RiftSense API refuses to start: " + "; ".join(problems))


@lru_cache
def get_settings() -> Settings:
    return Settings()
