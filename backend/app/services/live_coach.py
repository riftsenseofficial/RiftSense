"""In-game coach: turns Live Client snapshots into a few short cards.

Design goal is "say little, say it when it matters":
- a card only fires on a rule that matters right now,
- the same kind of card waits `card_cooldown` game seconds before repeating,
- non-critical cards keep `min_gap` game seconds between each other,
- voice (Standard/Premium) only for critical cards, at most once per `voice_cooldown`.
"""

from dataclasses import dataclass, field

from pydantic import BaseModel, Field

from app.models import SubscriptionTier
from app.services.memory import PlayerMemory
from app.services.tts import TTSProvider, encode_audio
from app.tiers import has_tier

DRAGON_FIRST, DRAGON_RESPAWN = 300, 300
BARON_FIRST, BARON_RESPAWN = 1200, 360


class LivePlayer(BaseModel):
    champion: str
    is_dead: bool = False
    respawn_timer: float = 0.0
    level: int = 1


class LiveEvent(BaseModel):
    name: str  # Live Client EventName: DragonKill, BaronKill, ChampionKill, ...
    time: float


class LiveSnapshot(BaseModel):
    game_time: float = Field(ge=0)
    champion: str
    level: int = 1
    current_gold: float = 0
    health_pct: float = Field(default=1.0, ge=0, le=1)
    is_dead: bool = False
    allies: list[LivePlayer] = []
    enemies: list[LivePlayer] = []
    events: list[LiveEvent] = []


class Card(BaseModel):
    kind: str
    severity: str  # info | warning | critical
    title: str
    text: str


@dataclass
class CoachSettings:
    card_cooldown: int = 120
    min_gap: int = 15
    voice_cooldown: int = 45
    back_gold: int = 1300


def next_spawn(events: list[LiveEvent], kill_event: str, first: int, respawn: int) -> float:
    kills = [e.time for e in events if e.name == kill_event]
    return max(kills) + respawn if kills else first


@dataclass
class LiveCoachSession:
    tier: SubscriptionTier
    settings: CoachSettings
    memory: PlayerMemory | None = None
    tts: TTSProvider | None = None
    _last_kind: dict[str, float] = field(default_factory=dict)
    _last_card: float = -1e9
    _last_voice: float = -1e9
    _reminded: set[str] = field(default_factory=set)

    @property
    def voice_enabled(self) -> bool:
        return has_tier(self.tier, SubscriptionTier.standard)

    def _rules(self, s: LiveSnapshot) -> list[Card]:
        cards: list[Card] = []
        t = s.game_time
        dead_enemies = [e for e in s.enemies if e.is_dead]
        min_respawn = min((e.respawn_timer for e in dead_enemies), default=0)
        dragon_at = next_spawn(s.events, "DragonKill", DRAGON_FIRST, DRAGON_RESPAWN)
        baron_at = next_spawn(s.events, "BaronKill", BARON_FIRST, BARON_RESPAWN)

        if not s.is_dead and s.health_pct <= 0.2:
            cards.append(Card(kind="low_hp", severity="critical", title="Malo HP-a", text="Povuci se odmah, ne ulazi u borbu."))

        if len(dead_enemies) >= 3 and min_respawn >= 15 and t >= baron_at:
            cards.append(Card(kind="numbers_baron", severity="critical", title="Baron je otvoren",
                              text=f"{len(dead_enemies)} protivnika mrtva ({min_respawn:.0f}s). Uzmite Barona."))
        elif len(dead_enemies) >= 2 and min_respawn >= 15 and t >= dragon_at:
            cards.append(Card(kind="numbers_dragon", severity="critical", title="Zmaj je otvoren",
                              text=f"{len(dead_enemies)} protivnika mrtva ({min_respawn:.0f}s). Uzmite Zmaja."))

        for name, at in (("dragon", dragon_at), ("baron", baron_at)):
            if 30 <= at - t <= 60 and not (name == "baron" and t < BARON_FIRST - 60):
                label = "Zmaj" if name == "dragon" else "Baron"
                cards.append(Card(kind=f"{name}_soon:{int(at)}", severity="warning", title=f"{label} za {at - t:.0f}s",
                                  text="Pripremi vision i pomjeri se ka reci prije spawna."))

        if not s.is_dead and s.current_gold >= self.settings.back_gold and s.health_pct < 0.5:
            cards.append(Card(kind="back", severity="info", title=f"{s.current_gold:.0f} golda",
                              text="Vrati se u bazu i kupi item, sad imaš power spike."))
        return cards

    def _allowed(self, card: Card, t: float) -> bool:
        base_kind = card.kind
        last = self._last_kind.get(base_kind)
        if last is not None and t - last < self.settings.card_cooldown:
            return False
        if card.severity != "critical" and t - self._last_card < self.settings.min_gap:
            return False
        return True

    async def _memory_reminder(self, s: LiveSnapshot, context: str, query: str) -> Card | None:
        if self.memory is None or context in self._reminded:
            return None
        self._reminded.add(context)
        hits = await self.memory.search(query, limit=1, champion=s.champion)
        if not hits:
            hits = await self.memory.search(query, limit=1)
        if not hits or (hits[0].score is not None and hits[0].score < 0.15):
            return None
        text = hits[0].text
        return Card(kind=f"memory:{context}", severity="info", title="Podsjetnik iz prošlih mečeva",
                    text=text if len(text) <= 120 else text[:119] + "…")

    async def handle(self, s: LiveSnapshot) -> list[dict]:
        t = s.game_time
        out: list[dict] = []
        cards = self._rules(s)

        if t < 120:
            if (c := await self._memory_reminder(s, "start", f"{s.champion} greška rana faza lane")) is not None:
                cards.append(c)
        if any(c.kind.startswith(("dragon_soon", "baron_soon")) for c in cards):
            if (c := await self._memory_reminder(s, "objective", "zmaj baron objektiv vision smrt")) is not None:
                cards.append(c)

        order = {"critical": 0, "warning": 1, "info": 2}
        for card in sorted(cards, key=lambda c: order[c.severity]):
            if not self._allowed(card, t):
                continue
            self._last_kind[card.kind] = t
            if card.severity != "critical":
                self._last_card = t
            out.append({"type": "card", "card": card.model_dump()})
            if card.severity == "critical" and self.voice_enabled and t - self._last_voice >= self.settings.voice_cooldown:
                self._last_voice = t
                audio_b64, mime = encode_audio(await self.tts.synthesize(card.text) if self.tts else None)
                out.append({"type": "voice", "text": card.text, "audio_b64": audio_b64, "mime": mime})
        return out
