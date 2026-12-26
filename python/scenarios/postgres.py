import asyncio
import os
import subprocess
import sys
import uuid
from pathlib import Path
from typing import cast

import asyncpg
from hawser_agents import Agent, PostgresStore, RunResult
from hawser_agents.stores.postgres import Pool as StorePool

from scenarios.common import check, chosen_model, desk_in, ledger_in, scratch_dir
from support_desk.agent import build_agent
from support_desk.model_choice import choose_model

DSN_VARIABLE = "SUPPORT_DESK_PG_DSN"


async def with_postgres_agent(state: Path, action: str, *args: str) -> RunResult:
    choice = choose_model(os.environ)
    pool = await asyncpg.create_pool(os.environ[DSN_VARIABLE])
    providers = choice.providers()
    try:
        store = PostgresStore(cast(StorePool, pool))
        await store.create_schema()
        agent = build_agent(desk_in(state), store, choice, providers)
        return await perform(agent, action, *args)
    finally:
        await pool.close()
        await providers.aclose()


async def perform(agent: Agent, action: str, *args: str) -> RunResult:
    if action == "ask":
        message, run_id = args
        return await agent.run(message, run_id=run_id)
    if action == "approve":
        run_id, call_id = args
        return await agent.approve(run_id, call_id, actor="second-process")
    if action == "get":
        (run_id,) = args
        return await agent.get(run_id)
    raise ValueError(f"Unknown action {action}")


def main() -> None:
    chosen_model()
    state = scratch_dir()
    run_id = f"pg-{uuid.uuid4().hex[:8]}"
    message = "Order 1042: the V60 dripper arrived cracked, refund it please."
    asked = asyncio.run(with_postgres_agent(state, "ask", message, run_id))
    check(
        asked.status == "suspended" and bool(asked.pending_approvals),
        f"run {run_id} waits for approval in Postgres ({asked.reason or 'no error'})",
    )

    call_id = asked.pending_approvals[0].call_id
    second = subprocess.run(
        [sys.executable, "-m", "scenarios.postgres", "approve", str(state), run_id, call_id],
        capture_output=True,
        text=True,
        check=False,
    )
    check(second.returncode == 0, f"another process approved it: {second.stdout.strip()}")

    read_back = asyncio.run(with_postgres_agent(state, "get", run_id))
    print(read_back.output)
    check(read_back.status == "completed", "this process reads the completed run from Postgres")
    check(len(ledger_in(state)) == 1, "the refund was paid once")


def approve_in_this_process(state: str, run_id: str, call_id: str) -> None:
    result = asyncio.run(with_postgres_agent(Path(state), "approve", run_id, call_id))
    print(result.status)


if __name__ == "__main__":
    if sys.argv[1:2] == ["approve"]:
        approve_in_this_process(*sys.argv[2:5])
    else:
        main()
