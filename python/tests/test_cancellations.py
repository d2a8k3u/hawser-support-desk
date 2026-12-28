import pytest

from support_desk.cancellations import Cancellation, Cancelled, NotCancellable, cancel_order
from support_desk.refunds import LineItem, Order, OrderStatus

CANCELLATION = Cancellation("call-1", "1046", 5000, "ordered by mistake")


@pytest.mark.parametrize(
    ("status", "expected"),
    [
        ("paid", Cancelled(CANCELLATION, (CANCELLATION,))),
        ("shipped", NotCancellable("shipped")),
    ],
)
def test_only_a_paid_order_is_cancelled_and_its_full_total_returned(
    status: OrderStatus, expected: Cancelled | NotCancellable
) -> None:
    order = Order(
        id="1046",
        customer="Marek Horak",
        email="marek@example.com",
        status=status,
        items=(LineItem("Hario V60 dripper", 2, 2000), LineItem("Filters", 1, 1000)),
    )

    assert cancel_order(order, (), "call-1", "ordered by mistake") == expected
