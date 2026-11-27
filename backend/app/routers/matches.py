import uuid

from fastapi import APIRouter, Depends, HTTPException, Response, status
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth import current_user_id
from app.deps import db_session
from app.models import MatchSummary, User
from app.schemas import IngestResult, MatchSummaryIn

router = APIRouter(prefix="/api/v1", tags=["matches"])


@router.post("/matches", response_model=IngestResult, status_code=status.HTTP_201_CREATED)
async def ingest_match(
    body: MatchSummaryIn,
    response: Response,
    user_id: uuid.UUID = Depends(current_user_id),
    session: AsyncSession = Depends(db_session),
) -> IngestResult:
    """Store the summary of a finished game. Every registered user contributes, free or paid."""
    if await session.get(User, user_id) is None:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "user_not_registered")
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
