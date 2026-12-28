import asyncio
import json
import os
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import cast

import asyncpg
import pytest
from hawser_agents import Memory, PostgresMemory, RunNotFound
from hawser_agents.stores.postgres import Pool

from support_desk.customer_memory import EMBEDDING_DIMENSIONS, customer_memory, forget_customer
from support_desk.desk import SupportDesk
from support_desk.model_choice import ModelChoice
from support_desk.traces import open_tracer_provider
from tests.running import running_agent
from tests.scripted_model import ask_to_call

PG_DSN = os.environ.get("SUPPORT_DESK_PG_DSN")


@asynccontextmanager
async def open_memory() -> AsyncIterator[Memory]:
    pool = await asyncpg.create_pool(PG_DSN)
    try:
        await pool.execute("CREATE EXTENSION IF NOT EXISTS vector")
        adapter = PostgresMemory(cast(Pool, pool), dimensions=EMBEDDING_DIMENSIONS)
        await adapter.migrate()
        yield customer_memory(adapter)
    finally:
        await pool.close()


@pytest.mark.skipif(PG_DSN is None, reason="SUPPORT_DESK_PG_DSN is not set")
def test_preferences_are_recalled_per_customer_until_the_customer_is_forgotten(
    orders_path: Path, tmp_path: Path, model: ModelChoice
) -> None:
    tenant = f"test-{uuid.uuid4().hex}"
    preferences = [{"text": "Drinks oat milk only"}, {"text": "Brews with an AeroPress"}]
    search = ask_to_call("memory_search", query="Which AeroPress recipe?", k=1)

    async def scenario() -> None:
        desk = SupportDesk(orders_path, tmp_path)
        async with open_memory() as memory, running_agent(desk, model, memory=memory) as agent:
            told = await agent.run(
                ask_to_call("memory_write", items=preferences),
                tenant=tenant,
                memory_namespace="jana",
            )
            await agent.run(
                ask_to_call("memory_write", items=[{"text": "Brews with a Chemex"}]),
                tenant=tenant,
                memory_namespace="petr",
            )

            recalled = await agent.run(search, tenant=tenant, memory_namespace="jana")
            assert "AeroPress" in (recalled.output or "")
            assert "oat milk" not in (recalled.output or "")
            other = await agent.run(search, tenant=tenant, memory_namespace="petr")
            assert "Chemex" in (other.output or "")
            assert "AeroPress" not in (other.output or "")

            for _ in range(2):
                await forget_customer(
                    agent,
                    memory,
                    tenant=tenant,
                    customer="jana",
                    run_ids=[told.run_id, recalled.run_id],
                    actor="clerk",
                )
            assert await memory.search("AeroPress", tenant=tenant, namespace="jana") == []
            for run_id in (told.run_id, recalled.run_id):
                with pytest.raises(RunNotFound):
                    await agent.get(run_id, tenant=tenant)
            assert len(await memory.search("Chemex", tenant=tenant, namespace="petr")) == 1

    asyncio.run(scenario())


def test_the_customers_email_reaches_neither_the_model_nor_the_stored_run(
    orders_path: Path, tmp_path: Path, model: ModelChoice
) -> None:
    async def scenario() -> None:
        async with running_agent(SupportDesk(orders_path, tmp_path), model) as agent:
            looked_up = await agent.run(ask_to_call("lookup_order", order_id="1042"))
            assert "Petr Svoboda" in (looked_up.output or "")
            assert "petr@example.com" not in (looked_up.output or "")

    asyncio.run(scenario())
    assert b"petr@example.com" not in (tmp_path / "runs.db").read_bytes()


def test_a_run_is_traced_as_one_tree_without_customer_text(
    orders_path: Path, tmp_path: Path, model: ModelChoice
) -> None:
    traces_path = tmp_path / "traces.jsonl"
    provider = open_tracer_provider(traces_path, {"SUPPORT_DESK_TRACES": "1"})
    assert provider is not None

    async def scenario() -> None:
        desk = SupportDesk(orders_path, tmp_path)
        async with running_agent(desk, model, tracer=provider.get_tracer("test")) as agent:
            await agent.run(ask_to_call("barista", input="How fine for a V60?"))

    asyncio.run(scenario())
    provider.shutdown()

    text = traces_path.read_text()
    spans = {span["span_id"]: span for span in map(json.loads, text.splitlines())}
    [barista] = [span for span in spans.values() if span["name"] == "invoke_agent barista"]
    call = spans[barista["parent_span_id"]]
    assert call["name"] == "execute_tool barista"
    assert spans[call["parent_span_id"]]["name"] == "invoke_agent support-desk"
    assert barista["attributes"]["hawser_agents.tenant"] == "default"
    assert "V60" not in text


def test_nothing_is_traced_unless_asked(tmp_path: Path) -> None:
    assert open_tracer_provider(tmp_path / "traces.jsonl", {"SUPPORT_DESK_TRACES": ""}) is None
