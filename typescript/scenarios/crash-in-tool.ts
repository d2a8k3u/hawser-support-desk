import { spawn } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { SqliteStore, type Agent, type RunResult } from "hawser-agents";

import { buildAgent } from "../src/agent.ts";
import { ORDERS_PATH, SupportDesk } from "../src/desk.ts";
import { chooseModel, providersFor } from "../src/model-choice.ts";
import { check, chosenModel, ledgerIn, scratchDir } from "./common.ts";

const HOLD_AFTER_REFUND_MS = 60_000;
const WAIT_FOR_REFUND_MS = 120_000;
const POLL_MS = 200;
const RUN_ID = "crash-in-tool";
const REFUND_REQUEST = "Order 1042: the V60 dripper is cracked, refund it.";
const SCRIPT_PATH = fileURLToPath(import.meta.url);

class CountingDesk extends SupportDesk {
  readonly #calls: string;
  readonly #holdAfterRefund: boolean;

  constructor(state: string, holdAfterRefund: boolean) {
    super(ORDERS_PATH, join(state, "refunds.json"), join(state, "cancellations.json"));
    this.#calls = join(state, "issue_refund.calls");
    this.#holdAfterRefund = holdAfterRefund;
  }

  override async refund(orderId: string, amountCents: number, reason: string, key: string): Promise<Record<string, unknown>> {
    const outcome = await super.refund(orderId, amountCents, reason, key);
    appendFileSync(this.#calls, `${key}\n`);
    if (this.#holdAfterRefund) {
      await sleep(HOLD_AFTER_REFUND_MS);
    }
    return outcome;
  }
}

async function act(state: string, holdAfterRefund: boolean, run: (agent: Agent) => Promise<RunResult>): Promise<RunResult> {
  const store = new SqliteStore(join(state, "runs.db"));
  const choice = chooseModel(process.env);
  try {
    return await run(buildAgent(new CountingDesk(state, holdAfterRefund), store, choice, providersFor(choice)));
  } finally {
    await store.close();
  }
}

async function main(): Promise<void> {
  chosenModel();
  const state = scratchDir();
  const callsPath = join(state, "issue_refund.calls");
  const asked = await act(state, false, (agent) => agent.run(REFUND_REQUEST, { runId: RUN_ID }));
  check(
    asked.status === "suspended" && asked.pendingApprovals.length > 0,
    `the refund waits for approval (${asked.reason ?? "no error"})`,
  );

  const approver = spawn(process.execPath, [SCRIPT_PATH, "approve", state, asked.pendingApprovals[0]?.callId ?? ""], {
    stdio: "inherit",
  });
  const exited = new Promise((resolve) => approver.once("exit", resolve));
  const deadline = Date.now() + WAIT_FOR_REFUND_MS;
  while (!existsSync(callsPath) && Date.now() < deadline) {
    await sleep(POLL_MS);
  }
  approver.kill("SIGKILL");
  await exited;
  check(ledgerIn(state).length === 1, "the refund was written before the process died");

  const crashed = await act(state, false, (agent) => agent.get(RUN_ID));
  check(crashed.status === "running", "the killed run is left running");

  const resumed = await act(state, false, (agent) => agent.resume(RUN_ID));
  console.log(resumed.output);
  const calls = readFileSync(callsPath, "utf8").trim().split("\n");
  check(resumed.status === "completed", "resume completes the run");
  check(calls.length === 2 && calls[0] === calls[1], `the tool ran twice with one key: ${calls[0]}`);
  check(ledgerIn(state).length === 1, "the idempotency key kept it to one refund");
}

const [mode, state, callId] = process.argv.slice(2);
if (mode === "approve" && state !== undefined && callId !== undefined) {
  await act(state, true, (agent) => agent.approve(RUN_ID, callId, { actor: "scenario" }));
} else {
  await main();
}
