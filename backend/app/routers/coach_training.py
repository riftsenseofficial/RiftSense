"""LoL Coach v1 routes: ask the coach, search the knowledge base, recommendations, decision drills,
progress. All under /api/v1/coach, so PaywallMiddleware applies (every paid package).

Prep and post-game only. The in-game coach (WebSocket /coach/live) does not use these lessons:
Riot does not allow advice that decides for the player during live gameplay.
"""

from __future__ import annotations

import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.cache import keep, peek
from app.deps import db_session, paid_user_id, player_memory, redis_client
from app.models import CoachProgress
from app.services import coach_kb, game_modes
from app.services.allowance import player_llm
from app.services.memory import PlayerMemory

router = APIRouter(prefix="/api/v1/coach", tags=["coach-training"])

ROLE_PATTERN = r"^[A-Za-z]{2,10}$"
LANG_PATTERN = r"^[A-Za-z_-]{2,16}$"
CONVERSATION_TTL = 2 * 3600  # a coaching conversation is kept for two hours after its last turn


def _lang(request: Request, lang: str | None) -> str:
    """The app's selected language. An explicit `lang` ("sr" | "en", as the app sends it to /tts, or a
    locale such as "en-CA", "en_AU", "sr-Latn") wins; then the first supported Accept-Language tag;
    then "sr", the app's default."""
    chosen = coach_kb.resolve_lang(lang)
    if chosen:
        return chosen
    for part in request.headers.get("accept-language", "").split(","):
        found = coach_kb.resolve_lang(part.split(";")[0])
        if found:
            return found
    return "sr"


def _conv_key(user_id: uuid.UUID, conv_id: str) -> str:
    return f"coach:conv:{user_id}:{conv_id}"


def _role(role: str | None) -> str | None:
    """App role (TOP, JUNGLE, ...) or a package alias (jg, adc, sup, ...); 422 if unknown."""
    if role is None or not role.strip():
        return None
    r = coach_kb.to_role(role)
    if r not in coach_kb.APP_ROLE:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, {"detail": "unknown_role", "role": role})
    return r


async def _progress(session: AsyncSession, user_id: uuid.UUID) -> list[CoachProgress]:
    rows = await session.execute(select(CoachProgress).where(CoachProgress.user_id == user_id)
                                 .order_by(CoachProgress.skill, CoachProgress.source))
    return list(rows.scalars())


def _prior(rows: list[CoachProgress]) -> list[coach_kb.PriorTask]:
    return [coach_kb.PriorTask(lesson_id=r.skill, source=r.source, successes=r.successes,
                               opportunities=r.opportunities, rate=coach_kb.rate(r.successes, r.opportunities))
            for r in rows if r.criterion == "mjera"]


# ---- ask ------------------------------------------------------------------

class AskIn(BaseModel):
    question: str = Field(min_length=2, max_length=600)
    role: str | None = Field(default=None, pattern=ROLE_PATTERN)
    phase: Literal["prep", "review"] | None = None  # default "review"; a follow-up keeps the conversation's
    lang: str | None = Field(default=None, pattern=LANG_PATTERN)  # app language; a follow-up keeps the conversation's
    conversation_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{32}$")  # follow-up to an earlier answer
    # Game mode the question is about (services.game_modes id, or the lobby queue id). The knowledge
    # base is Summoner's Rift only: for other modes the Coach says so instead of giving Rift advice.
    mode: str | None = Field(default=None, pattern=r"^[a-z_]{3,20}$")
    queue_id: int | None = Field(default=None, ge=0, le=100000)


@router.post("/ask", response_model=coach_kb.Answer)
async def ask(
    body: AskIn,
    request: Request,
    session: AsyncSession = Depends(db_session),
    redis: Redis = Depends(redis_client),
    user_id: uuid.UUID = Depends(paid_user_id),
) -> coach_kb.Answer:
    """A player's question before or after a game -> at most three lessons -> one answer in the app's
    language. Send the returned `conversation_id` with a follow-up: the original question and the
    earlier turns stay in context. The player's own previous task for those lessons is passed along
    when it is recorded."""
    conv = None
    if body.conversation_id:
        raw = await peek(redis, _conv_key(user_id, body.conversation_id))
        if raw is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, {"detail": "conversation_not_found"})
        conv = coach_kb.Conversation.model_validate_json(raw)
    role = _role(body.role) if body.role else (conv.role if conv else None)
    phase = body.phase or (conv.phase if conv else "review")
    lang = _lang(request, body.lang) if (body.lang or not conv) else conv.lang
    if conv is None:
        conv = coach_kb.Conversation(id=uuid.uuid4().hex, question=body.question, role=role, phase=phase, lang=lang)
        follow_up = None
    else:
        follow_up = conv
    gm = (game_modes.detect(queue_id=body.queue_id) if body.queue_id is not None else None) \
        or game_modes.get(body.mode) or game_modes.SUMMONERS_RIFT
    if not gm.is_rift:
        return coach_kb.other_mode_answer(gm, role=role, phase=phase, lang=lang)
    prior = _prior(await _progress(session, user_id))
    res = await coach_kb.answer(player_llm(request.app.state, request.state.subscription_tier, user_id, "lesson_question"), body.question, role=role, phase=phase,
                                lang=lang, prior=prior, conversation=follow_up,
                                timeout=request.app.state.settings.gemini_question_timeout)
    conv = coach_kb.remember(conv.model_copy(update={"role": role, "phase": phase, "lang": lang}), body.question, res)
    await keep(redis, _conv_key(user_id, conv.id), conv.model_dump_json(), CONVERSATION_TTL)
    return res.model_copy(update={"conversation_id": conv.id})


# ---- knowledge ------------------------------------------------------------

@router.get("/knowledge/search", response_model=list[coach_kb.LessonCard])
async def knowledge_search(
    request: Request,
    q: str = Query(min_length=2, max_length=300),
    role: str | None = Query(default=None, pattern=ROLE_PATTERN),
    lang: str | None = Query(default=None, pattern=LANG_PATTERN),
) -> list[coach_kb.LessonCard]:
    """Search works for questions in BCS and English alike; `lang` only picks the text returned."""
    return [coach_kb.card(x, _lang(request, lang)) for x in coach_kb.search(q, _role(role))]


@router.get("/knowledge/lessons/{lesson_id}", response_model=coach_kb.LessonCard)
async def knowledge_lesson(
    lesson_id: str, request: Request, lang: str | None = Query(default=None, pattern=LANG_PATTERN),
) -> coach_kb.LessonCard:
    les = coach_kb.load().by_id.get(lesson_id.upper())
    if les is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, {"detail": "lesson_not_found"})
    return coach_kb.card(les, _lang(request, lang))


@router.get("/knowledge/recommend", response_model=list[coach_kb.Recommendation])
async def knowledge_recommend(
    request: Request,
    role: str | None = Query(default=None, pattern=ROLE_PATTERN),
    lang: str | None = Query(default=None, pattern=LANG_PATTERN),
    limit: int = Query(default=3, ge=1, le=5),
    session: AsyncSession = Depends(db_session),
    user_id: uuid.UUID = Depends(paid_user_id),
    memory: PlayerMemory = Depends(player_memory),
) -> list[coach_kb.Recommendation]:
    """Personal picks: the player's most frequent post-game mistake categories (Coach memory),
    minus lessons they already do well according to their own recorded progress."""
    recent = await memory.recent(limit=50)
    counts: dict[str, int] = {}
    for m in recent:
        counts[m.category] = counts.get(m.category, 0) + 1
    cats = sorted(counts, key=lambda c: -counts[c])
    return coach_kb.recommend(role=_role(role), categories=cats, lang=_lang(request, lang),
                              progress=_prior(await _progress(session, user_id)), limit=limit)


# ---- drills ---------------------------------------------------------------

@router.get("/drills", response_model=list[coach_kb.Drill])
async def list_drills(
    request: Request,
    role: str | None = Query(default=None, pattern=ROLE_PATTERN),
    lang: str | None = Query(default=None, pattern=LANG_PATTERN),
) -> list[coach_kb.Drill]:
    """Situations with three choices. The answer key is NOT in this response."""
    return coach_kb.drills(_role(role), lang=_lang(request, lang))


class DrillAnswerIn(BaseModel):
    choice: int = Field(ge=0, le=2)
    lang: str | None = Field(default=None, pattern=LANG_PATTERN)


@router.post("/drills/{drill_id}/answer", response_model=coach_kb.DrillResult)
async def answer_drill(
    drill_id: str,
    body: DrillAnswerIn,
    request: Request,
    session: AsyncSession = Depends(db_session),
    user_id: uuid.UUID = Depends(paid_user_id),
) -> coach_kb.DrillResult:
    res = coach_kb.check_drill(drill_id.upper(), body.choice, lang=_lang(request, body.lang))
    if res is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, {"detail": "drill_not_found"})
    await _add(session, user_id, skill=res.lesson.id, criterion="quiz", source="quiz",
               successes=int(res.correct), opportunities=1)
    return res


# ---- progress -------------------------------------------------------------

class ProgressIn(BaseModel):
    lesson_id: str = Field(min_length=5, max_length=16)
    successes: int = Field(ge=0, le=100)
    opportunities: int = Field(ge=0, le=100)  # 0 = "bez prilike"
    source: Literal["self_report", "review"] = "self_report"
    lang: str | None = Field(default=None, pattern=LANG_PATTERN)

    @model_validator(mode="after")
    def _not_more_than_chances(self):
        if self.successes > self.opportunities:
            raise ValueError("successes > opportunities")
        return self


class ProgressOut(BaseModel):
    lesson_id: str
    tema: str | None
    criterion: str  # mjera | quiz
    measure: str | None  # the lesson's measure, for criterion "mjera"
    source: str
    successes: int
    opportunities: int
    rate: float | None  # None = no opportunity yet


async def _add(session: AsyncSession, user_id: uuid.UUID, *, skill: str, criterion: str, source: str,
               successes: int, opportunities: int) -> None:
    stmt = insert(CoachProgress).values(user_id=user_id, skill=skill, criterion=criterion, source=source,
                                        successes=successes, opportunities=opportunities)
    stmt = stmt.on_conflict_do_update(
        constraint="uq_coach_progress",
        set_={"successes": CoachProgress.successes + successes,
              "opportunities": CoachProgress.opportunities + opportunities},
    )
    await session.execute(stmt)
    await session.commit()


def _out(rows: list[CoachProgress], lang: str = "sr") -> list[ProgressOut]:
    by_id = coach_kb.load().by_id
    txt = {k: les.text(lang) for k, les in by_id.items()}
    return [ProgressOut(lesson_id=r.skill, tema=txt[r.skill].tema if r.skill in txt else None,
                        criterion=r.criterion,
                        measure=txt[r.skill].mjera if r.criterion == "mjera" and r.skill in txt else None,
                        source=r.source, successes=r.successes, opportunities=r.opportunities,
                        rate=coach_kb.rate(r.successes, r.opportunities)) for r in rows]


@router.post("/training/progress", response_model=list[ProgressOut], status_code=status.HTTP_201_CREATED)
async def add_progress(
    body: ProgressIn,
    request: Request,
    session: AsyncSession = Depends(db_session),
    user_id: uuid.UUID = Depends(paid_user_id),
) -> list[ProgressOut]:
    """Adds the result of the lesson's task (its `mjera`) for the next comparable games."""
    lid = body.lesson_id.upper()
    if lid not in coach_kb.load().by_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, {"detail": "lesson_not_found"})
    await _add(session, user_id, skill=lid, criterion="mjera", source=body.source,
               successes=body.successes, opportunities=body.opportunities)
    return _out(await _progress(session, user_id), _lang(request, body.lang))


@router.get("/training/progress", response_model=list[ProgressOut])
async def get_progress(
    request: Request,
    lang: str | None = Query(default=None, pattern=LANG_PATTERN),
    session: AsyncSession = Depends(db_session), user_id: uuid.UUID = Depends(paid_user_id),
) -> list[ProgressOut]:
    return _out(await _progress(session, user_id), _lang(request, lang))


@router.delete("/training/progress", status_code=status.HTTP_204_NO_CONTENT)
async def clear_progress(
    session: AsyncSession = Depends(db_session), user_id: uuid.UUID = Depends(paid_user_id),
) -> None:
    await session.execute(delete(CoachProgress).where(CoachProgress.user_id == user_id))
    await session.commit()
