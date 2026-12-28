from hawser_agents import Agent, ApprovalAuthorizer, Providers, ToolContext, tool
from hawser_agents.stores import Store

from support_desk.desk import SupportDesk
from support_desk.model_choice import ModelChoice

INSTRUCTIONS = """\
You are the customer support agent of Kotva Coffee, a small online coffee shop.
Look up the order before you say anything about it.
Tools work in euro cents; write amounts to the customer in euros.
Offer a refund only for a delivered order and never more than its refundable_cents.
For a damaged, missing or wrong item, refund that item's price times the affected quantity.
To refund, call issue_refund with a short reason. A person approves every refund before it is paid.
Cancel an order only if the customer asks for it and its status is paid; its full total is returned.
To cancel, call cancel_order with a short reason. A person approves every cancellation first.
If a refund or cancellation is denied, tell the customer why, politely.
State only what the tools returned; never promise how or when the money arrives.
Reply in the customer's language, in at most four sentences."""


def build_agent(
    desk: SupportDesk,
    store: Store,
    choice: ModelChoice,
    providers: Providers,
    approval_authorizer: ApprovalAuthorizer | None = None,
) -> Agent:
    @tool
    def lookup_order(order_id: str) -> dict[str, object]:
        """Look up an order: status, items, total and what can still be refunded, in euro cents."""
        return desk.order_summary(order_id)

    @tool(requires_approval=True)
    def issue_refund(
        order_id: str, amount_cents: int, reason: str, ctx: ToolContext
    ) -> dict[str, object]:
        """Refund part or all of a delivered order, in euro cents. A person approves it first."""
        return desk.refund(order_id, amount_cents, reason, key=ctx.idempotency_key)

    @tool(requires_approval=True)
    def cancel_order(order_id: str, reason: str, ctx: ToolContext) -> dict[str, object]:
        """Cancel a paid order before it ships and return its full total. A person approves it."""
        return desk.cancel(order_id, reason, key=ctx.idempotency_key)

    return Agent(
        "support-desk",
        choice.model,
        INSTRUCTIONS,
        tools=[lookup_order, issue_refund, cancel_order],
        store=store,
        models=choice.settings,
        providers=providers,
        approval_authorizer=approval_authorizer,
    )
