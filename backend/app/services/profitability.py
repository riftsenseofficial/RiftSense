"""The profitability calculator: one month, plain arithmetic, no built-in price, tax or fee.

Every amount is in one currency of the caller's choice. Costs that were computed in USD are converted by
the caller with a rate that is an input too. Rates are fractions: 0.21 = 21 %."""

from __future__ import annotations

from decimal import ROUND_CEILING, ROUND_HALF_UP, Decimal

from pydantic import BaseModel, ConfigDict, Field, model_validator

CENT = Decimal("0.01")
Money = Field(default=Decimal(0), ge=0, le=10**12)


class PlayerCost(BaseModel):
    """Average cost of one player in one month."""

    model_config = ConfigDict(extra="forbid")
    ai: Decimal = Money
    gpu: Decimal = Money
    storage: Decimal = Money

    @property
    def total(self) -> Decimal:
        return self.ai + self.gpu + self.storage


class CalculatorIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    currency: str = Field(default="EUR", pattern=r"^[A-Z]{3}$")
    free_users: int = Field(ge=0, le=10**10)
    # Exactly one of the two. conversion_rate = paid / (free + paid).
    paid_users: int | None = Field(default=None, ge=0, le=10**10)
    conversion_rate: Decimal | None = Field(default=None, ge=0, lt=1)
    average_price: Decimal = Field(ge=0, le=10**6)
    price_includes_sales_tax: bool = True
    sales_tax_rate: Decimal = Field(ge=0, le=1)  # VAT / PDV, the average over the buyers' countries
    fee_rate: Decimal = Field(ge=0, lt=1)  # of what the customer pays
    fee_fixed: Decimal = Field(ge=0, le=10**6)  # per payment
    income_tax_rate: Decimal = Field(ge=0, lt=1)  # on a positive result
    infrastructure: Decimal = Field(ge=0, le=10**12)  # servers, database, tools: per month, whatever the number of players
    paid_player: PlayerCost = PlayerCost()
    free_player: PlayerCost = PlayerCost()

    @model_validator(mode="after")
    def _one_way(self):
        if (self.paid_users is None) == (self.conversion_rate is None):
            raise ValueError("give paid_users or conversion_rate, not both")
        return self


def calculate(x: CalculatorIn) -> dict:
    if x.paid_users is not None:
        paid = x.paid_users
    else:
        paid = int((x.free_users * x.conversion_rate / (1 - x.conversion_rate)).to_integral_value(ROUND_HALF_UP))
    everyone = x.free_users + paid
    # What one customer pays, and what is left of it.
    gross = x.average_price if x.price_includes_sales_tax else x.average_price * (1 + x.sales_tax_rate)
    net = gross / (1 + x.sales_tax_rate)
    fee = gross * x.fee_rate + x.fee_fixed if gross else Decimal(0)
    contribution = net - fee - x.paid_player.total
    free_cost = x.free_users * x.free_player.total
    before_tax = paid * contribution - free_cost - x.infrastructure
    tax = max(Decimal(0), before_tax) * x.income_tax_rate
    fixed = free_cost + x.infrastructure
    even = None if fixed and contribution <= 0 else 0 if not fixed else int((fixed / contribution).to_integral_value(ROUND_CEILING))
    m = lambda v: format(v.quantize(CENT, ROUND_HALF_UP), "f")  # noqa: E731
    cost = lambda part: m(paid * getattr(x.paid_player, part) + x.free_users * getattr(x.free_player, part))  # noqa: E731
    revenue = paid * net
    return {
        "currency": x.currency,
        "paid_users": paid,
        "conversion_rate": format((Decimal(paid) / everyone).quantize(Decimal("0.0001")), "f") if everyone else None,
        "customers_pay": m(paid * gross),
        "sales_tax": m(paid * (gross - net)),
        "revenue": m(revenue),
        "payment_fees": m(paid * fee),
        "ai": cost("ai"), "gpu": cost("gpu"), "storage": cost("storage"),
        "infrastructure": m(x.infrastructure),
        "result_before_tax": m(before_tax),
        "income_tax": m(tax),
        "result": m(before_tax - tax),
        "margin": format(((before_tax - tax) / revenue).quantize(Decimal("0.0001")), "f") if revenue else None,
        "contribution_per_paid_user": m(contribution),
        # With the free players and the infrastructure as they are. null = no number of customers is enough.
        "break_even_paid_users": even,
    }
