import asyncio
import json
from datetime import UTC, datetime
from pathlib import Path

import pytest
from hawser_agents import ApprovalUnauthorized, JournalKeyMissing, TenantRunCap

from support_desk.desk import SupportDesk
from support_desk.model_choice import ModelChoice
from support_desk.run_store import OPEN_RUN_CAP, InvalidJournalKeys, open_runs, open_store
from tests.running import ask_for_refund, running_agent

OLD_KEY = "11" * 32
NEW_KEY = "22" * 32


@pytest.fixture
def desk(orders_path: Path, tmp_path: Path) -> SupportDesk:
    return SupportDesk(orders_path, tmp_path)


def test_a_refused_approval_pays_nothing_and_still_waits_for_a_supervisor(
    desk: SupportDesk, tmp_path: Path, model: ModelChoice
) -> None:
    async def scenario() -> None:
        async with running_agent(desk, model) as agent:
            asked = await agent.run(ask_for_refund(6000), run_id="big")
            call_id = asked.pending_approvals[0].call_id

            with pytest.raises(ApprovalUnauthorized):
                await agent.approve("big", call_id, actor="clerk")
            assert not (tmp_path / "refunds.json").exists()

            done = await agent.approve("big", call_id, actor="boss")
            assert done.status == "completed"
            [refund] = json.loads((tmp_path / "refunds.json").read_text())
            assert refund["amount_cents"] == 6000

    asyncio.run(scenario())


def test_an_open_run_is_listed_until_it_is_closed_and_only_finished_runs_are_purged(
    desk: SupportDesk, model: ModelChoice
) -> None:
    async def scenario() -> None:
        async with running_agent(desk, model) as agent:
            await agent.run("hello", run_id="answered")
            await agent.run(ask_for_refund(100), run_id="waiting")

            [waiting] = await open_runs(agent)
            assert waiting.run_id == "waiting"
            assert [approval.tool for approval in waiting.pending_approvals] == ["issue_refund"]
            assert await agent.purge_runs(datetime.now(UTC)) == 1

            await agent.close_run("waiting", actor="clerk")
            assert await open_runs(agent) == []

    asyncio.run(scenario())


def test_an_encrypted_run_survives_key_rotation_and_is_unreadable_without_its_key(
    desk: SupportDesk, tmp_path: Path, model: ModelChoice
) -> None:
    async def scenario() -> None:
        old = {"SUPPORT_DESK_JOURNAL_KEYS": OLD_KEY}
        rotated = {"SUPPORT_DESK_JOURNAL_KEYS": f"{NEW_KEY}, {OLD_KEY}"}
        async with running_agent(desk, model, old) as agent:
            asked = await agent.run(ask_for_refund(100), run_id="sealed")
        assert b"damaged" not in (tmp_path / "runs.db").read_bytes()

        async with running_agent(desk, model) as agent:
            with pytest.raises(JournalKeyMissing):
                await agent.get("sealed")

        async with running_agent(desk, model, rotated) as agent:
            done = await agent.approve("sealed", asked.pending_approvals[0].call_id)
            assert done.status == "completed"

        async with running_agent(desk, model, old) as agent:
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
    desk: SupportDesk, model: ModelChoice
) -> None:
    async def scenario() -> None:
        async with running_agent(desk, model) as agent:
            for number in range(OPEN_RUN_CAP):
                await agent.run(ask_for_refund(100), run_id=f"run-{number}", tenant="kotva")
            with pytest.raises(TenantRunCap):
                await agent.run(ask_for_refund(100), tenant="kotva")

            await agent.run("hello", run_id="run-0", tenant="lipa")
            assert (await agent.get("run-0", tenant="lipa")).status == "completed"
            assert (await agent.get("run-0", tenant="kotva")).status == "suspended"

    asyncio.run(scenario())
