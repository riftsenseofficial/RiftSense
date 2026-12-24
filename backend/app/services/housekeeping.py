"""The small regular jobs of the server: write the usage counts, measure the database, delete old counters.

Every step is on its own, so one that fails is tried again on the next round and never stops the others."""

from __future__ import annotations

import asyncio
import logging
import time
from datetime import UTC, date, datetime, timedelta

from sqlalchemy import delete, update

from app.models import FeatureUsage, MatchSummary, VoiceAllowance, VoiceModelUsage
from app.services.billing import stop_surplus
from app.services.ledger import today

log = logging.getLogger(__name__)


def oldest_month(keep: int, now: date) -> str:
    """The first month that stays when `keep` months stay, the running one included."""
    at = now.year * 12 + now.month - 1 - (max(1, keep) - 1)
    return f"{at // 12:04d}-{at % 12 + 1:02d}"


async def forget_old(sessions, *, keep_months: int, match_link_days: int) -> dict[str, int]:
    first, gone = oldest_month(keep_months, today()), {}
    async with sessions() as s, s.begin():
        for t in (FeatureUsage, VoiceAllowance, VoiceModelUsage):
            gone[t.__tablename__] = (await s.execute(delete(t).where(t.month < first))).rowcount
        if match_link_days > 0:
            before = datetime.now(UTC) - timedelta(days=match_link_days)
            q = update(MatchSummary).where(MatchSummary.user_id.is_not(None), MatchSummary.played_at < before)
            gone["match_links"] = (await s.execute(q.values(user_id=None))).rowcount
    return gone


async def daily(state) -> bool:
    s, ok = state.settings, True
    for name, step in (("database size", state.ledger.measure_database),
                       ("old counters", lambda: forget_old(state.sessionmaker, keep_months=s.usage_keep_months, match_link_days=s.match_link_days)),
                       ("prices", state.prices.load)):
        try:
            await step()
        except Exception as exc:  # noqa: BLE001
            log.warning("housekeeping: %s: %s", name, type(exc).__name__)
            ok = False
    state.prices.apply(state.llm, state.voice)
    return ok


async def run_forever(state) -> None:
    done: date | None = None
    subscriptions_at = 0.0
    while True:
        await asyncio.sleep(max(1.0, state.settings.usage_flush_seconds))
        await state.ledger.flush()
        if done != today() and await daily(state):
            done = today()
        if state.settings.paddle_api_key and time.monotonic() >= subscriptions_at:
            # Normally done right after the webhook; this is for a time when Paddle did not answer.
            subscriptions_at = time.monotonic() + 3600
            try:
                await stop_surplus(state.sessionmaker, state.http, state.settings)
            except Exception as exc:  # noqa: BLE001
                log.warning("housekeeping: subscriptions: %s", type(exc).__name__)
