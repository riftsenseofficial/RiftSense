"""Provider prices and the monthly cost report.

A price is only what somebody read on a provider's page and entered with its source (POST /api/v1/admin/prices).
There is no built-in price list: a unit without a price is reported as unpriced, never estimated."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, date, datetime
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.config import Settings
from app.models import PAID_TIERS, ProviderPrice, User
from app.services.ledger import IN_TOKENS, METERS, UNMETERED, Ledger, today

ANY = "*"
SETTING = "{} (server setting)"


class PriceIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    meter: str
    item: str = Field(default=ANY, min_length=1, max_length=120)
    usd: Decimal = Field(ge=0, le=1_000_000, decimal_places=8)
    per: int = Field(gt=0, le=10**15)
    # Without a source nobody can check it later.
    source: str = Field(min_length=8, max_length=300)
    effective_from: date

    @field_validator("meter")
    @classmethod
    def _known(cls, v: str) -> str:
        if v not in METERS:
            raise ValueError("unknown meter")
        return v


@dataclass(frozen=True)
class Price:
    meter: str
    item: str
    usd: Decimal
    per: int
    source: str
    effective_from: date | None = None
    updated_at: datetime | None = None  # null for a price from the server's settings

    def out(self) -> dict:
        return {"meter": self.meter, "item": self.item, "usd": str(self.usd.normalize() if self.usd else Decimal(0)), "per": self.per, "source": self.source,
                "effective_from": self.effective_from and self.effective_from.isoformat(), "updated_at": self.updated_at and self.updated_at.isoformat()}


def from_settings(s: Settings) -> list[Price]:
    """The prices that existed before the table. They have no date; a row in the table comes first."""
    d, out = lambda x: Decimal(str(x)), []
    for model, (tin, tout) in s.llm_prices.items():
        # The model is written without its provider there, so it fits any provider.
        out += [Price("llm_input_tokens", f"{ANY}:{model}", d(tin), 10**6, SETTING.format("LLM_PRICES")),
                Price("llm_output_tokens", f"{ANY}:{model}", d(tout), 10**6, SETTING.format("LLM_PRICES"))]
    out += [Price("speech_recognition", k, d(v), 60_000, SETTING.format("VOICE_STT_PRICES")) for k, v in s.voice_stt_prices.items()]
    out += [Price("speech_synthesis", k, d(v), 10**6, SETTING.format("VOICE_TTS_PRICES")) for k, v in s.voice_tts_prices.items()]
    return out


class PriceBook:
    def __init__(self, sessions: async_sessionmaker, settings: Settings) -> None:
        self.sessions, self.fixed, self.table = sessions, from_settings(settings), []

    async def load(self) -> None:
        async with self.sessions() as s:
            rows = await s.scalars(select(ProviderPrice).order_by(ProviderPrice.effective_from.desc(), ProviderPrice.id.desc()))
            self.table = [Price(r.meter, r.item, r.usd, r.per, r.source, r.effective_from, r.created_at) for r in rows]

    async def add(self, p: PriceIn) -> None:
        async with self.sessions() as s, s.begin():
            s.add(ProviderPrice(**p.model_dump()))
        await self.load()

    def find(self, meter: str, item: str, day: date) -> Price | None:
        """The newest price valid on that day: for this very item, then for the whole meter, then the settings."""
        for want in (item, ANY):
            for p in self.table:
                if p.meter == meter and p.item == want and p.effective_from <= day:
                    return p
        names = (item, f"{ANY}:{item.partition(':')[2]}")
        return next((p for p in self.fixed if p.meter == meter and p.item in names), None)

    def per_million(self, meter: str, item: str) -> float | None:
        p = self.find(meter, item, today())
        return None if p is None else float(p.usd * 10**6 / p.per)

    def apply(self, gateway, voice) -> None:
        """The older reports (/admin/llm/usage, /admin/voice/usage) use the same prices."""
        if gateway is not None and hasattr(gateway, "use_prices"):
            found = {p.model: (self.per_million("llm_input_tokens", f"{p.name}:{p.model}"), self.per_million("llm_output_tokens", f"{p.name}:{p.model}")) for p in gateway.all_providers()}
            gateway.use_prices({k: v for k, v in found.items() if None not in v})
        stt = {p.id: v * 60_000 / 10**6 for p in voice.hearing if (v := self.per_million("speech_recognition", p.id)) is not None}
        tts = {p.id: v for p in voice.speech if (v := self.per_million("speech_synthesis", p.id)) is not None}
        voice.settings = voice.settings.model_copy(update={"voice_stt_prices": voice.settings.voice_stt_prices | stt, "voice_tts_prices": voice.settings.voice_tts_prices | tts})


def month_days(month: str) -> tuple[date, date]:
    first = datetime.strptime(month, "%Y-%m").date()
    return first, date(first.year + first.month // 12, first.month % 12 + 1, 1)


def money(x: Decimal) -> str:
    return format(x.quantize(Decimal("0.000001")), "f")


async def cost_report(ledger: Ledger, book: PriceBook, month: str) -> dict:
    """One month: units, the price used and the cost per line. `total_usd` covers the priced lines only and
    `complete` is false while anything is unpriced."""
    first, end = month_days(month)
    lines: dict[tuple[str, str, str], dict] = {}
    unmetered = 0
    for r in await ledger.rows(first, end):
        if r.meter == UNMETERED:
            unmetered += r.quantity
            continue
        info = METERS[r.meter]
        line = lines.setdefault((r.meter, r.item, r.purpose), {"quantity": 0, "days": 0, "cost": Decimal(0), "price": None, "note": info.note})
        line["quantity"] += r.quantity
        line["days"] += 1
        if r.purpose == IN_TOKENS:
            line["note"] = "Recognized by a language model: the cost is in its tokens."
            continue
        price = book.find(r.meter, r.item, r.day)
        if price is None:
            line["cost"] = None
        elif line["cost"] is not None:
            # A level is billed per month, so one day is its share of the month.
            share = Decimal(1) if info.kind == "sum" else Decimal(1) / (end - first).days
            line["cost"] += price.usd * r.quantity * share / price.per
            line["price"] = price
    out, total = [], Decimal(0)
    for (meter, item, purpose), x in lines.items():
        info = METERS[meter]
        total += x["cost"] or 0
        out.append({"meter": meter, "name": info.name, "item": item, "purpose": purpose, "unit": info.unit,
                    "quantity": x["quantity"] if info.kind == "sum" else x["quantity"] // x["days"],
                    "cost_usd": None if x["cost"] is None else money(x["cost"]), "price": x["price"] and x["price"].out(), "note": x["note"]})
    seen = {k[0] for k in lines}
    out += [{"meter": k, "name": m.name, "item": None, "purpose": "", "unit": m.unit, "quantity": 0, "cost_usd": money(Decimal(0)), "price": None, "note": m.note} for k, m in METERS.items() if k not in seen]
    out.sort(key=lambda x: (list(METERS).index(x["meter"]), x["item"] or "", x["purpose"]))
    unpriced = sorted({f"{x['name']} ({x['item']})" for x in out if x["cost_usd"] is None})
    async with ledger.sessions() as s:
        paid = await s.scalar(select(func.count()).select_from(User).where(User.subscription_tier.in_(PAID_TIERS), User.subscription_expires_at > datetime.now(UTC)))
        everyone = await s.scalar(select(func.count()).select_from(User))
    return {"month": month, "lines": out, "total_usd": money(total), "complete": not unpriced and not unmetered, "unpriced": unpriced,
            "calls_without_token_count": unmetered, "accounts_now": {"paid": paid, "free": everyone - paid}}
