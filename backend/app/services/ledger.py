"""What the service uses, in units a provider bills: tokens, characters, seconds, bytes.

Callers `add` to a sum in memory; it is written to `usage_daily` every few seconds, before a report and at
shutdown. A crash loses at most USAGE_FLUSH_SECONDS of counting. Costs are not stored: a report multiplies
the units with the price that was valid on that day (app/services/prices.py), so a price that is entered
later still applies. There is no player in these numbers."""

from __future__ import annotations

import asyncio
import logging
from collections import Counter
from dataclasses import dataclass
from datetime import UTC, date, datetime

from sqlalchemy import select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.models import UsageDaily

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class MeterInfo:
    name: str
    unit: str
    # sum = every use costs; level = an amount that is held, billed per month (the mean of the days counts)
    kind: str = "sum"
    note: str | None = None


LOCAL = "Runs on the player's own computer, so the server has nothing to count."
METERS: dict[str, MeterInfo] = {
    "llm_input_tokens": MeterInfo("LLM input", "token"),
    "llm_output_tokens": MeterInfo("LLM output", "token"),
    "speech_recognition": MeterInfo("Speech recognition", "millisecond"),
    "speech_synthesis": MeterInfo("Speech synthesis", "character"),
    "vision_processing": MeterInfo("Vision processing", "second", note=LOCAL),
    "gpu_processing": MeterInfo("GPU processing", "second", note=LOCAL),
    "video_storage": MeterInfo("Video storage", "byte", "level", note="Recordings stay on the player's own computer."),
    "database_storage": MeterInfo("Database storage", "byte", "level"),
    "network_transfer": MeterInfo("Network transfer out", "byte", note="Bodies of answers and live messages, without headers and TLS."),
}
# Counted, but without a price of its own: a call whose provider sent no token count.
UNMETERED = "llm_unmetered_calls"
# Speech recognized by a language model is billed in its tokens; the seconds are kept for information.
IN_TOKENS = "in_tokens"


def today() -> date:
    return datetime.now(UTC).date()


class Ledger:
    def __init__(self, sessions: async_sessionmaker) -> None:
        self.sessions = sessions
        self._sums: Counter[tuple[date, str, str, str]] = Counter()
        self._lock = asyncio.Lock()

    def add(self, meter: str, item: str, quantity: int, purpose: str = "") -> None:
        if meter not in METERS and meter != UNMETERED:
            raise ValueError(f"unknown meter {meter}")
        if quantity > 0:
            self._sums[today(), meter, item[:120], purpose[:32]] += quantity

    async def flush(self) -> None:
        async with self._lock:
            sums, self._sums = self._sums, Counter()
            if not sums:
                return
            # Sorted, so two servers lock the rows in the same order.
            rows = [{"day": d, "meter": m, "item": i, "purpose": p, "quantity": n} for (d, m, i, p), n in sorted(sums.items())]
            q = insert(UsageDaily)
            q = q.on_conflict_do_update(index_elements=["day", "meter", "item", "purpose"], set_={"quantity": UsageDaily.quantity + q.excluded.quantity})
            try:
                async with self.sessions() as s, s.begin():
                    await s.execute(q, rows)
            except Exception as exc:  # noqa: BLE001  counted again with the next write
                log.warning("usage not written: %s", type(exc).__name__)
                self._sums.update(sums)

    async def level(self, meter: str, item: str, quantity: int) -> None:
        """An amount that is held today (storage): the newest measurement of the day replaces the last."""
        q = insert(UsageDaily).values(day=today(), meter=meter, item=item, purpose="", quantity=quantity)
        async with self.sessions() as s, s.begin():
            await s.execute(q.on_conflict_do_update(index_elements=["day", "meter", "item", "purpose"], set_={"quantity": q.excluded.quantity}))

    async def measure_database(self) -> None:
        async with self.sessions() as s:
            size = await s.scalar(text("SELECT pg_database_size(current_database())"))
        await self.level("database_storage", "postgres", int(size))

    async def rows(self, first: date, end: date) -> list[UsageDaily]:
        await self.flush()
        async with self.sessions() as s:
            q = select(UsageDaily).where(UsageDaily.day >= first, UsageDaily.day < end).order_by(UsageDaily.meter, UsageDaily.item, UsageDaily.purpose, UsageDaily.day)
            return list(await s.scalars(q))


# The parts of the address that are named in the report; everything else is "other", so an address that
# somebody makes up never becomes a row.
AREAS = frozenset({"coach", "gamedata", "meta", "players", "tts", "valorant", "users", "billing", "webhooks", "matches", "ads", "founder", "entitlements", "admin"})


class CountTransfer:
    """Outermost middleware: how many bytes leave the server, per part of the API."""

    def __init__(self, app) -> None:
        self.app = app

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] not in ("http", "websocket"):
            return await self.app(scope, receive, send)
        parts = scope["path"].split("/")
        area = parts[3] if parts[1:3] == ["api", "v1"] and len(parts) > 3 and parts[3] in AREAS else "other"
        sent = 0

        async def count(message) -> None:
            nonlocal sent
            if message["type"] == "http.response.body":
                sent += len(message.get("body") or b"")
            elif message["type"] == "websocket.send":
                sent += len(message.get("bytes") or b"") + len((message.get("text") or "").encode())
            await send(message)

        try:
            await self.app(scope, receive, count)
        finally:
            if (ledger := getattr(scope["app"].state, "ledger", None)) is not None:
                ledger.add("network_transfer", "server", sent, area)
