import asyncio

from hawser_agents import Agent, Permissions, Rule, SQLiteStore

from scenarios.common import check, chosen_model, desk_in, ledger_in, scratch_dir
from support_desk.agent import build_agent

FRONT_DESK_INSTRUCTIONS = """\
You are the front desk of Kotva Coffee, a small online coffee shop.
Answer questions about coffee, brewing and products yourself, in at most three sentences.
Hand every question about an existing order, a delivery or a refund to support-desk."""


async def main() -> None:
    state = scratch_dir()
    choice = chosen_model()
    store = SQLiteStore(state / "runs.db")
    providers = choice.providers()
    support = build_agent(desk_in(state), store, choice, providers)
    front_desk = Agent(
        "front-desk",
        choice.model,
        FRONT_DESK_INSTRUCTIONS,
        handoffs=[support],
        permissions=Permissions(allow=[Rule("handoff__support-desk")]),
        store=store,
        models=choice.settings,
        providers=providers,
    )
    try:
        advice = await front_desk.run("What grind size should I use for a V60?")
        print(advice.output)
        check(advice.status == "completed", "the front desk answers a brewing question")
        check(advice.handed_off_to == (), "a brewing question is not handed off")

        claim = await front_desk.run("Order 1045: one Brazil bag arrived split open, refund it.")
        check(claim.handed_off_to != (), f"the claim was handed off: {claim.handed_off_to}")
        check(
            claim.status == "suspended" and bool(claim.pending_approvals),
            f"the support agent stops for approval ({claim.reason or 'no error'})",
        )
        approval = claim.pending_approvals[0]
        check(approval.tool == "issue_refund", f"it asks for {dict(approval.arguments)}")

        done = await front_desk.approve(claim.run_id, approval.call_id, actor="scenario")
        print(done.output)
        check(done.status == "completed", "the run completes after approval")
        check(
            [(entry["order_id"], entry["amount_cents"]) for entry in ledger_in(state)]
            == [("1045", 2990)],
            "one bag of 1045 is refunded",
        )
    finally:
        await store.close()
        await providers.aclose()


asyncio.run(main())
