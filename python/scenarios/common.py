import json
import os
import tempfile
from pathlib import Path

from support_desk.cli import ORDERS_PATH
from support_desk.desk import SupportDesk
from support_desk.model_choice import ModelChoice, choose_model


def check(condition: bool, claim: str) -> None:
    if not condition:
        raise SystemExit(f"FAIL: {claim}")
    print(f"ok: {claim}")


def chosen_model() -> ModelChoice:
    choice = choose_model(os.environ)
    print(f"model: {choice.model}")
    return choice


def scratch_dir() -> Path:
    return Path(tempfile.mkdtemp(prefix="support-desk-"))


def desk_in(state: Path) -> SupportDesk:
    return SupportDesk(ORDERS_PATH, state / "refunds.json", state / "cancellations.json")


def ledger_in(state: Path) -> list[dict[str, object]]:
    path = state / "refunds.json"
    if not path.exists():
        return []
    entries: list[dict[str, object]] = json.loads(path.read_text())
    return entries
