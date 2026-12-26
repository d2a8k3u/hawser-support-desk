import asyncio
import json

from hawser_agents import SQLiteStore, Workflow, agent_step, for_each

from scenarios.common import check, chosen_model, desk_in, ledger_in, scratch_dir
from support_desk.agent import build_agent

TICKETS = [
    {"message": "Order 1041: both bags arrived fine. How should I store the coffee?"},
    {"message": "Order 1042: the V60 dripper arrived cracked, please refund it."},
    {"message": "Order 1043: where is my parcel?"},
]


async def main() -> None:
    state = scratch_dir()
    choice = chosen_model()
    store = SQLiteStore(state / "runs.db")
    providers = choice.providers()
    support = build_agent(desk_in(state), store, choice, providers)
    answer_each = agent_step("answer", support, input="/item/message")
    batch = Workflow(
        "ticket-batch",
        [for_each("answers", "/input/tickets", answer_each)],
        max_concurrency=3,
        on_failure="collect",
        store=store,
    )
    try:
        result = await batch.run({"tickets": TICKETS})
        check(result.status == "suspended", "the batch waits for one approval")
        check(len(result.children) == 3, "every ticket ran as its own child run")
        waiting = [approval for child in result.children for approval in child.approvals]
        check(len(waiting) == 1, "exactly one ticket asks for a refund")

        done = await batch.approve(result.run_id, waiting[0].call_id, actor="scenario")
        check(done.status == "completed", "the batch completes after approval")
        answers = json.loads(done.output or "[]")
        for answer in answers:
            print("-", answer)
        check(len(answers) == 3 and all("ok" in a for a in answers), "all three answers are ok")
        check(
            [(entry["order_id"], entry["amount_cents"]) for entry in ledger_in(state)]
            == [("1042", 2490)],
            "only the dripper of 1042 is refunded",
        )
    finally:
        await store.close()
        await providers.aclose()


asyncio.run(main())
