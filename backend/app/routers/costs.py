"""Costs and profitability (docs/AI_COST_MODEL.md). Only for a person with the admin key.

  GET  /api/v1/admin/costs?month=2026-12   units, prices and cost of one month
  GET  /api/v1/admin/prices                every price ever entered, with source and dates
  POST /api/v1/admin/prices                enter a price (rows are only added)
  POST /api/v1/admin/profitability         the calculator; nothing is stored
  GET  /admin/costs                        the page (empty until the key is typed in)
"""

from __future__ import annotations

from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from pydantic import BaseModel, ConfigDict, Field

from app.auth import require_admin
from app.routers.gamedata import PAGE_HEADERS, STATIC
from app.services.ledger import METERS, today
from app.services.prices import PriceBook, PriceIn, cost_report
from app.services.profitability import CalculatorIn, calculate
from app.services.voice import month_of

router = APIRouter(tags=["costs"])
admin = APIRouter(prefix="/api/v1/admin", dependencies=[Depends(require_admin)])


@admin.get("/costs")
async def costs(request: Request, month: str | None = Query(default=None, pattern=r"^20\d{2}-(0[1-9]|1[0-2])$")) -> dict:
    st = request.app.state
    await st.prices.load()
    return await cost_report(st.ledger, st.prices, month or month_of())


def _prices(book: PriceBook) -> dict:
    return {"meters": [{"id": k, "name": m.name, "unit": m.unit, "kind": m.kind} for k, m in METERS.items()], "prices": [p.out() for p in [*book.table, *book.fixed]]}


@admin.get("/prices")
async def prices(request: Request) -> dict:
    await request.app.state.prices.load()
    return _prices(request.app.state.prices)


@admin.post("/prices", status_code=status.HTTP_201_CREATED)
async def add_price(body: PriceIn, request: Request) -> dict:
    st = request.app.state
    await st.prices.add(body)
    st.prices.apply(st.llm, st.voice)
    return _prices(st.prices)


class Use(BaseModel):
    """Average use of one player in one month, in the units of the meter."""

    model_config = ConfigDict(extra="forbid")
    meter: str
    item: str = Field(min_length=1, max_length=120)
    quantity: Decimal = Field(ge=0, le=10**15)


class ProfitabilityIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    inputs: CalculatorIn
    # Optional: use is priced with the price table and added to the AI cost of a player.
    paid_player_use: list[Use] = Field(default=[], max_length=50)
    free_player_use: list[Use] = Field(default=[], max_length=50)
    # What one USD is worth in the currency of the inputs. Needed only for the use above.
    usd_rate: Decimal | None = Field(default=None, gt=0, le=10**6)


@admin.post("/profitability")
async def profitability(body: ProfitabilityIn, request: Request) -> dict:
    book: PriceBook = request.app.state.prices
    await book.load()
    x, used = body.inputs, []
    if (body.paid_player_use or body.free_player_use) and body.usd_rate is None and x.currency != "USD":
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "usd_rate_needed")
    extra = {}
    for who, uses in (("paid_player", body.paid_player_use), ("free_player", body.free_player_use)):
        total = Decimal(0)
        for u in uses:
            price = book.find(u.meter, u.item, today())
            if price is None:
                raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, {"detail": "no_price", "meter": u.meter, "item": u.item})
            total += price.usd * u.quantity / price.per
            used.append({"player": who, "quantity": str(u.quantity), "price": price.out()})
        costs_ = getattr(x, who)
        extra[who] = costs_.model_copy(update={"ai": costs_.ai + total * (body.usd_rate or 1)})
    return {**calculate(x.model_copy(update=extra)), "prices_used": used}


router.include_router(admin)


@router.get("/admin/costs", include_in_schema=False)
async def page() -> Response:
    return Response((STATIC / "costs.html").read_bytes(), media_type="text/html; charset=utf-8", headers=PAGE_HEADERS)


@router.get("/admin/costs.js", include_in_schema=False)
async def script() -> Response:
    return Response((STATIC / "costs.js").read_bytes(), media_type="text/javascript; charset=utf-8", headers=PAGE_HEADERS)


@router.get("/admin/costs.css", include_in_schema=False)
async def style() -> Response:
    return Response((STATIC / "costs.css").read_bytes(), media_type="text/css; charset=utf-8", headers=PAGE_HEADERS)
