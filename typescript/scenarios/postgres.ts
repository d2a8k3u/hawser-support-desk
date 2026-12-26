import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

import { PostgresStore, type Agent, type RunResult } from "hawser-agents";
import pg from "pg";

import { buildAgent } from "../src/agent.ts";
import { chooseModel, providersFor } from "../src/model-choice.ts";
import { check, chosenModel, deskIn, ledgerIn, scratchDir } from "./common.ts";

const DSN_VARIABLE = "SUPPORT_DESK_PG_DSN";
const SCRIPT_PATH = fileURLToPath(import.meta.url);

async function withPostgresAgent(state: string, act: (agent: Agent) => Promise<RunResult>): Promise<RunResult> {
  const pool = new pg.Pool({ connectionString: process.env[DSN_VARIABLE] });
  pool.on("error", (error) => console.error("idle Postgres connection failed", error));
  try {
    const store = new PostgresStore(pool);
    await store.createSchema();
    const choice = chooseModel(process.env);
    return await act(buildAgent(deskIn(state), store, choice, providersFor(choice)));
  } finally {
    await pool.end();
  }
}

async function main(): Promise<void> {
  chosenModel();
  const state = scratchDir();
  const runId = `pg-${randomUUID().slice(0, 8)}`;
  const message = "Order 1042: the V60 dripper arrived cracked, refund it please.";
  const asked = await withPostgresAgent(state, (agent) => agent.run(message, { runId }));
  check(
    asked.status === "suspended" && asked.pendingApprovals.length > 0,
    `run ${runId} waits for approval in Postgres (${asked.reason ?? "no error"})`,
  );

  const callId = asked.pendingApprovals[0]?.callId ?? "";
  const second = spawnSync(process.execPath, [SCRIPT_PATH, "approve", state, runId, callId], { encoding: "utf8" });
  check(second.status === 0, `another process approved it: ${second.stdout.trim()}`);

  const readBack = await withPostgresAgent(state, (agent) => agent.get(runId));
  console.log(readBack.output);
  check(readBack.status === "completed", "this process reads the completed run from Postgres");
  check(ledgerIn(state).length === 1, "the refund was paid once");
}

const [mode, state, runId, callId] = process.argv.slice(2);
if (mode === "approve" && state !== undefined && runId !== undefined && callId !== undefined) {
  const result = await withPostgresAgent(state, (agent) => agent.approve(runId, callId, { actor: "second-process" }));
  console.log(result.status);
} else {
  await main();
}
