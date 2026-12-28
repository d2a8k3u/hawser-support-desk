import pytest

from support_desk.refunds import (
    Issued,
    LineItem,
    Order,
    OrderStatus,
    Refund,
    RefundRejection,
    Rejected,
    issue_refund,
    refundable_cents,
)

TOTAL_CENTS = 5000


def order(status: OrderStatus = "delivered") -> Order:
    return Order(
        id="1042",
        customer="Petr Svoboda",
        email="petr@example.com",
        status=status,
        items=(LineItem("Hario V60 dripper", 2, 2000), LineItem("Filters", 1, 1000)),
    )


def earlier_refund(amount_cents: int) -> Refund:
    return Refund(key="earlier", order_id="1042", amount_cents=amount_cents, reason="damaged")


@pytest.mark.parametrize(
    ("status", "refunded_before", "amount_cents", "rejection"),
    [
        ("delivered", 0, TOTAL_CENTS, None),
        ("delivered", 0, TOTAL_CENTS + 1, "exceeds_refundable"),
        ("delivered", 2000, TOTAL_CENTS - 2000 + 1, "exceeds_refundable"),
        ("shipped", 0, 100, "not_delivered"),
        ("delivered", 0, 0, "invalid_amount"),
    ],
)
def test_issue_refund_applies_refund_policy(
    status: OrderStatus,
    refunded_before: int,
    amount_cents: int,
    rejection: RefundRejection | None,
) -> None:
    ledger = (earlier_refund(refunded_before),) if refunded_before else ()

    outcome = issue_refund(order(status), ledger, "call-1", amount_cents, "damaged")

    if rejection is None:
        assert outcome == Issued(
            Refund("call-1", "1042", amount_cents, "damaged"),
            (Refund("call-1", "1042", amount_cents, "damaged"),),
        )
    else:
        assert isinstance(outcome, Rejected)
        assert outcome.rejection == rejection


@pytest.mark.parametrize(
    ("status", "refunded_before", "expected_cents"),
    [("shipped", 0, 0), ("delivered", 2000, 3000)],
)
def test_refundable_cents_counts_only_delivered_orders_minus_earlier_refunds(
    status: OrderStatus, refunded_before: int, expected_cents: int
) -> None:
    assert refundable_cents(order(status), (earlier_refund(refunded_before),)) == expected_cents


def test_reissuing_the_same_call_returns_the_original_refund_without_paying_twice() -> None:
    first = issue_refund(order(), (), "call-1", TOTAL_CENTS, "damaged")
    assert isinstance(first, Issued)

    again = issue_refund(order(), first.ledger, "call-1", TOTAL_CENTS, "damaged")

    assert again == Issued(first.refund, first.ledger)
