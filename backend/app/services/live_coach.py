"""In-game coach: turns Live Client snapshots into a few short cards.

Design goal is "say little, say it when it matters":
- a card only fires on a rule that matters right now,
- the same kind of card waits `card_cooldown` game seconds before repeating,
- non-critical cards keep `min_gap` game seconds between each other,
- voice (Premium) only for critical cards, at most once per `voice_cooldown`.
- Premium can also ask the coach a question (text, or a short voice clip that
  Gemini hears) and gets a spoken answer based on the latest snapshot.

With Gemini (GEMINI_API_KEY) the rules still decide *when* a card fires; Gemini
only rewrites the text of cards where a short wait is fine (objective calls and
reminders from past games) with a hard time limit. Instant cards like low HP
never wait for it, and any failure keeps the rule text.

v2.10.0 (Riot policy, phase 0): League third-party apps may not send notifications that dictate an
action from the game state ("take Baron", "go back", "retreat now"). Every card states facts the
player can already see (timers, who is dead, your HP and gold) and never gives an order; Gemini is
told the same. "What you should have done" advice belongs after the match (post-game analysis).
"""

import time
from dataclasses import dataclass, field

from pydantic import BaseModel, Field

from app.models import SubscriptionTier
from app.services import game_modes
from app.services.game_modes import BARON, DRAGON, RECALL, Mode
from app.services.llm import LINE_SCHEMA, LLM, clean, short
from app.services.memory import PlayerMemory, reminders
from app.services.tts import TTSProvider, encode_audio
from app.tiers import has_tier

DRAGON_FIRST, DRAGON_RESPAWN = 300, 300
# v2.8.2: the Live Client answers during the loading screen with the clock at 0; say nothing until
# the match really runs (the app also waits for it, this guards older app versions).
MIN_GAME_TIME = 3.0
BARON_FIRST, BARON_RESPAWN = 1200, 360


class LivePlayer(BaseModel):
    champion: str = Field(max_length=64)
    is_dead: bool = False
    respawn_timer: float = 0.0
    level: int = 1


class LiveEvent(BaseModel):
    name: str = Field(max_length=64)  # Live Client EventName: DragonKill, BaronKill, ChampionKill, ...
    time: float


class LiveSnapshot(BaseModel):
    game_time: float = Field(ge=0)
    champion: str = Field(max_length=64)
    level: int = 1
    current_gold: float = 0
    health_pct: float = Field(default=1.0, ge=0, le=1)
    is_dead: bool = False
    # Bounded so one message cannot make the server hold or compare a huge list (Arena has 16 to 18 players).
    allies: list[LivePlayer] = Field(default=[], max_length=20)
    enemies: list[LivePlayer] = Field(default=[], max_length=20)
    events: list[LiveEvent] = Field(default=[], max_length=5000)
    # Which mode is being played (Live Client gameData.gameMode / mapNumber, or the queue id from
    # the lobby). Older app versions send none of them: then the coach assumes Summoner's Rift.
    game_mode: str | None = Field(default=None, max_length=32)
    map_id: int | None = None
    queue_id: int | None = None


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
    llm_timeout: float = 2.5
    question_cooldown: float = 3.0  # wall-clock seconds between two questions
    max_questions: int = 60  # per socket (one game)
    question_timeout: float = 8.0


LIVE_TASK = (
    "Zadatak: in-game kartica za igrača dok igra. Dobijaš karticu iz pravila i stanje meča. "
    "Prepiši je da bude jasna: title do 30 znakova, text do 110 znakova, bez emojija. "
    "Samo činjenice iz kartice, NIKAD naredba ili savjet šta da radi sada (Riot pravila: bez 'uzmi', 'idi', 'vrati se', 'povuci se'). "
    "Ne mijenjaj brojeve ni smisao i ne dodaj nove informacije. Ako je kind 'memory', zadrži ga kao podsjetnik iz prošlog meča."
)
# v2.10.0 (no delay): only cards that are 30-60 s ahead wait for Gemini; "numbers" cards are true
# right now and go out at once with the rule text.
LLM_KINDS = ("dragon_soon", "baron_soon", "memory")


QUESTION_TASK = (
    "Zadatak: igrač ti postavlja pitanje uživo, tokom meča. Pitanje je u polju 'question' ili u priloženom "
    "glasovnom snimku. U 'heard' upiši pitanje kako si ga razumio (do 120 znakova). U 'answer' odgovori kao "
    "trener koji mu govori na uho: najviše 2 kratke rečenice, do 220 znakova, bez emojija. "
    "Odgovaraj činjenicama iz stanja meča i opštim znanjem o igri (itemi, šampioni); ne naređuj potez za ovaj trenutak "
    "(Riot pravila zabranjuju da aplikacija diktira akciju iz stanja igre). "
    "Oslanjaj se na stanje meča iz 'game'. Igra se mod iz 'mode': ne pominji ništa od onoga što je u "
    "'not_in_mode' (u ARAM-u nema zmaja, barona, wardova ni povratka u bazu). "
    "Ako pitanje nije o igri ili ga nisi razumio, kratko to reci."
)
QUESTION_SCHEMA = {
    "type": "OBJECT",
    "properties": {"heard": {"type": "STRING"}, "answer": {"type": "STRING"}},
    "required": ["heard", "answer"],
}
AUDIO_MIMES = frozenset({"audio/webm", "audio/ogg", "audio/wav", "audio/mpeg", "audio/mp3", "audio/mp4", "audio/aac", "audio/flac"})
MAX_AUDIO_BYTES = 1_500_000  # ~30 s of opus


def next_spawn(events: list[LiveEvent], kill_event: str, first: int, respawn: int) -> float:
    kills = [e.time for e in events if e.name == kill_event]
    return max(kills) + respawn if kills else first


@dataclass
class LiveCoachSession:
    tier: SubscriptionTier
    settings: CoachSettings
    memory: PlayerMemory | None = None
    tts: TTSProvider | None = None
    llm: LLM | None = None
    question_llm: LLM | None = None  # the same model with another purpose; None = `llm`
    questions: bool | None = None  # may ask and hear the coach; None = Premium
    _last_kind: dict[str, float] = field(default_factory=dict)
    _last_card: float = -1e9
    _last_voice: float = -1e9
    _reminded: set[str] = field(default_factory=set)
    _last_snap: LiveSnapshot | None = None
    _prev_snap: LiveSnapshot | None = None
    _last_question: float = -1e9
    _questions: int = 0

    @property
    def voice_enabled(self) -> bool:
        return has_tier(self.tier, SubscriptionTier.premium) if self.questions is None else self.questions

    @property
    def mode(self) -> Mode:
        s = self._last_snap
        if s is None:
            return game_modes.SUMMONERS_RIFT
        return game_modes.detect_or(queue_id=s.queue_id, game_mode=s.game_mode, map_id=s.map_id)

    def _game_state(self) -> dict:
        s = self._last_snap
        if s is None:
            return {"in_game": False}
        return {
            "in_game": True, "mode": self.mode.name, "game_time_s": int(s.game_time), "champion": clean(s.champion), "level": s.level,
            "gold": int(s.current_gold), "health_pct": round(s.health_pct * 100), "is_dead": s.is_dead,
            "allies": [{"champion": clean(a.champion), "dead": a.is_dead, "level": a.level} for a in s.allies],
            "enemies": [{"champion": clean(e.champion), "dead": e.is_dead, "respawn_s": int(e.respawn_timer), "level": e.level}
                        for e in s.enemies],
            "recent_events": [{"name": clean(e.name), "time_s": int(e.time)} for e in s.events[-8:]],
        }

    async def ask(self, *, text: str | None = None, audio: tuple[bytes, str] | None = None,
                  now: float | None = None) -> dict:
        """Two-way voice coach (Premium): one question in, one spoken answer out."""
        if not self.voice_enabled:
            return {"type": "error", "detail": "voice_requires_premium"}
        text = (text or "").strip()[:300] or None
        if text is None and audio is None:
            return {"type": "error", "detail": "empty_question"}
        now = time.monotonic() if now is None else now
        if self._questions >= self.settings.max_questions:
            return {"type": "error", "detail": "question_limit"}
        if now - self._last_question < self.settings.question_cooldown:
            return {"type": "error", "detail": "question_too_fast"}
        self._last_question = now
        self._questions += 1

        out = None
        if (llm := self.question_llm or self.llm) is not None:
            mode = self.mode
            data = {"question": clean(text, 300), "game": self._game_state(), "mode": mode.name,
                    "not_in_mode": game_modes.missing(mode)}
            kw = {"audio": audio} if audio is not None else {}
            out = await llm.generate_json(task=QUESTION_TASK, data=data, schema=QUESTION_SCHEMA,
                                          timeout=self.settings.question_timeout, **kw)
        if (isinstance(out, dict) and str(out.get("answer", "")).strip()
                and game_modes.fits(str(out["answer"]), self.mode)):
            heard, answer, source = short(out.get("heard") or text or "", 120), short(out["answer"], 220), "gemini"
        else:
            heard, source = text or "", "rules"
            answer = "Trener trenutno ne može da odgovori. Prati kartice na ekranu i pokušaj ponovo za par sekundi."
        audio_b64, mime = encode_audio(await self.tts.synthesize(answer) if self.tts else None)
        return {"type": "answer", "question": heard, "text": answer, "audio_b64": audio_b64, "mime": mime, "source": source}

    def _rules(self, s: LiveSnapshot) -> list[Card]:
        """Rule cards, only about things that exist in the mode being played."""
        mode = self.mode
        cards: list[Card] = []
        t = s.game_time
        dead_enemies = [e for e in s.enemies if e.is_dead]
        min_respawn = min((e.respawn_timer for e in dead_enemies), default=0)
        dragon_at = next_spawn(s.events, "DragonKill", DRAGON_FIRST, DRAGON_RESPAWN)
        baron_at = next_spawn(s.events, "BaronKill", BARON_FIRST, BARON_RESPAWN)

        # v2.9.1: only while HP is really falling (or on the first sample); sitting low in base or
        # healing up again is not a reason to shout "retreat".
        prev = self._prev_snap
        falling = prev is None or prev.is_dead or t - prev.game_time > 15 or prev.health_pct - s.health_pct >= 0.03
        if not s.is_dead and s.health_pct <= 0.2 and falling:
            cards.append(Card(kind="low_hp", severity="critical", title="Malo HP-a", text=f"Imaš {s.health_pct * 100:.0f}% HP-a."))

        # v2.9.1: a numbers call needs you alive and (when the app sends allies) 3+ of your team up.
        allies_up = 1 + sum(not a.is_dead for a in s.allies) if s.allies else 5
        can_fight = not s.is_dead and allies_up >= 3
        if not can_fight:
            pass
        elif mode.has(BARON) and len(dead_enemies) >= 3 and min_respawn >= 15 and t >= baron_at:
            cards.append(Card(kind="numbers_baron", severity="critical", title="Baron je otvoren",
                              text=f"{len(dead_enemies)} protivnika mrtva još {min_respawn:.0f}s. Baron je gore."))
        elif mode.has(DRAGON) and len(dead_enemies) >= 2 and min_respawn >= 15 and t >= dragon_at:
            cards.append(Card(kind="numbers_dragon", severity="critical", title="Zmaj je otvoren",
                              text=f"{len(dead_enemies)} protivnika mrtva još {min_respawn:.0f}s. Zmaj je gore."))

        for name, at in (("dragon", dragon_at), ("baron", baron_at)):
            if not mode.has(name):
                continue
            if 30 <= at - t <= 60 and not (name == "baron" and t < BARON_FIRST - 60):
                label = "Zmaj" if name == "dragon" else "Baron"
                cards.append(Card(kind=f"{name}_soon:{int(at)}", severity="warning", title=f"{label} za {at - t:.0f}s",
                                  text=f"Pojavljuje se u {int(at) // 60}:{int(at) % 60:02d}."))

        if mode.has(RECALL) and not s.is_dead and s.current_gold >= self.settings.back_gold and s.health_pct < 0.5:
            cards.append(Card(kind="back", severity="info", title=f"{s.current_gold:.0f} golda",
                              text=f"Imaš {s.current_gold:.0f} golda i {s.health_pct * 100:.0f}% HP-a."))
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
        # v2.9.1: only mistakes from games on THIS champion (a reminder from another champion read
        # as random advice).
        # Only mistakes from games of the SAME mode, and never a line about something this mode
        # doesn't have (a dragon reminder in ARAM).
        mode = self.mode
        hits = await reminders(self.memory, query, limit=1, champion=s.champion, mode=mode.id)
        if not hits or (hits[0].score is not None and hits[0].score < 0.15) or not game_modes.fits(hits[0].text, mode):
            return None
        text = hits[0].text
        return Card(kind=f"memory:{context}", severity="info", title="Podsjetnik iz prošlih mečeva",
                    text=text if len(text) <= 120 else text[:119] + "…")

    async def _polish(self, card: Card, s: LiveSnapshot) -> Card:
        if self.llm is None or not card.kind.startswith(LLM_KINDS):
            return card
        data = {
            "card": {"kind": card.kind.split(":")[0], "severity": card.severity, "title": card.title, "text": card.text},
            "game_time_s": int(s.game_time), "champion": s.champion, "level": s.level,
            "gold": int(s.current_gold), "health_pct": round(s.health_pct * 100),
            "enemies_dead": sum(e.is_dead for e in s.enemies), "allies_dead": sum(a.is_dead for a in s.allies),
        }
        out = await self.llm.generate_json(task=LIVE_TASK, data=data, schema=LINE_SCHEMA, timeout=self.settings.llm_timeout)
        if not isinstance(out, dict) or not str(out.get("text", "")).strip() or not str(out.get("title", "")).strip():
            return card
        if not game_modes.fits(f"{out['title']} {out['text']}", self.mode):
            return card
        return card.model_copy(update={"title": short(out["title"], 30), "text": short(out["text"], 110)})

    async def handle(self, s: LiveSnapshot) -> list[dict]:
        self._prev_snap = self._last_snap
        self._last_snap = s
        t = s.game_time
        out: list[dict] = []
        if t < MIN_GAME_TIME or not self.mode.live:
            return out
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
            card = await self._polish(card, s)
            out.append({"type": "card", "card": card.model_dump()})
            if card.severity == "critical" and self.voice_enabled and t - self._last_voice >= self.settings.voice_cooldown:
                self._last_voice = t
                audio_b64, mime = encode_audio(await self.tts.synthesize(card.text) if self.tts else None)
                # v2.9.1: kind lets the app skip lines its local voice alerts already say.
                out.append({"type": "voice", "kind": card.kind, "text": card.text, "audio_b64": audio_b64, "mime": mime})
        return out
