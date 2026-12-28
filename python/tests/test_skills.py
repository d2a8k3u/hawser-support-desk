import asyncio
import json
import shutil
from pathlib import Path
from threading import Event

import pytest
from hawser_agents import ApprovalUnauthorized

from support_desk.carrier import PARCELS_PATH, TRACK_PARCEL, parcel_carrier
from support_desk.desk import SupportDesk
from support_desk.model_choice import ModelChoice
from support_desk.returns import return_request
from support_desk.vouchers import VOUCHER_LIMIT_CENTS
from tests.running import running_agent, running_return_workflow
from tests.scripted_model import ask_to_call

FLAKY_CARRIER_PATH = Path(__file__).resolve().parent / "flaky_carrier.py"
TOOL_START_TIMEOUT_S = 10


class DeskThatHangsAfterTheVoucher(SupportDesk):
    def __init__(self, orders_path: Path, state_dir: Path) -> None:
        super().__init__(orders_path, state_dir)
        self.issued = Event()
        self.released = Event()

    def issue_voucher(self, order_id: str, amount_cents: int) -> dict[str, object]:
        outcome = super().issue_voucher(order_id, amount_cents)
        self.issued.set()
        self.released.wait(TOOL_START_TIMEOUT_S)
        return outcome


def test_tracking_survives_a_crash_of_the_carrier_server(
    orders_path: Path, tmp_path: Path, model: ModelChoice
) -> None:
    parcels_path = tmp_path / "parcels.json"
    shutil.copy(PARCELS_PATH, parcels_path)
    carrier = parcel_carrier(FLAKY_CARRIER_PATH, parcels_path)

    async def scenario() -> None:
        async with running_agent(SupportDesk(orders_path, tmp_path), model, None, carrier) as agent:
            tracked = await agent.run(ask_to_call(TRACK_PARCEL, order_id="1043"))
            assert tracked.output is not None
            assert "Brno depot" in tracked.output

    asyncio.run(scenario())
    assert parcels_path.with_suffix(".crashed").exists()


def test_the_support_agent_passes_a_brewing_question_to_the_barista(
    orders_path: Path, tmp_path: Path, model: ModelChoice
) -> None:
    async def scenario() -> None:
        async with running_agent(SupportDesk(orders_path, tmp_path), model) as agent:
            answered = await agent.run(ask_to_call("barista", input="How fine for a V60?"))
            assert [child.agent for child in answered.children] == ["barista"]
            assert answered.output is not None
            assert "Heard: How fine for a V60?" in answered.output

    asyncio.run(scenario())


def test_a_voucher_is_not_issued_again_when_its_run_is_interrupted(
    orders_path: Path, tmp_path: Path, model: ModelChoice
) -> None:
    async def scenario() -> None:
        hanging = DeskThatHangsAfterTheVoucher(orders_path, tmp_path)
        async with running_agent(hanging, model) as agent:
            request = ask_to_call("issue_voucher", order_id="1043", amount_cents=500)
            asked = await agent.run(request, run_id="late-parcel")
            call_id = asked.pending_approvals[0].call_id
            approval = asyncio.create_task(agent.approve("late-parcel", call_id))
            assert await asyncio.to_thread(hanging.issued.wait, TOOL_START_TIMEOUT_S)
            approval.cancel()
            with pytest.raises(asyncio.CancelledError):
                await approval
            hanging.released.set()

        async with running_agent(SupportDesk(orders_path, tmp_path), model) as agent:
            resumed = await agent.resume("late-parcel")
            assert resumed.status == "completed"
            assert resumed.output is not None
            assert "interrupted" in resumed.output

    asyncio.run(scenario())
    assert len(json.loads((tmp_path / "vouchers.json").read_text())) == 1


@pytest.mark.parametrize(
    ("amount_cents", "rejection"),
    [
        (VOUCHER_LIMIT_CENTS, None),
        (VOUCHER_LIMIT_CENTS + 1, "exceeds_limit"),
        (0, "invalid_amount"),
    ],
)
def test_a_voucher_is_issued_only_up_to_the_limit(
    orders_path: Path, tmp_path: Path, amount_cents: int, rejection: str | None
) -> None:
    outcome = SupportDesk(orders_path, tmp_path).issue_voucher("1043", amount_cents)

    assert outcome.get("rejection") == rejection
    assert (tmp_path / "vouchers.json").exists() == (rejection is None)


def test_a_return_of_a_delivered_order_is_refunded_once_a_supervisor_approves(
    orders_path: Path, tmp_path: Path, model: ModelChoice
) -> None:
    async def scenario() -> None:
        desk = SupportDesk(orders_path, tmp_path)
        async with running_return_workflow(desk, model, parcel_carrier()) as workflow:
            asked = await workflow.run(return_request("1042", "wrong grinder"), run_id="return")
            [approval] = asked.pending_approvals
            assert approval.arguments == {
                "order_id": "1042",
                "amount_cents": 24900,
                "reason": "wrong grinder",
            }
            with pytest.raises(ApprovalUnauthorized):
                await workflow.approve("return", approval.call_id, actor="clerk")

            done = await workflow.approve("return", approval.call_id, actor="boss")
            assert done.status == "completed"
            assert "refunded" in (done.output or "")
            assert "Olomouc" in (done.output or "")

    asyncio.run(scenario())
    [refund] = json.loads((tmp_path / "refunds.json").read_text())
    assert refund["amount_cents"] == 24900


def test_a_return_of_an_undelivered_order_is_answered_without_a_refund(
    orders_path: Path, tmp_path: Path, model: ModelChoice
) -> None:
    async def scenario() -> None:
        desk = SupportDesk(orders_path, tmp_path)
        async with running_return_workflow(desk, model, parcel_carrier()) as workflow:
            done = await workflow.run(return_request("1043", "changed my mind"))
            assert done.status == "completed"
            assert "delayed" in (done.output or "")

    asyncio.run(scenario())
    assert not (tmp_path / "refunds.json").exists()
