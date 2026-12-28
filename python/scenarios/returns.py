import asyncio
import json

from hawser_agents import SQLiteStore

from scenarios.common import check, chosen_model, desk_in, ledger_in, scratch_dir
from support_desk.carrier import parcel_carrier
from support_desk.returns import build_return_workflow, return_request


async def main() -> None:
    state = scratch_dir()
    choice = chosen_model()
    store = SQLiteStore(state / "runs.db")
    providers = choice.providers()
    workflow = build_return_workflow(desk_in(state), store, choice, providers, parcel_carrier())
    try:
        refused = await workflow.run(return_request("1043", "I changed my mind"))
        print(json.loads(refused.output or '""'))
        check(refused.status == "completed", "a parcel still on its way is answered right away")
        check(ledger_in(state) == [], "and nothing is refunded")

        asked = await workflow.run(return_request("1041", "I ordered the wrong coffee"))
        check(
            [approval.tool for approval in asked.pending_approvals] == ["issue_refund"],
            f"a delivered order waits for approval ({asked.reason or 'no error'})",
        )
        call_id = asked.pending_approvals[0].call_id
        done = await workflow.approve(asked.run_id, call_id, actor="scenario")
        print(json.loads(done.output or '""'))
        check(done.status == "completed", "the customer gets a reply after approval")
        check(
            [(entry["order_id"], entry["amount_cents"]) for entry in ledger_in(state)]
            == [("1041", 2980)],
            "the whole order 1041 is refunded",
        )
    finally:
        await workflow.aclose()
        await store.close()
        await providers.aclose()


asyncio.run(main())
