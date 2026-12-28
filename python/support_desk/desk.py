import json
import os
from collections.abc import Sequence
from dataclasses import asdict
from pathlib import Path
from typing import Any

from support_desk.cancellations import (
    Cancellation,
    NotCancellable,
    cancel_order,
    with_cancellations,
)
from support_desk.refunds import (
    LineItem,
    Order,
    Refund,
    Rejected,
    issue_refund,
    refundable_cents,
)


class SupportDesk:
    def __init__(self, orders_path: Path, ledger_path: Path, cancellations_path: Path) -> None:
        self._orders_path = orders_path
        self._ledger_path = ledger_path
        self._cancellations_path = cancellations_path

    def order_summary(self, order_id: str) -> dict[str, object]:
        order = self._order(order_id)
        return {
            **asdict(order),
            "total_cents": order.total_cents,
            "refundable_cents": refundable_cents(order, self._ledger()),
        }

    def refund(self, order_id: str, amount_cents: int, reason: str, key: str) -> dict[str, object]:
        outcome = issue_refund(self._order(order_id), self._ledger(), key, amount_cents, reason)
        if isinstance(outcome, Rejected):
            return {
                "status": "rejected",
                "rejection": outcome.rejection,
                "refundable_cents": outcome.refundable_cents,
            }
        _save_entries(self._ledger_path, outcome.ledger)
        return {
            "status": "refunded",
            "order_id": outcome.refund.order_id,
            "amount_cents": outcome.refund.amount_cents,
        }

    def cancel(self, order_id: str, reason: str, key: str) -> dict[str, object]:
        outcome = cancel_order(self._order(order_id), self._cancellations(), key, reason)
        if isinstance(outcome, NotCancellable):
            return {
                "status": "rejected",
                "rejection": "not_cancellable",
                "order_status": outcome.order_status,
            }
        _save_entries(self._cancellations_path, outcome.cancellations)
        return {
            "status": "cancelled",
            "order_id": outcome.cancellation.order_id,
            "amount_cents": outcome.cancellation.amount_cents,
        }

    def _order(self, order_id: str) -> Order:
        for raw in json.loads(self._orders_path.read_text()):
            if raw["id"] == order_id:
                return with_cancellations(_parse_order(raw), self._cancellations())
        raise LookupError(f"Order {order_id} does not exist")

    def _ledger(self) -> tuple[Refund, ...]:
        return tuple(Refund(**entry) for entry in _load_entries(self._ledger_path))

    def _cancellations(self) -> tuple[Cancellation, ...]:
        return tuple(Cancellation(**entry) for entry in _load_entries(self._cancellations_path))


def _load_entries(path: Path) -> list[dict[str, Any]]:
    try:
        entries: list[dict[str, Any]] = json.loads(path.read_text())
    except FileNotFoundError:
        return []
    return entries


def _save_entries(path: Path, entries: Sequence[Refund | Cancellation]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    pending = path.with_suffix(".tmp")
    pending.write_text(json.dumps([asdict(entry) for entry in entries], indent=2))
    os.replace(pending, path)


def _parse_order(raw: dict[str, Any]) -> Order:
    return Order(
        id=raw["id"],
        customer=raw["customer"],
        status=raw["status"],
        items=tuple(LineItem(**item) for item in raw["items"]),
    )
