import hashlib
import math
import re
from collections.abc import Sequence

from hawser_agents import Agent, Memory, MemoryPort, RunNotFound

EMBEDDING_DIMENSIONS = 1_024
WORD_PATTERN = re.compile(r"\w+")


async def embed_texts(texts: Sequence[str]) -> list[list[float]]:
    return [_word_hash_vector(text) for text in texts]


def customer_memory(adapter: MemoryPort) -> Memory:
    return Memory("customer-notes", adapter, embed=embed_texts)


async def forget_customer(
    agent: Agent, memory: Memory, *, tenant: str, customer: str, run_ids: Sequence[str], actor: str
) -> None:
    for run_id in run_ids:
        try:
            await agent.close_run(run_id, tenant=tenant, actor=actor)
            tree = await agent.tree_run_ids(run_id, tenant=tenant)
        except RunNotFound:
            continue
        await memory.delete(tenant=tenant, namespace=customer, run_ids=tree)
        await agent.delete_tree(run_id, tenant=tenant)


def _word_hash_vector(text: str) -> list[float]:
    counts = [0.0] * EMBEDDING_DIMENSIONS
    for word in WORD_PATTERN.findall(text.lower()) or [text]:
        digest = hashlib.sha256(word.encode()).digest()
        counts[int.from_bytes(digest[:4]) % EMBEDDING_DIMENSIONS] += 1.0
    length = math.hypot(*counts)
    return [count / length for count in counts]
