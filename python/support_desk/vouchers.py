from dataclasses import dataclass
from typing import Literal

VOUCHER_LIMIT_CENTS = 1_000

VoucherRejection = Literal["invalid_amount", "exceeds_limit"]


@dataclass(frozen=True)
class Voucher:
    code: str
    order_id: str
    amount_cents: int


def voucher_rejection(amount_cents: int) -> VoucherRejection | None:
    if amount_cents <= 0:
        return "invalid_amount"
    if amount_cents > VOUCHER_LIMIT_CENTS:
        return "exceeds_limit"
    return None
