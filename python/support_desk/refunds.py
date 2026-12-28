from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal

OrderStatus = Literal["paid", "shipped", "delivered", "cancelled"]
RefundRejection = Literal["invalid_amount", "not_delivered", "exceeds_refundable"]


@dataclass(frozen=True)
class LineItem:
    name: str
    quantity: int
    price_cents: int


@dataclass(frozen=True)
class Order:
    id: str
    customer: str
    email: str
    status: OrderStatus
    items: tuple[LineItem, ...]

    @property
    def total_cents(self) -> int:
        return sum(item.quantity * item.price_cents for item in self.items)


@dataclass(frozen=True)
class Refund:
    key: str
    order_id: str
    amount_cents: int
    reason: str


@dataclass(frozen=True)
class Issued:
    refund: Refund
    ledger: tuple[Refund, ...]


@dataclass(frozen=True)
class Rejected:
    rejection: RefundRejection
    refundable_cents: int


def refundable_cents(order: Order, ledger: Sequence[Refund]) -> int:
    if order.status != "delivered":
        return 0
    refunded = sum(refund.amount_cents for refund in ledger if refund.order_id == order.id)
    return order.total_cents - refunded


def issue_refund(
    order: Order, ledger: tuple[Refund, ...], key: str, amount_cents: int, reason: str
) -> Issued | Rejected:
    already_issued = next((refund for refund in ledger if refund.key == key), None)
    if already_issued is not None:
        return Issued(already_issued, ledger)
    rejection = _rejection(order, ledger, amount_cents)
    if rejection is not None:
        return Rejected(rejection, refundable_cents(order, ledger))
    refund = Refund(key, order.id, amount_cents, reason)
    return Issued(refund, (*ledger, refund))


def _rejection(order: Order, ledger: Sequence[Refund], amount_cents: int) -> RefundRejection | None:
    if amount_cents <= 0:
        return "invalid_amount"
    if order.status != "delivered":
        return "not_delivered"
    if amount_cents > refundable_cents(order, ledger):
        return "exceeds_refundable"
    return None
