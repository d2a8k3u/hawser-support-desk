import asyncio
import os
import uuid
from typing import cast

import asyncpg
from hawser_agents import PostgresMemory, SQLiteStore
from hawser_agents.stores.postgres import Pool

from scenarios.common import check, chosen_model, desk_in, scratch_dir
from support_desk.agent import build_agent
from support_desk.customer_memory import EMBEDDING_DIMENSIONS, customer_memory, forget_customer

DSN_VARIABLE = "SUPPORT_DESK_PG_DSN"
QUESTION = "Which brewer do I have at home? Say so if you do not know."


async def main() -> None:
    state = scratch_dir()
    choice = chosen_model()
    tenant = f"scenario-{uuid.uuid4().hex[:8]}"
    pool = await asyncpg.create_pool(os.environ[DSN_VARIABLE])
    store = SQLiteStore(state / "runs.db")
    providers = choice.providers()
    try:
        await pool.execute("CREATE EXTENSION IF NOT EXISTS vector")
        adapter = PostgresMemory(cast(Pool, pool), dimensions=EMBEDDING_DIMENSIONS)
        await adapter.migrate()
        memory = customer_memory(adapter)
        agent = build_agent(desk_in(state), store, choice, providers, memory=memory)

        told = await agent.run(
            "Please remember for next time that I brew with an AeroPress.",
            tenant=tenant,
            memory_namespace="jana",
        )
        print(told.output)
        facts = await memory.search("AeroPress", tenant=tenant, namespace="jana")
        check(any("AeroPress" in fact.text for fact in facts), "the preference is saved")

        recalled = await agent.run(QUESTION, tenant=tenant, memory_namespace="jana")
        print(recalled.output)
        check("AeroPress" in (recalled.output or ""), "a later run recalls it")

        other = await agent.run(QUESTION, tenant=tenant, memory_namespace="petr")
        check("AeroPress" not in (other.output or ""), "another customer's run does not")

        await forget_customer(
            agent,
            memory,
            tenant=tenant,
            customer="jana",
            run_ids=[told.run_id, recalled.run_id],
            actor="scenario",
        )
        left = await memory.search("AeroPress", tenant=tenant, namespace="jana")
        check(left == [], "nothing is left after the customer is forgotten")
    finally:
        await store.close()
        await providers.aclose()
        await pool.close()


asyncio.run(main())
