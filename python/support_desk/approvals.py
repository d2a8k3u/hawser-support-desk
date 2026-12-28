from collections.abc import Mapping, Set

from hawser_agents import ApprovalAttempt, ApprovalAuthorizer

SUPERVISORS_VARIABLE = "SUPPORT_DESK_SUPERVISORS"
SUPERVISOR_LIMIT_CENTS = 5_000


def supervisors_from(environ: Mapping[str, str]) -> frozenset[str]:
    names = (name.strip() for name in environ.get(SUPERVISORS_VARIABLE, "").split(","))
    return frozenset(name for name in names if name)


def may_decide(attempt: ApprovalAttempt, supervisors: Set[str]) -> bool:
    if not attempt.approved or attempt.request.tool != "issue_refund":
        return True
    amount_cents = attempt.request.arguments["amount_cents"]
    is_within_limit = isinstance(amount_cents, int) and amount_cents <= SUPERVISOR_LIMIT_CENTS
    return is_within_limit or attempt.actor in supervisors


def approval_authorizer(supervisors: Set[str]) -> ApprovalAuthorizer:
    async def authorize(attempt: ApprovalAttempt) -> bool:
        return may_decide(attempt, supervisors)

    return authorize
