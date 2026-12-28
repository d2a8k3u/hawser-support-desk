import argparse
import asyncio
import getpass
import json
import logging
import os
import sys
from pathlib import Path

from hawser_agents import (
    Agent,
    ApprovalNotPending,
    MissingApiKey,
    RunNotFound,
    RunResult,
    SQLiteStore,
)

from support_desk.agent import build_agent
from support_desk.desk import SupportDesk
from support_desk.model_choice import UnknownProvider, choose_model

ORDERS_PATH = Path(__file__).resolve().parents[2] / "orders.json"
STATE_DIR = Path(__file__).resolve().parents[1] / "state"
COMMAND = "uv run --env-file ../.env python -m support_desk.cli"


def parse_args(argv: list[str]) -> argparse.Namespace:
    parser = argparse.ArgumentParser(prog="support-desk", description="Kotva Coffee support desk")
    commands = parser.add_subparsers(dest="command", required=True)

    ask = commands.add_parser("ask", help="answer a customer message")
    ask.add_argument("message")
    ask.add_argument("--run-id")

    approve = commands.add_parser("approve", help="approve what the agent asked for")
    approve.add_argument("run_id")
    approve.add_argument("call_id")

    deny = commands.add_parser("deny", help="deny it and tell the agent why")
    deny.add_argument("run_id")
    deny.add_argument("call_id")
    deny.add_argument("reason")

    show = commands.add_parser("show", help="show where a run stands")
    show.add_argument("run_id")

    return parser.parse_args(argv)


async def execute(agent: Agent, args: argparse.Namespace) -> RunResult:
    actor = getpass.getuser()
    if args.command == "ask":
        return await agent.run(args.message, run_id=args.run_id)
    if args.command == "approve":
        return await agent.approve(args.run_id, args.call_id, actor=actor)
    if args.command == "deny":
        return await agent.deny(args.run_id, args.call_id, args.reason, actor=actor)
    if args.command == "show":
        return await agent.get(args.run_id)
    raise ValueError(f"Unknown command {args.command}")


async def run_command(args: argparse.Namespace) -> RunResult:
    STATE_DIR.mkdir(exist_ok=True)
    choice = choose_model(os.environ)
    store = SQLiteStore(STATE_DIR / "runs.db")
    providers = choice.providers()
    desk = SupportDesk(ORDERS_PATH, STATE_DIR / "refunds.json", STATE_DIR / "cancellations.json")
    try:
        return await execute(build_agent(desk, store, choice, providers), args)
    finally:
        await store.close()
        await providers.aclose()


def describe(result: RunResult) -> str:
    header = f"run {result.run_id}: {result.status}"
    if result.status == "completed":
        return f"{header}\n\n{result.output}"
    if not result.pending_approvals:
        return f"{header} ({result.reason})" if result.reason else header
    lines = [header, "", "waiting for approval:"]
    for approval in result.pending_approvals:
        lines += [
            f"  {approval.tool} {json.dumps(dict(approval.arguments), ensure_ascii=False)}",
            f"    approve: {COMMAND} approve {result.run_id} {approval.call_id}",
            f'    deny:    {COMMAND} deny {result.run_id} {approval.call_id} "<reason>"',
        ]
    return "\n".join(lines)


def main() -> int:
    logging.basicConfig(format="%(levelname)s %(name)s: %(message)s")
    args = parse_args(sys.argv[1:])
    try:
        result = asyncio.run(run_command(args))
    except (MissingApiKey, UnknownProvider) as error:
        print(f"{error}. Set it in ../.env", file=sys.stderr)
        return 2
    except RunNotFound:
        print(f"No run {args.run_id} in {STATE_DIR / 'runs.db'}", file=sys.stderr)
        return 1
    except ApprovalNotPending:
        print(
            f"Nothing waits for approval under that call in run {args.run_id}, "
            "it was decided already",
            file=sys.stderr,
        )
        return 1
    print(describe(result))
    return 0


if __name__ == "__main__":
    sys.exit(main())
