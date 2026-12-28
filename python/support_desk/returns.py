from hawser_agents import (
    Agent,
    ApprovalAuthorizer,
    McpStdio,
    Permissions,
    Providers,
    Rule,
    Workflow,
    agent_step,
    branch,
    case,
    parallel,
    tool_step,
)
from hawser_agents.stores import Store

from support_desk.carrier import TRACK_PARCEL
from support_desk.desk import SupportDesk
from support_desk.model_choice import ModelChoice
from support_desk.tools import issue_refund_tool, quote_return_tool

REPLY_INSTRUCTIONS = """\
You write to a customer of Kotva Coffee, a small online coffee shop, who asked to return an order.
You get JSON: quote says whether the order could be returned, parcel where it is,
and refund, if present, what happened to the refund.
Without a refund, explain that only a delivered order that is not fully refunded can be returned.
Amounts are in euro cents; write them in euros.
State only what the JSON says, in at most three sentences."""

IS_ELIGIBLE = {
    "type": "object",
    "properties": {"eligible": {"enum": [True]}},
    "required": ["eligible"],
}


def return_request(order_id: str, reason: str) -> dict[str, dict[str, str]]:
    return {
        "request": {"order_id": order_id, "reason": reason},
        "parcel": {"order_id": order_id},
    }


def build_return_workflow(
    desk: SupportDesk,
    store: Store,
    choice: ModelChoice,
    providers: Providers,
    carrier: McpStdio,
    approval_authorizer: ApprovalAuthorizer | None = None,
) -> Workflow:
    writer = Agent(
        "return-writer",
        choice.model,
        REPLY_INSTRUCTIONS,
        models=choice.settings,
        providers=providers,
    )
    quote = tool_step("quote", quote_return_tool(desk), input="/input/request")
    parcel = tool_step("parcel", TRACK_PARCEL, input="/input/parcel")
    refund = tool_step("refund", issue_refund_tool(desk), input="/steps/quote/refund")
    return Workflow(
        "return",
        [
            parallel("checks", [quote, parcel]),
            branch("decision", [case(IS_ELIGIBLE, [refund], at="/steps/quote")]),
            agent_step("reply", writer, input="/steps"),
        ],
        permissions=Permissions(
            allow=[Rule("quote_return"), Rule("issue_refund"), Rule(TRACK_PARCEL)]
        ),
        store=store,
        mcp=[carrier],
        approval_authorizer=approval_authorizer,
    )
