import uuid

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.accounts import ensure_user
from app.auth import current_user_id
from app.deps import db_session
from app.models import MatchSummary
from app.schemas import IngestResult, MatchSummaryIn

router = APIRouter(prefix="/api/v1", tags=["matches"])



@router.post("/matches", response_model=IngestResult, status_code=status.HTTP_201_CREATED)
async def ingest_match(
    body: MatchSummaryIn,
    request: Request,
    response: Response,
    user_id: uuid.UUID = Depends(current_user_id),
    session: AsyncSession = Depends(db_session),
) -> IngestResult:
    """Store the summary of a finished game. Every signed-in user contributes, free or paid.

    The body is bounded in MatchSummaryIn (no impossible stats) and each account may send at most
    MATCH_INGEST_PER_HOUR games an hour (a real player finishes a few, a script many)."""
    redis = request.app.state.redis
    key = f"ingest:{user_id}"
    n = await redis.incr(key)
    if n == 1:
        await redis.expire(key, 3600)
    if n > request.app.state.settings.match_ingest_per_hour:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "rate_limited", headers={"Retry-After": "600"})
    await ensure_user(session, user_id, request.app.state.settings.riot_platform)
    stmt = (
        insert(MatchSummary)
        .values(user_id=user_id, **body.model_dump())
        .on_conflict_do_nothing(constraint="uq_match_user")
        .returning(MatchSummary.id)
    )
    inserted = (await session.execute(stmt)).scalar_one_or_none()
    await session.commit()
    if inserted is None:
        response.status_code = status.HTTP_200_OK
        return IngestResult(stored=False, duplicate=True)
    return IngestResult(stored=True, duplicate=False)
