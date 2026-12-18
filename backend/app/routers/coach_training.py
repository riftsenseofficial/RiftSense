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
from sqlalchemy.ext.asyncio import AsyncSession

from app.deps import db_session, paid_user_id, player_memory
from app.models import CoachProgress
from app.services import coach_kb
from app.services.memory import PlayerMemory

router = APIRouter(prefix="/api/v1/coach", tags=["coach-training"])

ROLE_PATTERN = r"^[A-Za-z]{2,10}$"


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
    phase: Literal["prep", "review"] = "review"


@router.post("/ask", response_model=coach_kb.Answer)
async def ask(
    body: AskIn,
    request: Request,
    session: AsyncSession = Depends(db_session),
    user_id: uuid.UUID = Depends(paid_user_id),
) -> coach_kb.Answer:
    """A player's question before or after a game -> at most three lessons -> one answer.
    The player's own previous task for those lessons is passed along when it is recorded."""
    role = _role(body.role)
    prior = _prior(await _progress(session, user_id))
    return await coach_kb.answer(getattr(request.app.state, "llm", None), body.question, role=role,
                                 phase=body.phase, prior=prior,
                                 timeout=request.app.state.settings.gemini_question_timeout)


# ---- knowledge ------------------------------------------------------------

@router.get("/knowledge/search", response_model=list[coach_kb.LessonCard])
async def knowledge_search(
    q: str = Query(min_length=2, max_length=300),
    role: str | None = Query(default=None, pattern=ROLE_PATTERN),
) -> list[coach_kb.LessonCard]:
    return [coach_kb.card(x) for x in coach_kb.search(q, _role(role))]


@router.get("/knowledge/lessons/{lesson_id}", response_model=coach_kb.LessonCard)
async def knowledge_lesson(lesson_id: str) -> coach_kb.LessonCard:
    les = coach_kb.load().by_id.get(lesson_id.upper())
    if les is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, {"detail": "lesson_not_found"})
    return coach_kb.card(les)


@router.get("/knowledge/recommend", response_model=list[coach_kb.Recommendation])
async def knowledge_recommend(
    role: str | None = Query(default=None, pattern=ROLE_PATTERN),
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
    return coach_kb.recommend(role=_role(role), categories=cats,
                              progress=_prior(await _progress(session, user_id)), limit=limit)


# ---- drills ---------------------------------------------------------------

@router.get("/drills", response_model=list[coach_kb.Drill])
async def list_drills(role: str | None = Query(default=None, pattern=ROLE_PATTERN)) -> list[coach_kb.Drill]:
    """Situations with three choices. The answer key is NOT in this response."""
    return coach_kb.drills(_role(role))


class DrillAnswerIn(BaseModel):
    choice: int = Field(ge=0, le=2)


@router.post("/drills/{drill_id}/answer", response_model=coach_kb.DrillResult)
async def answer_drill(
    drill_id: str,
    body: DrillAnswerIn,
    session: AsyncSession = Depends(db_session),
    user_id: uuid.UUID = Depends(paid_user_id),
) -> coach_kb.DrillResult:
    res = coach_kb.check_drill(drill_id.upper(), body.choice)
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


def _out(rows: list[CoachProgress]) -> list[ProgressOut]:
    by_id = coach_kb.load().by_id
    return [ProgressOut(lesson_id=r.skill, tema=by_id[r.skill].tema if r.skill in by_id else None,
                        criterion=r.criterion,
                        measure=by_id[r.skill].mjera if r.criterion == "mjera" and r.skill in by_id else None,
                        source=r.source, successes=r.successes, opportunities=r.opportunities,
                        rate=coach_kb.rate(r.successes, r.opportunities)) for r in rows]


@router.post("/training/progress", response_model=list[ProgressOut], status_code=status.HTTP_201_CREATED)
async def add_progress(
    body: ProgressIn,
    session: AsyncSession = Depends(db_session),
    user_id: uuid.UUID = Depends(paid_user_id),
) -> list[ProgressOut]:
    """Adds the result of the lesson's task (its `mjera`) for the next comparable games."""
    lid = body.lesson_id.upper()
    if lid not in coach_kb.load().by_id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, {"detail": "lesson_not_found"})
    await _add(session, user_id, skill=lid, criterion="mjera", source=body.source,
               successes=body.successes, opportunities=body.opportunities)
    return _out(await _progress(session, user_id))


@router.get("/training/progress", response_model=list[ProgressOut])
async def get_progress(
    session: AsyncSession = Depends(db_session), user_id: uuid.UUID = Depends(paid_user_id),
) -> list[ProgressOut]:
    return _out(await _progress(session, user_id))


@router.delete("/training/progress", status_code=status.HTTP_204_NO_CONTENT)
async def clear_progress(
    session: AsyncSession = Depends(db_session), user_id: uuid.UUID = Depends(paid_user_id),
) -> None:
    await session.execute(delete(CoachProgress).where(CoachProgress.user_id == user_id))
    await session.commit()
