import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { Agent, McpStdio, Workflow } from "hawser-agents";

import { buildAgent, type AgentExtras } from "../src/agent.ts";
import { approvalAuthorizer } from "../src/approvals.ts";
import type { SupportDesk } from "../src/desk.ts";
import { providersFor, type ModelChoice } from "../src/model-choice.ts";
import { buildReturnWorkflow } from "../src/returns.ts";
import { openStore } from "../src/run-store.ts";
import { askToCall } from "./scripted-model.ts";

const SUPERVISORS = new Set(["boss"]);
const ITEMS = [{ name: "Comandante C40 grinder", quantity: 1, price_cents: 24900 }];
const ORDERS = [
  { id: "1042", customer: "Petr Svoboda", email: "petr@example.com", status: "delivered", items: ITEMS },
  { id: "1043", customer: "Eva Dvorak", email: "eva@example.com", status: "shipped", items: ITEMS },
];

type Setup = Omit<AgentExtras, "approvalAuthorizer"> & {
  readonly dir: string;
  readonly desk: SupportDesk;
  readonly choice: ModelChoice;
  readonly journalKeys?: string;
};

export async function writeOrders(dir: string): Promise<string> {
  const path = join(dir, "orders.json");
  await writeFile(path, JSON.stringify(ORDERS));
  return path;
}

export function askForRefund(amountCents: number): string {
  return askToCall("issue_refund", { order_id: "1042", amount_cents: amountCents, reason: "damaged" });
}

export async function withAgent<T>(setup: Setup, use: (agent: Agent) => Promise<T>): Promise<T> {
  const { dir, desk, choice, journalKeys, ...extras } = setup;
  const store = openStore(join(dir, "runs.db"), { SUPPORT_DESK_JOURNAL_KEYS: journalKeys });
  const providers = providersFor(choice);
  const agent = buildAgent(desk, store, choice, providers, {
    ...extras,
    approvalAuthorizer: approvalAuthorizer(SUPERVISORS),
  });
  try {
    return await use(agent);
  } finally {
    await agent.close();
    await store.close();
    await providers.close();
  }
}

export async function withReturnWorkflow<T>(
  { dir, desk, choice, carrier }: Setup & { readonly carrier: McpStdio },
  use: (workflow: Workflow) => Promise<T>,
): Promise<T> {
  const store = openStore(join(dir, "runs.db"), {});
  const providers = providersFor(choice);
  const workflow = buildReturnWorkflow(desk, store, choice, providers, carrier, approvalAuthorizer(SUPERVISORS));
  try {
    return await use(workflow);
  } finally {
    await workflow.close();
    await store.close();
    await providers.close();
  }
}
