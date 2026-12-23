"""Monthly allowances of the features that have one (app/entitlements.py), and the text and speech helpers
that use them up. When an allowance is empty nothing breaks: the player gets the text from the rules."""

from __future__ import annotations

import logging
import uuid
from dataclasses import dataclass
from typing import Any

from sqlalchemy import func, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import async_sessionmaker

from app.models import FeatureUsage, SubscriptionTier
from app.services.llm_gateway import LLMGateway
from app.services.tts import ElevenLabsTTS, TTSProvider
from app.services.voice import month_of

log = logging.getLogger(__name__)


class Allowances:
    def __init__(self, sessions: async_sessionmaker) -> None:
        self.sessions = sessions

    async def take(self, user: uuid.UUID, feature: str, limit: int) -> str | None:
        """Takes one and returns the month it came from, or None when nothing is left. One UPDATE that only
        succeeds while it fits, so parallel requests cannot go past the limit."""
        if limit <= 0:
            return None
        month, u = month_of(), FeatureUsage
        async with self.sessions() as s, s.begin():
            await s.execute(insert(u).values(user_id=user, month=month, feature=feature).on_conflict_do_nothing())
            done = await s.execute(update(u).where(u.user_id == user, u.month == month, u.feature == feature, u.used < limit).values(used=u.used + 1))
        return month if done.rowcount else None

    async def give_back(self, user: uuid.UUID, feature: str, month: str) -> None:
        u = FeatureUsage
        async with self.sessions() as s, s.begin():
            await s.execute(update(u).where(u.user_id == user, u.month == month, u.feature == feature).values(used=func.greatest(0, u.used - 1)))

    async def used(self, user: uuid.UUID) -> dict[str, int]:
        async with self.sessions() as s:
            rows = await s.execute(select(FeatureUsage.feature, FeatureUsage.used).where(FeatureUsage.user_id == user, FeatureUsage.month == month_of()))
            return {f: n for f, n in rows}


@dataclass(frozen=True)
class Budget:
    """One player's allowance of one feature."""

    allowances: Allowances
    user: uuid.UUID
    feature: str
    limit: int

    async def take(self) -> str | None:
        try:
            return await self.allowances.take(self.user, self.feature, self.limit)
        except Exception as exc:  # noqa: BLE001  what cannot be counted is not sent; the rules answer
            log.warning("allowance: %s", type(exc).__name__)
            return None

    async def give_back(self, month: str) -> None:
        try:
            await self.allowances.give_back(self.user, self.feature, month)
        except Exception as exc:  # noqa: BLE001
            log.warning("allowance: %s", type(exc).__name__)


class PlayerLLM:
    """`generate_json` for one player and one purpose. A cached or failed answer costs the player nothing."""

    def __init__(self, gateway: LLMGateway, budget: Budget, purpose: str) -> None:
        self.gateway, self.budget, self.purpose = gateway, budget, purpose

    async def generate_json(self, *, task: str, data: dict, schema: dict, timeout: float | None = None,
                            audio: tuple[bytes, str] | None = None) -> Any:
        if (month := await self.budget.take()) is None:
            return None
        paid = False
        try:
            r = await self.gateway.feature(task=task, data=data, schema=schema, timeout=timeout, audio=audio, purpose=self.purpose)
            paid = r.status == "ok"
            return r.value
        finally:
            if not paid:
                await self.budget.give_back(month)


class PlayerTTS:
    """The paid voice of the live coach, one line at a time from the same allowance."""

    def __init__(self, tts: ElevenLabsTTS, budget: Budget, ledger) -> None:
        self.tts, self.budget, self.ledger = tts, budget, ledger

    async def synthesize(self, text: str) -> tuple[bytes, str] | None:
        if (month := await self.budget.take()) is None:
            return None
        made = None
        try:
            made = await self.tts.synthesize(text)
            return made
        finally:
            if made is None:
                await self.budget.give_back(month)
            else:
                self.ledger.add("speech_synthesis", f"elevenlabs:{self.tts.model}", len(text), "live_coach")


class PurposeLLM:
    """The model for something that belongs to no player, with its purpose for the cost report."""

    def __init__(self, gateway: LLMGateway, purpose: str) -> None:
        self.gateway, self.purpose = gateway, purpose

    async def generate_json(self, **kw) -> Any:
        return await self.gateway.generate_json(**kw, purpose=self.purpose)


def for_purpose(llm, purpose: str):
    return PurposeLLM(llm, purpose) if isinstance(llm, LLMGateway) else llm


def budget_for(state, tier: SubscriptionTier, user: uuid.UUID, feature: str) -> Budget:
    return Budget(state.allowances, user, feature, state.entitlements.limit(feature, tier))


def player_llm(state, tier: SubscriptionTier, user: uuid.UUID, purpose: str, feature: str = "ai_text_analysis"):
    """The model for one player, or None when there is none or the package has no written texts."""
    llm = getattr(state, "llm", None)
    if not isinstance(llm, LLMGateway):
        return llm
    budget = budget_for(state, tier, user, feature)
    return PlayerLLM(llm, budget, purpose) if budget.limit else None


def player_tts(state, tier: SubscriptionTier, user: uuid.UUID) -> TTSProvider:
    if not isinstance(state.tts, ElevenLabsTTS):
        return state.tts
    return PlayerTTS(state.tts, budget_for(state, tier, user, "live_ai_text"), state.ledger)
