import asyncio
import json
from collections.abc import AsyncIterator, Iterator, Mapping
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from pathlib import Path

import pytest
from hawser_agents import Agent, ApprovalUnauthorized, JournalKeyMissing, TenantRunCap

from support_desk.agent import build_agent
from support_desk.approvals import approval_authorizer
from support_desk.desk import SupportDesk
from support_desk.model_choice import ModelChoice
from support_desk.run_store import OPEN_RUN_CAP, InvalidJournalKeys, open_runs, open_store
from tests.scripted_model import ORDER_ID, scripted_model

OLD_KEY = "11" * 32
NEW_KEY = "22" * 32
ORDER = {
    "id": ORDER_ID,
    "customer": "Petr Svoboda",
    "status": "delivered",
    "items": [{"name": "Comandante C40 grinder", "quantity": 1, "price_cents": 24900}],
}


@pytest.fixture(scope="module")
def model() -> Iterator[ModelChoice]:
    with scripted_model() as choice:
        yield choice


@asynccontextmanager
async def running_agent(
    folder: Path, model: ModelChoice, environ: Mapping[str, str] | None = None
) -> AsyncIterator[Agent]:
    orders_path = folder / "orders.json"
    orders_path.write_text(json.dumps([ORDER]))
    desk = SupportDesk(orders_path, folder / "refunds.json", folder / "cancellations.json")
    store = open_store(folder / "runs.db", environ or {})
    providers = model.providers()
    try:
        yield build_agent(desk, store, model, providers, approval_authorizer({"boss"}))
    finally:
        await store.close()
        await providers.aclose()


def test_a_refused_approval_pays_nothing_and_still_waits_for_a_supervisor(
    tmp_path: Path, model: ModelChoice
) -> None:
    async def scenario() -> None:
        async with running_agent(tmp_path, model) as agent:
            asked = await agent.run("refund 6000", run_id="big")
            call_id = asked.pending_approvals[0].call_id

            with pytest.raises(ApprovalUnauthorized):
                await agent.approve("big", call_id, actor="clerk")
            assert not (tmp_path / "refunds.json").exists()

            done = await agent.approve("big", call_id, actor="boss")
            assert done.status == "completed"
            [refund] = json.loads((tmp_path / "refunds.json").read_text())
            assert refund["amount_cents"] == 6000

    asyncio.run(scenario())


def test_an_open_run_is_listed_until_it_is_closed_and_then_purged(
    tmp_path: Path, model: ModelChoice
) -> None:
    async def scenario() -> None:
        async with running_agent(tmp_path, model) as agent:
            await agent.run("hello", run_id="answered")
            await agent.run("refund 100", run_id="waiting")

            [waiting] = await open_runs(agent)
            assert waiting.run_id == "waiting"
            assert [approval.tool for approval in waiting.pending_approvals] == ["issue_refund"]
            assert await agent.purge_runs(datetime.now(UTC)) == 1

            await agent.close_run("waiting", actor="clerk")
            assert await open_runs(agent) == []

    asyncio.run(scenario())


def test_an_encrypted_run_survives_key_rotation_and_is_unreadable_without_its_key(
    tmp_path: Path, model: ModelChoice
) -> None:
    async def scenario() -> None:
        old = {"SUPPORT_DESK_JOURNAL_KEYS": OLD_KEY}
        rotated = {"SUPPORT_DESK_JOURNAL_KEYS": f"{NEW_KEY}, {OLD_KEY}"}
        async with running_agent(tmp_path, model, old) as agent:
            asked = await agent.run("refund 100", run_id="sealed")
        assert b"refund 100" not in (tmp_path / "runs.db").read_bytes()

        async with running_agent(tmp_path, model) as agent:
            with pytest.raises(JournalKeyMissing):
                await agent.get("sealed")

        async with running_agent(tmp_path, model, rotated) as agent:
            done = await agent.approve("sealed", asked.pending_approvals[0].call_id)
            assert done.status == "completed"

        async with running_agent(tmp_path, model, old) as agent:
            with pytest.raises(JournalKeyMissing):
                await agent.get("sealed")

    asyncio.run(scenario())


@pytest.mark.parametrize("keys", ["not-hex", "1234", f"{OLD_KEY},{OLD_KEY}"])
def test_unusable_journal_keys_are_rejected_without_repeating_them(
    tmp_path: Path, keys: str
) -> None:
    with pytest.raises(InvalidJournalKeys) as rejected:
        open_store(tmp_path / "runs.db", {"SUPPORT_DESK_JOURNAL_KEYS": keys})

    assert "SUPPORT_DESK_JOURNAL_KEYS" in str(rejected.value)
    assert keys not in str(rejected.value)


def test_two_shops_share_a_store_without_sharing_runs_or_the_open_run_cap(
    tmp_path: Path, model: ModelChoice
) -> None:
    async def scenario() -> None:
        async with running_agent(tmp_path, model) as agent:
            for number in range(OPEN_RUN_CAP):
                await agent.run("refund 100", run_id=f"run-{number}", tenant="kotva")
            with pytest.raises(TenantRunCap):
                await agent.run("refund 100", tenant="kotva")

            await agent.run("hello", run_id="run-0", tenant="lipa")
            assert (await agent.get("run-0", tenant="lipa")).status == "completed"
            assert (await agent.get("run-0", tenant="kotva")).status == "suspended"

    asyncio.run(scenario())
