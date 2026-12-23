"""What every package includes. The only place on the server that knows it.

`FEATURES` holds the defaults; ENTITLEMENTS (JSON in the environment) changes them without a release:

    ENTITLEMENTS={"training_plans":{"standard":true},"ai_text_analysis":{"basic":500}}

A value is true, false or, for a feature with a monthly allowance, a number per UTC month. An unknown
feature or package stops the server at startup: a typing mistake must not open or close a paid feature.

`where` says who can enforce it:
  server  the work happens here, so the paywall refuses it (app/paywall.py)
  app     the work happens on the player's own computer. The server is asked what the package includes,
          but a changed copy of the app could skip the question. Nothing here costs the server anything.
  none    not built yet

The voice coach keeps its own allowance (VOICE_LIMITS), which existed before; a package without an entry
there has no voice coach.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal

from pydantic import BaseModel

from app.models import SubscriptionTier

TIERS = tuple(SubscriptionTier)
FREE, BASIC, STANDARD, PREMIUM = TIERS
Grant = bool | int


def _from(first: SubscriptionTier) -> dict[SubscriptionTier, Grant]:
    return {t: TIERS.index(t) >= TIERS.index(first) for t in TIERS}


@dataclass(frozen=True)
class Feature:
    name: str
    where: Literal["server", "app", "none"]
    grants: dict[SubscriptionTier, Grant]
    unit: str | None = None  # set = the grants are monthly allowances


FEATURES: dict[str, Feature] = {
    # Free: everything that is worked out on the player's computer from public data.
    "match_statistics": Feature("Basic match statistics", "app", _from(FREE)),
    "match_history": Feature("Match history", "app", _from(FREE)),
    "champion_guides": Feature("Champion guides", "app", _from(FREE)),
    "tft_guides": Feature("TFT composition guides", "app", _from(FREE)),
    "basic_postgame": Feature("Basic post-game analysis", "app", _from(FREE)),
    "simulator": Feature("Mathematical simulator", "app", _from(FREE)),
    # Paid. The numbers are careful starting points (docs/AI_COST_MODEL.md), not a calculation from real use.
    "coach_library": Feature("Coach lessons, champion briefs and counters", "server", _from(BASIC)),
    "postgame_report": Feature("Full post-game report", "server", _from(BASIC)),
    "player_memory": Feature("Player memory", "server", _from(BASIC)),
    "coaching_history": Feature("Advanced coaching history", "server", _from(BASIC)),
    "ai_text_analysis": Feature("Advanced text analysis", "server", {FREE: 0, BASIC: 100, STANDARD: 300, PREMIUM: 600}, "texts"),
    "pre_game_scouting": Feature("Pre-game scouting", "server", _from(STANDARD)),
    "live_cards": Feature("Live cards", "server", _from(STANDARD)),
    "live_ai_text": Feature("Written and spoken lines in the live coach", "server", {FREE: 0, BASIC: 0, STANDARD: 300, PREMIUM: 600}, "lines"),
    "video_analysis": Feature("Video analysis", "app", _from(STANDARD)),
    "replay_review": Feature("Interactive replay review", "app", _from(STANDARD)),
    "deep_timeline": Feature("Post-game analysis with exact times", "server", _from(PREMIUM)),
    "live_questions": Feature("Questions to the live coach", "server", _from(PREMIUM)),
    "training_plans": Feature("Personalized training plans", "server", _from(PREMIUM)),
    "voice_coach": Feature("Voice coach", "server", {t: False for t in TIERS}),  # from VOICE_LIMITS
    "cloud_storage": Feature("Cloud storage", "none", {t: False for t in TIERS}),
}

# What a request under /api/v1/coach needs. The longest prefix wins. A route that is not here needs a
# paid package (UNLISTED), so a new endpoint is never open by accident.
UNLISTED = "coach_library"
ROUTES: dict[str, str] = {
    "/api/v1/coach/meta": "coach_library",
    "/api/v1/coach/brief": "coach_library",
    "/api/v1/coach/lessons": "coach_library",
    "/api/v1/coach/counters": "coach_library",
    "/api/v1/coach/matchup": "coach_library",
    "/api/v1/coach/counter-picks": "coach_library",
    "/api/v1/coach/coverage": "coach_library",
    "/api/v1/coach/ask": "coach_library",
    "/api/v1/coach/knowledge": "coach_library",
    "/api/v1/coach/knowledge/recommend": "training_plans",
    "/api/v1/coach/drills": "training_plans",
    "/api/v1/coach/training": "training_plans",
    "/api/v1/coach/progress": "coaching_history",
    "/api/v1/coach/mistakes": "coaching_history",
    "/api/v1/coach/division": "coaching_history",
    "/api/v1/coach/memory": "player_memory",
    "/api/v1/coach/chat": "ai_text_analysis",
    "/api/v1/coach/postgame": "postgame_report",
    "/api/v1/coach/scouting": "pre_game_scouting",
    "/api/v1/coach/live": "live_cards",
    "/api/v1/coach/voice": "voice_coach",
}
# Deleting one's own stored data never needs a package: a subscription that ended must not lock it in.
OWN_DATA = frozenset({("DELETE", "/api/v1/coach/memory/mistakes"), ("DELETE", "/api/v1/coach/training/progress")})


def route_feature(path: str) -> str:
    at = path.rstrip("/")
    while at:
        if (found := ROUTES.get(at)) is not None:
            return found
        at = at.rpartition("/")[0]
    return UNLISTED


class FeatureOut(BaseModel):
    allowed: bool
    # The cheapest package that has it; null = none has.
    required: SubscriptionTier | None
    # A monthly allowance; null = no allowance (either included or not).
    limit: int | None = None
    used: int | None = None


VoiceLimits = Callable[[], dict[SubscriptionTier, dict[str, int]]]


class Entitlements:
    def __init__(self, changes: dict[str, dict[str, Grant]] | None = None, voice: VoiceLimits | None = None) -> None:
        self._voice = voice or dict
        self._grants = {k: dict(f.grants) for k, f in FEATURES.items()}
        for feature, grants in (changes or {}).items():
            if feature not in FEATURES:
                raise ValueError(f"ENTITLEMENTS: unknown feature {feature!r}")
            if feature == "voice_coach":
                raise ValueError("ENTITLEMENTS: the voice coach is set with VOICE_LIMITS")
            if FEATURES[feature].where == "none":
                raise ValueError(f"ENTITLEMENTS: {feature} is not built yet")
            for tier, grant in grants.items():
                if tier not in {t.value for t in TIERS}:
                    raise ValueError(f"ENTITLEMENTS: unknown package {tier!r} in {feature}")
                if FEATURES[feature].unit is None and not isinstance(grant, bool):
                    raise ValueError(f"ENTITLEMENTS: {feature} is true or false")
                if FEATURES[feature].unit is not None and (isinstance(grant, bool) or grant < 0):
                    raise ValueError(f"ENTITLEMENTS: {feature} is a number per month, 0 or more")
                self._grants[feature][SubscriptionTier(tier)] = grant

    def allows(self, feature: str, tier: SubscriptionTier) -> bool:
        if feature == "voice_coach":
            return SubscriptionTier(tier) in self._voice()
        return bool(self._grants[feature][SubscriptionTier(tier)])

    def limit(self, feature: str, tier: SubscriptionTier) -> int:
        return int(self._grants[feature][SubscriptionTier(tier)]) if FEATURES[feature].unit else 0

    def required(self, feature: str) -> SubscriptionTier | None:
        return next((t for t in TIERS if self.allows(feature, t)), None)

    def table(self, tier: SubscriptionTier, used: dict[str, int]) -> dict[str, FeatureOut]:
        return {k: FeatureOut(allowed=self.allows(k, tier), required=self.required(k),
                              **({"limit": self.limit(k, tier), "used": used.get(k, 0)} if f.unit else {})) for k, f in FEATURES.items()}
