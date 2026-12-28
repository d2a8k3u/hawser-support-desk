import asyncio
import os
import subprocess
import sys
import time
from pathlib import Path

from hawser_agents import RunResult, SQLiteStore

from scenarios.common import check, chosen_model, ledger_in, scratch_dir
from support_desk.agent import build_agent
from support_desk.cli import ORDERS_PATH
from support_desk.desk import SupportDesk
from support_desk.model_choice import choose_model

HOLD_AFTER_REFUND_S = 60
WAIT_FOR_REFUND_S = 120
REFUND_REQUEST = "Order 1042: the V60 dripper is cracked, refund it."


class CountingDesk(SupportDesk):
    def __init__(self, state: Path, hold_after_refund: bool) -> None:
        super().__init__(ORDERS_PATH, state / "refunds.json", state / "cancellations.json")
        self._calls = state / "issue_refund.calls"
        self._hold_after_refund = hold_after_refund

    def refund(self, order_id: str, amount_cents: int, reason: str, key: str) -> dict[str, object]:
        outcome = super().refund(order_id, amount_cents, reason, key)
        with self._calls.open("a") as calls:
            calls.write(f"{key}\n")
        if self._hold_after_refund:
            time.sleep(HOLD_AFTER_REFUND_S)
        return outcome


async def act(state: Path, hold_after_refund: bool, action: str, *args: str) -> RunResult:
    choice = choose_model(os.environ)
    store = SQLiteStore(state / "runs.db")
    providers = choice.providers()
    agent = build_agent(CountingDesk(state, hold_after_refund), store, choice, providers)
    try:
        if action == "ask":
            return await agent.run(args[0], run_id="crash-in-tool")
        if action == "approve":
            return await agent.approve("crash-in-tool", args[0], actor="scenario")
        if action == "get":
            return await agent.get("crash-in-tool")
        if action == "resume":
            return await agent.resume("crash-in-tool")
        raise ValueError(f"Unknown action {action}")
    finally:
        await store.close()
        await providers.aclose()


def main() -> None:
    chosen_model()
    state = scratch_dir()
    asked = asyncio.run(act(state, False, "ask", REFUND_REQUEST))
    check(
        asked.status == "suspended" and bool(asked.pending_approvals),
        f"the refund waits for approval ({asked.reason or 'no error'})",
    )

    call_id = asked.pending_approvals[0].call_id
    approver = subprocess.Popen(
        [sys.executable, "-m", "scenarios.crash_in_tool", "approve", str(state), call_id]
    )
    deadline = time.monotonic() + WAIT_FOR_REFUND_S
    while not (state / "issue_refund.calls").exists() and time.monotonic() < deadline:
        time.sleep(0.2)
    approver.kill()
    approver.wait()
    check(len(ledger_in(state)) == 1, "the refund was written before the process died")

    crashed = asyncio.run(act(state, False, "get"))
    check(crashed.status == "running", "the killed run is left running")

    resumed = asyncio.run(act(state, False, "resume"))
    print(resumed.output)
    calls = (state / "issue_refund.calls").read_text().splitlines()
    check(resumed.status == "completed", "resume completes the run")
    check(len(calls) == 2 and calls[0] == calls[1], f"the tool ran twice with one key: {calls[0]}")
    check(len(ledger_in(state)) == 1, "the idempotency key kept it to one refund")


if __name__ == "__main__":
    if sys.argv[1:2] == ["approve"]:
        asyncio.run(act(Path(sys.argv[2]), True, "approve", sys.argv[3]))
    else:
        main()
