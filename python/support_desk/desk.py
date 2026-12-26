import json
import os
from dataclasses import asdict
from pathlib import Path
from typing import Any

from support_desk.refunds import (
    LineItem,
    Order,
    Refund,
    Rejected,
    issue_refund,
    refundable_cents,
)


class SupportDesk:
    def __init__(self, orders_path: Path, ledger_path: Path) -> None:
        self._orders_path = orders_path
        self._ledger_path = ledger_path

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
        self._save_ledger(outcome.ledger)
        return {
            "status": "refunded",
            "order_id": outcome.refund.order_id,
            "amount_cents": outcome.refund.amount_cents,
        }

    def _order(self, order_id: str) -> Order:
        for raw in json.loads(self._orders_path.read_text()):
            if raw["id"] == order_id:
                return _parse_order(raw)
        raise LookupError(f"Order {order_id} does not exist")

    def _ledger(self) -> tuple[Refund, ...]:
        try:
            entries = json.loads(self._ledger_path.read_text())
        except FileNotFoundError:
            return ()
        return tuple(Refund(**entry) for entry in entries)

    def _save_ledger(self, ledger: tuple[Refund, ...]) -> None:
        self._ledger_path.parent.mkdir(parents=True, exist_ok=True)
        pending = self._ledger_path.with_suffix(".tmp")
        pending.write_text(json.dumps([asdict(refund) for refund in ledger], indent=2))
        os.replace(pending, self._ledger_path)


def _parse_order(raw: dict[str, Any]) -> Order:
    return Order(
        id=raw["id"],
        customer=raw["customer"],
        status=raw["status"],
        items=tuple(LineItem(**item) for item in raw["items"]),
    )
