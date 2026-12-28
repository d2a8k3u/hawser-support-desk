import argparse
import asyncio
import json
import logging
import os
import pwd
import sys
from datetime import UTC, datetime, timedelta
from pathlib import Path

from hawser_agents import (
    Agent,
    ApprovalNotPending,
    ApprovalUnauthorized,
    JournalKeyMissing,
    JournalTampered,
    MissingApiKey,
    RunNotFound,
    RunResult,
    TenantRunCap,
)

from support_desk.agent import build_agent
from support_desk.approvals import SUPERVISORS_VARIABLE, approval_authorizer, supervisors_from
from support_desk.carrier import parcel_carrier
from support_desk.desk import SupportDesk
from support_desk.model_choice import UnknownProvider, choose_model
from support_desk.run_store import (
    JOURNAL_KEYS_VARIABLE,
    OPEN_RUN_CAP,
    InvalidJournalKeys,
    open_runs,
    open_store,
)
from support_desk.traces import open_tracer_provider

ORDERS_PATH = Path(__file__).resolve().parents[2] / "orders.json"
STATE_DIR = Path(__file__).resolve().parents[1] / "state"
COMMAND = "uv run --env-file ../.env python -m support_desk.cli"


def whole_days(text: str) -> int:
    days = int(text)
    if days < 0:
        raise ValueError("days cannot be negative")
    return days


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

    commands.add_parser("pending", help="list unfinished runs and what they wait for")

    close = commands.add_parser("close", help="stop an unfinished run for good")
    close.add_argument("run_id")

    purge = commands.add_parser("purge", help="delete runs that finished over <days> days ago")
    purge.add_argument("days", type=whole_days)

    return parser.parse_args(argv)


async def execute(agent: Agent, args: argparse.Namespace) -> str:
    actor = pwd.getpwuid(os.getuid()).pw_name
    if args.command == "ask":
        return describe(await agent.run(args.message, run_id=args.run_id))
    if args.command == "approve":
        return describe(await agent.approve(args.run_id, args.call_id, actor=actor))
    if args.command == "deny":
        return describe(await agent.deny(args.run_id, args.call_id, args.reason, actor=actor))
    if args.command == "show":
        return describe(await agent.get(args.run_id))
    if args.command == "pending":
        runs = await open_runs(agent)
        return "\n\n".join(describe(run) for run in runs) or "no unfinished runs"
    if args.command == "close":
        return describe(await agent.close_run(args.run_id, actor=actor))
    if args.command == "purge":
        deleted = await agent.purge_runs(datetime.now(UTC) - timedelta(days=args.days))
        return f"deleted runs: {deleted}"
    raise ValueError(f"Unknown command {args.command}")


async def run_command(args: argparse.Namespace) -> str:
    STATE_DIR.mkdir(exist_ok=True)
    choice = choose_model(os.environ)
    store = open_store(STATE_DIR / "runs.db", os.environ)
    providers = choice.providers()
    desk = SupportDesk(ORDERS_PATH, STATE_DIR)
    authorizer = approval_authorizer(supervisors_from(os.environ))
    traces = open_tracer_provider(STATE_DIR / "traces.jsonl", os.environ)
    tracer = traces.get_tracer("support-desk") if traces else None
    agent = build_agent(desk, store, choice, providers, authorizer, parcel_carrier(), tracer=tracer)
    try:
        return await execute(agent, args)
    finally:
        await agent.aclose()
        await store.close()
        await providers.aclose()
        if traces:
            traces.shutdown()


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
        output = asyncio.run(run_command(args))
    except (MissingApiKey, UnknownProvider, InvalidJournalKeys) as error:
        print(f"{error}. Set it in ../.env", file=sys.stderr)
        return 2
    except (JournalKeyMissing, JournalTampered) as error:
        print(f"{error}. Check {JOURNAL_KEYS_VARIABLE} in ../.env", file=sys.stderr)
        return 1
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
    except ApprovalUnauthorized:
        print(
            f"Only a supervisor can approve this refund. {SUPERVISORS_VARIABLE} in ../.env "
            "names them",
            file=sys.stderr,
        )
        return 1
    except TenantRunCap:
        print(
            f"{OPEN_RUN_CAP} runs are unfinished already. List them with pending, "
            "then decide or close some",
            file=sys.stderr,
        )
        return 1
    print(output)
    return 0


if __name__ == "__main__":
    sys.exit(main())
