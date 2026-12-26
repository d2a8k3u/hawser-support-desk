import asyncio
from collections.abc import AsyncIterator

from hawser_agents import (
    Done,
    Restart,
    RunResult,
    SQLiteStore,
    StepEnd,
    StreamEvent,
    TextDelta,
)

from scenarios.common import check, chosen_model, desk_in, scratch_dir
from support_desk.agent import build_agent

REFUND_REQUEST = "Order 1042: the V60 dripper is cracked, refund it."


async def main() -> None:
    state = scratch_dir()
    choice = chosen_model()
    store = SQLiteStore(state / "runs.db")
    providers = choice.providers()
    agent = build_agent(desk_in(state), store, choice, providers)
    try:
        text, deltas, result = await stream(agent.stream("Hi, where is my order 1043 now?"))
        check(result.status == "completed", "status question completes")
        check(deltas > 1, f"reply arrived in {deltas} pieces")
        check(text == result.output, "text after the last step end equals the run output")

        _, _, refund = await stream(agent.stream(REFUND_REQUEST))
        check(refund.status == "suspended", "streamed refund request stops for approval")
        check(
            [approval.tool for approval in refund.pending_approvals] == ["issue_refund"],
            "the pending call is issue_refund",
        )
    finally:
        await store.close()
        await providers.aclose()


async def stream(events: AsyncIterator[StreamEvent]) -> tuple[str, int, RunResult]:
    text, deltas = "", 0
    async for event in events:
        if isinstance(event, TextDelta):
            print(event.text, end="", flush=True)
            text += event.text
            deltas += 1
        elif isinstance(event, Restart | StepEnd):
            text = ""
        elif isinstance(event, Done):
            print()
            return text, deltas, event.result
    raise RuntimeError("stream ended without Done")


asyncio.run(main())
