import json
from pathlib import Path

from support_desk.desk import SupportDesk


def open_desk(folder: Path) -> SupportDesk:
    state = folder / "state"
    return SupportDesk(folder / "orders.json", state / "refunds.json", state / "cancellations.json")


def write_order(folder: Path, order_id: str, status: str) -> None:
    order = {
        "id": order_id,
        "customer": "Petr Svoboda",
        "status": status,
        "items": [
            {"name": "Hario V60 dripper", "quantity": 1, "price_cents": 2490},
            {"name": "Colombia Huila 1 kg", "quantity": 1, "price_cents": 3890},
        ],
    }
    (folder / "orders.json").write_text(json.dumps([order]))


def test_refund_survives_a_restart_and_is_not_paid_twice(tmp_path: Path) -> None:
    write_order(tmp_path, "1042", "delivered")

    first = open_desk(tmp_path).refund("1042", 2490, "broken", key="t/run/3")
    restarted = open_desk(tmp_path)
    again = restarted.refund("1042", 2490, "broken", key="t/run/3")

    assert first == again == {"status": "refunded", "order_id": "1042", "amount_cents": 2490}
    assert restarted.order_summary("1042")["refundable_cents"] == 3890


def test_cancellation_survives_a_restart_and_is_not_repeated(tmp_path: Path) -> None:
    write_order(tmp_path, "1046", "paid")

    first = open_desk(tmp_path).cancel("1046", "ordered by mistake", key="t/run/3")
    restarted = open_desk(tmp_path)
    repeated_call = restarted.cancel("1046", "ordered by mistake", key="t/run/3")
    second_request = restarted.cancel("1046", "ordered by mistake", key="t/run/5")

    assert first == {"status": "cancelled", "order_id": "1046", "amount_cents": 6380}
    assert restarted.order_summary("1046")["status"] == "cancelled"
    assert repeated_call == first
    assert second_request == {
        "status": "rejected",
        "rejection": "not_cancellable",
        "order_status": "cancelled",
    }
    assert len(json.loads((tmp_path / "state" / "cancellations.json").read_text())) == 1
