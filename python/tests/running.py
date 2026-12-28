from collections.abc import AsyncIterator, Mapping
from contextlib import asynccontextmanager

from hawser_agents import Agent, McpStdio, Memory, Workflow
from opentelemetry.trace import Tracer

from support_desk.agent import build_agent
from support_desk.approvals import approval_authorizer
from support_desk.desk import SupportDesk
from support_desk.model_choice import ModelChoice
from support_desk.returns import build_return_workflow
from support_desk.run_store import open_store
from tests.scripted_model import ask_to_call

SUPERVISORS = {"boss"}


def ask_for_refund(amount_cents: int) -> str:
    return ask_to_call("issue_refund", order_id="1042", amount_cents=amount_cents, reason="damaged")


@asynccontextmanager
async def running_agent(
    desk: SupportDesk,
    model: ModelChoice,
    environ: Mapping[str, str] | None = None,
    carrier: McpStdio | None = None,
    memory: Memory | None = None,
    tracer: Tracer | None = None,
) -> AsyncIterator[Agent]:
    store = open_store(desk.state_dir / "runs.db", environ or {})
    providers = model.providers()
    authorizer = approval_authorizer(SUPERVISORS)
    agent = build_agent(desk, store, model, providers, authorizer, carrier, memory, tracer)
    try:
        yield agent
    finally:
        await agent.aclose()
        await store.close()
        await providers.aclose()


@asynccontextmanager
async def running_return_workflow(
    desk: SupportDesk, model: ModelChoice, carrier: McpStdio
) -> AsyncIterator[Workflow]:
    store = open_store(desk.state_dir / "runs.db", {})
    providers = model.providers()
    authorizer = approval_authorizer(SUPERVISORS)
    workflow = build_return_workflow(desk, store, model, providers, carrier, authorizer)
    try:
        yield workflow
    finally:
        await workflow.aclose()
        await store.close()
        await providers.aclose()
