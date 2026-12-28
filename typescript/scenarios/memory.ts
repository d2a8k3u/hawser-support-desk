import { randomUUID } from "node:crypto";
import { join } from "node:path";

import { PostgresMemory, SqliteStore } from "hawser-agents";
import pg from "pg";

import { buildAgent } from "../src/agent.ts";
import { EMBEDDING_DIMENSIONS, customerMemory, forgetCustomer } from "../src/customer-memory.ts";
import { providersFor } from "../src/model-choice.ts";
import { check, chosenModel, deskIn, scratchDir } from "./common.ts";

const DSN_VARIABLE = "SUPPORT_DESK_PG_DSN";
const QUESTION = "Which brewer do I have at home? Say so if you do not know.";

const state = scratchDir();
const choice = chosenModel();
const tenant = `scenario-${randomUUID().slice(0, 8)}`;
const jana = { tenant, memoryNamespace: "jana" };
const petr = { tenant, memoryNamespace: "petr" };
const pool = new pg.Pool({ connectionString: process.env[DSN_VARIABLE] });
pool.on("error", (error) => console.error("idle Postgres connection failed", error));
const store = new SqliteStore(join(state, "runs.db"));
try {
  await pool.query("CREATE EXTENSION IF NOT EXISTS vector");
  const adapter = new PostgresMemory(pool, { dimensions: EMBEDDING_DIMENSIONS });
  await adapter.migrate();
  const memory = customerMemory(adapter);
  const agent = buildAgent(deskIn(state), store, choice, providersFor(choice), { memory });

  const told = await agent.run("Please remember for next time that I brew with an AeroPress.", jana);
  console.log(told.output);
  const facts = await memory.search("AeroPress", { tenant, namespace: "jana" });
  check(facts.some((fact) => fact.text.includes("AeroPress")), "the preference is saved");

  const recalled = await agent.run(QUESTION, jana);
  console.log(recalled.output);
  check(recalled.output?.includes("AeroPress") ?? false, "a later run recalls it");

  const other = await agent.run(QUESTION, petr);
  check(!(other.output?.includes("AeroPress") ?? false), "another customer's run does not");

  const runIds = [told.runId, recalled.runId];
  await forgetCustomer(agent, memory, { tenant, customer: "jana", runIds, actor: "scenario" });
  const left = await memory.search("AeroPress", { tenant, namespace: "jana" });
  check(left.length === 0, "nothing is left after the customer is forgotten");
} finally {
  await store.close();
  await pool.end();
}
