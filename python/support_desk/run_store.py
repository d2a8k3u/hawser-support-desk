from collections.abc import Mapping
from pathlib import Path

from hawser_agents import Agent, JournalEncryption, RunResult, SQLiteStore

JOURNAL_KEYS_VARIABLE = "SUPPORT_DESK_JOURNAL_KEYS"
OPEN_RUN_CAP = 20


class InvalidJournalKeys(ValueError):
    pass


def open_store(path: Path, environ: Mapping[str, str]) -> SQLiteStore:
    return SQLiteStore(path, tenant_run_cap=OPEN_RUN_CAP, encryption=_encryption(environ))


async def open_runs(agent: Agent) -> list[RunResult]:
    page = await agent.list_runs(state="open")
    return [await agent.get(run.run_id) for run in page.runs]


def _encryption(environ: Mapping[str, str]) -> JournalEncryption | None:
    keys = environ.get(JOURNAL_KEYS_VARIABLE, "")
    if not keys:
        return None
    try:
        return JournalEncryption([bytes.fromhex(key) for key in keys.split(",")])
    except ValueError:
        raise InvalidJournalKeys(
            f"{JOURNAL_KEYS_VARIABLE} must hold different keys of 64 hex digits, "
            "separated by commas"
        ) from None
