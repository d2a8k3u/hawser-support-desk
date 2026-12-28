import { createHash } from "node:crypto";

import { Memory, RunNotFound, type Agent, type MemoryPort } from "hawser-agents";

export const EMBEDDING_DIMENSIONS = 1_024;
const WORD_PATTERN = /[\p{L}\p{N}_]+/gu;

export type CustomerRuns = {
  readonly tenant: string;
  readonly customer: string;
  readonly runIds: readonly string[];
  readonly actor: string;
};

export function customerMemory(adapter: MemoryPort): Memory {
  return new Memory({ name: "customer-notes", adapter, embed: async (texts) => texts.map(wordHashVector) });
}

export async function forgetCustomer(agent: Agent, memory: Memory, runs: CustomerRuns): Promise<void> {
  const { tenant, customer, runIds, actor } = runs;
  for (const runId of runIds) {
    const tree = await closedRunTree(agent, tenant, runId, actor);
    if (tree !== undefined) {
      await memory.delete({ tenant, namespace: customer, runIds: tree });
      await agent.deleteTree(runId, { tenant });
    }
  }
}

async function closedRunTree(
  agent: Agent,
  tenant: string,
  runId: string,
  actor: string,
): Promise<readonly string[] | undefined> {
  try {
    await agent.closeRun(runId, { tenant, actor });
    return await agent.treeRunIds(runId, { tenant });
  } catch (error) {
    if (error instanceof RunNotFound) {
      return undefined;
    }
    throw error;
  }
}

function wordHashVector(text: string): readonly number[] {
  const counts = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  for (const word of text.toLowerCase().match(WORD_PATTERN) ?? [text]) {
    const bucket = createHash("sha256").update(word).digest().readUInt32BE(0) % EMBEDDING_DIMENSIONS;
    counts[bucket] = (counts[bucket] ?? 0) + 1;
  }
  const length = Math.hypot(...counts);
  return counts.map((count) => count / length);
}
