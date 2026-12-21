"""Idempotent schema upgrades for databases created by an earlier phase.

create_all() only creates missing tables, it never adds columns. Until we move to
Alembic, every column added after Phase 1 is listed here and applied on startup.
"""

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

STATEMENTS = [
    # Phase 2: Riot PUUID + LemonSqueezy billing link on users
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS riot_puuid VARCHAR(78)",
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS ls_subscription_id VARCHAR(32)",
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS ls_customer_id VARCHAR(32)",
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS billing_updated_at TIMESTAMPTZ",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_users_ls_subscription_id ON users (ls_subscription_id)",
    "CREATE INDEX IF NOT EXISTS ix_users_riot_puuid ON users (riot_puuid)",
    # Phase 2: performance stats on match summaries (post-game benchmarks)
    *[f"ALTER TABLE match_summaries ADD COLUMN IF NOT EXISTS {c} INTEGER"
      for c in ("kills", "deaths", "assists", "cs", "vision_score", "gold_earned")],
    # Paddle Billing replaces LemonSqueezy (old ls_* columns are left in place, unused)
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS paddle_subscription_id VARCHAR(64)",
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS paddle_customer_id VARCHAR(64)",
    "CREATE UNIQUE INDEX IF NOT EXISTS uq_users_paddle_subscription_id ON users (paddle_subscription_id)",
    # Multi-region: each user's Riot platform
    "ALTER TABLE users ADD COLUMN IF NOT EXISTS riot_platform VARCHAR(8) NOT NULL DEFAULT 'euw1'",
    # v1.0.2: per-mode tier lists + real build stats from the sampled games
    "ALTER TABLE meta_picks ADD COLUMN IF NOT EXISTS spells INTEGER[] NOT NULL DEFAULT '{}'",
    "ALTER TABLE meta_picks ADD COLUMN IF NOT EXISTS perks INTEGER[] NOT NULL DEFAULT '{}'",
    "ALTER TABLE meta_picks ADD COLUMN IF NOT EXISTS primary_style INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE meta_picks ADD COLUMN IF NOT EXISTS sub_style INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE meta_picks ADD COLUMN IF NOT EXISTS items INTEGER[] NOT NULL DEFAULT '{}'",
    "CREATE INDEX IF NOT EXISTS ix_meta_games_queue_patch ON meta_games (queue_id, patch)",
    # Account rows are created on the first valid login, before a Riot ID is linked
    "ALTER TABLE users ALTER COLUMN riot_id DROP NOT NULL",
]


async def upgrade(conn: AsyncConnection) -> None:
    for stmt in STATEMENTS:
        await conn.execute(text(stmt))
