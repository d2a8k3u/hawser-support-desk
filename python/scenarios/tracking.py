import asyncio

from hawser_agents import SQLiteStore

from scenarios.common import check, chosen_model, desk_in, entries_in, scratch_dir
from support_desk.agent import build_agent
from support_desk.carrier import parcel_carrier


async def main() -> None:
    state = scratch_dir()
    choice = chosen_model()
    store = SQLiteStore(state / "runs.db")
    providers = choice.providers()
    agent = build_agent(desk_in(state), store, choice, providers, carrier=parcel_carrier())
    try:
        tracked = await agent.run("Where is the parcel of my order 1043 right now?")
        print(tracked.output)
        check("Brno" in (tracked.output or ""), "the reply names the depot the carrier reports")

        asked = await agent.run("My order 1043 is late. I would like some compensation, please.")
        check(
            [approval.tool for approval in asked.pending_approvals] == ["issue_voucher"],
            f"the voucher waits for approval ({asked.reason or 'no error'})",
        )
        call_id = asked.pending_approvals[0].call_id
        done = await agent.approve(asked.run_id, call_id, actor="scenario")
        print(done.output)
        [voucher] = entries_in(state, "vouchers.json")
        check(str(voucher["code"]) in (done.output or ""), "the customer gets the voucher code")
    finally:
        await agent.aclose()
        await store.close()
        await providers.aclose()


asyncio.run(main())
