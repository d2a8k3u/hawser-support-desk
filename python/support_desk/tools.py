from hawser_agents import Tool, ToolContext, tool

from support_desk.desk import SupportDesk


def lookup_order_tool(desk: SupportDesk) -> Tool:
    @tool(redact=("/email",))
    def lookup_order(order_id: str) -> dict[str, object]:
        """Look up an order: status, items, total and what can still be refunded, in euro cents."""
        return desk.order_summary(order_id)

    return lookup_order


def issue_refund_tool(desk: SupportDesk) -> Tool:
    @tool(requires_approval=True)
    def issue_refund(
        order_id: str, amount_cents: int, reason: str, ctx: ToolContext
    ) -> dict[str, object]:
        """Refund part or all of a delivered order, in euro cents. A person approves it first."""
        return desk.refund(order_id, amount_cents, reason, key=ctx.idempotency_key)

    return issue_refund


def cancel_order_tool(desk: SupportDesk) -> Tool:
    @tool(requires_approval=True)
    def cancel_order(order_id: str, reason: str, ctx: ToolContext) -> dict[str, object]:
        """Cancel a paid order before it ships and return its full total. A person approves it."""
        return desk.cancel(order_id, reason, key=ctx.idempotency_key)

    return cancel_order


def issue_voucher_tool(desk: SupportDesk) -> Tool:
    @tool(requires_approval=True, at_most_once=True)
    def issue_voucher(order_id: str, amount_cents: int) -> dict[str, object]:
        """Issue a store-credit voucher for a late parcel, in euro cents. A person approves it."""
        return desk.issue_voucher(order_id, amount_cents)

    return issue_voucher


def quote_return_tool(desk: SupportDesk) -> Tool:
    @tool
    def quote_return(order_id: str, reason: str) -> dict[str, object]:
        """Work out whether an order can be returned and the refund it would get."""
        return desk.quote_return(order_id, reason)

    return quote_return
