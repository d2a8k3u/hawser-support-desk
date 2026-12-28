import pytest
from hawser_agents import ApprovalAttempt, PendingApproval

from support_desk.approvals import SUPERVISOR_LIMIT_CENTS, may_decide, supervisors_from


@pytest.mark.parametrize(
    ("tool", "amount_cents", "approved", "actor", "allowed"),
    [
        ("issue_refund", SUPERVISOR_LIMIT_CENTS, True, "clerk", True),
        ("issue_refund", SUPERVISOR_LIMIT_CENTS + 1, True, "clerk", False),
        ("issue_refund", SUPERVISOR_LIMIT_CENTS + 1, True, "boss", True),
        ("issue_refund", SUPERVISOR_LIMIT_CENTS + 1, False, "clerk", True),
        ("cancel_order", None, True, "clerk", True),
    ],
)
def test_only_a_supervisor_approves_a_refund_over_the_limit(
    tool: str, amount_cents: int | None, approved: bool, actor: str, allowed: bool
) -> None:
    arguments = {"order_id": "1042"} | (
        {} if amount_cents is None else {"amount_cents": amount_cents}
    )
    attempt = ApprovalAttempt(
        tenant="default",
        run_id="run",
        holder_run_id="run",
        request=PendingApproval("call-1", tool, arguments),
        approved=approved,
        actor=actor,
    )

    assert may_decide(attempt, {"boss"}) is allowed


@pytest.mark.parametrize(
    ("environ", "expected"),
    [
        ({}, set()),
        ({"SUPPORT_DESK_SUPERVISORS": ""}, set()),
        ({"SUPPORT_DESK_SUPERVISORS": "boss, lead,"}, {"boss", "lead"}),
    ],
)
def test_supervisors_are_read_from_a_comma_separated_list(
    environ: dict[str, str], expected: set[str]
) -> None:
    assert supervisors_from(environ) == expected
