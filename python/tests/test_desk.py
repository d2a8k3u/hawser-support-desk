import json
from pathlib import Path

from support_desk.desk import SupportDesk


def test_refund_survives_a_restart_and_is_not_paid_twice(tmp_path: Path) -> None:
    orders_path = tmp_path / "orders.json"
    orders_path.write_text(
        json.dumps(
            [
                {
                    "id": "1042",
                    "customer": "Petr Svoboda",
                    "status": "delivered",
                    "items": [
                        {"name": "Hario V60 dripper", "quantity": 1, "price_cents": 2490},
                        {"name": "Colombia Huila 1 kg", "quantity": 1, "price_cents": 3890},
                    ],
                }
            ]
        )
    )
    ledger_path = tmp_path / "state" / "refunds.json"

    first = SupportDesk(orders_path, ledger_path).refund("1042", 2490, "broken", key="t/run/3")
    restarted = SupportDesk(orders_path, ledger_path)
    again = restarted.refund("1042", 2490, "broken", key="t/run/3")

    assert first == again == {"status": "refunded", "order_id": "1042", "amount_cents": 2490}
    assert restarted.order_summary("1042")["refundable_cents"] == 3890
