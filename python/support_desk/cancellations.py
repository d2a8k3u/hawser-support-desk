from collections.abc import Sequence
from dataclasses import dataclass, replace

from support_desk.refunds import Order, OrderStatus


@dataclass(frozen=True)
class Cancellation:
    key: str
    order_id: str
    amount_cents: int
    reason: str


@dataclass(frozen=True)
class Cancelled:
    cancellation: Cancellation
    cancellations: tuple[Cancellation, ...]


@dataclass(frozen=True)
class NotCancellable:
    order_status: OrderStatus


def with_cancellations(order: Order, cancellations: Sequence[Cancellation]) -> Order:
    if any(cancellation.order_id == order.id for cancellation in cancellations):
        return replace(order, status="cancelled")
    return order


def cancel_order(
    order: Order, cancellations: tuple[Cancellation, ...], key: str, reason: str
) -> Cancelled | NotCancellable:
    already_made = next((made for made in cancellations if made.key == key), None)
    if already_made is not None:
        return Cancelled(already_made, cancellations)
    if order.status != "paid":
        return NotCancellable(order.status)
    cancellation = Cancellation(key, order.id, order.total_cents, reason)
    return Cancelled(cancellation, (*cancellations, cancellation))
