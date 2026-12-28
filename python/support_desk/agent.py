from hawser_agents import (
    Agent,
    ApprovalAuthorizer,
    McpStdio,
    Memory,
    Permissions,
    Providers,
    Rule,
)
from hawser_agents.stores import Store
from opentelemetry.trace import Tracer

from support_desk.carrier import TRACK_PARCEL
from support_desk.desk import SupportDesk
from support_desk.model_choice import ModelChoice
from support_desk.tools import (
    cancel_order_tool,
    issue_refund_tool,
    issue_voucher_tool,
    lookup_order_tool,
)

INSTRUCTIONS = """\
You are the customer support agent of Kotva Coffee, a small online coffee shop.
Look up the order before you say anything about it.
If you have a parcel tracking tool, track the parcel of a shipped order before you say where it is.
Tools work in euro cents; write amounts to the customer in euros.
Offer a refund only for a delivered order and never more than its refundable_cents.
For a damaged, missing or wrong item, refund that item's price times the affected quantity.
To refund, call issue_refund with a short reason. A person approves every refund before it is paid.
Cancel an order only if the customer asks for it and its status is paid; its full total is returned.
To cancel, call cancel_order with a short reason. A person approves every cancellation first.
If a parcel is delayed and the customer wants compensation, call issue_voucher once for 500 cents.
A person approves every voucher first. Give the customer the voucher code the tool returns.
If the voucher call was interrupted, do not repeat it; say that a colleague will check it.
If a refund, cancellation or voucher is denied, tell the customer why, politely.
Ask the barista about brewing, grinding or storing coffee instead of answering yourself.
If you have memory tools, search them for the customer's preferences before you answer about coffee,
and save a preference the customer tells you. Never save order details, contacts or payment data.
State only what the tools returned; never promise how or when the money arrives.
Reply in the language the customer wrote in, whatever their name, in at most four sentences."""

BARISTA_INSTRUCTIONS = """\
You are the barista of Kotva Coffee, a small online coffee shop.
Answer one question about brewing, grinding or storing coffee, in at most two sentences."""

PERMISSIONS = Permissions(
    allow=[
        Rule("lookup_order"),
        Rule("issue_refund"),
        Rule("cancel_order"),
        Rule("issue_voucher"),
        Rule("barista"),
        Rule(TRACK_PARCEL),
        Rule("memory_search"),
        Rule("memory_write"),
    ]
)


def build_agent(
    desk: SupportDesk,
    store: Store,
    choice: ModelChoice,
    providers: Providers,
    approval_authorizer: ApprovalAuthorizer | None = None,
    carrier: McpStdio | None = None,
    memory: Memory | None = None,
    tracer: Tracer | None = None,
) -> Agent:
    barista = Agent(
        "barista",
        choice.model,
        BARISTA_INSTRUCTIONS,
        models=choice.settings,
        providers=providers,
        tracer=tracer,
    )
    return Agent(
        "support-desk",
        choice.model,
        INSTRUCTIONS,
        tools=[
            lookup_order_tool(desk),
            issue_refund_tool(desk),
            cancel_order_tool(desk),
            issue_voucher_tool(desk),
            barista.as_tool(description="Ask one question about brewing, grinding or storing."),
        ],
        mcp=[carrier] if carrier else [],
        permissions=PERMISSIONS,
        store=store,
        models=choice.settings,
        providers=providers,
        approval_authorizer=approval_authorizer,
        memory=memory,
        tracer=tracer,
    )
