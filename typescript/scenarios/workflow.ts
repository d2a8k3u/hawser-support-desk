import { join } from "node:path";

import { SqliteStore, Workflow, agentStep, forEach } from "hawser-agents";

import { buildAgent } from "../src/agent.ts";
import { providersFor } from "../src/model-choice.ts";
import { check, chosenModel, deskIn, ledgerIn, scratchDir } from "./common.ts";

const TICKETS = [
  { message: "Order 1041: both bags arrived fine. How should I store the coffee?" },
  { message: "Order 1042: the V60 dripper arrived cracked, please refund it." },
  { message: "Order 1043: where is my parcel?" },
];

const state = scratchDir();
const choice = chosenModel();
const store = new SqliteStore(join(state, "runs.db"));
const support = buildAgent(deskIn(state), store, choice, providersFor(choice));
const batch = new Workflow({
  name: "ticket-batch",
  steps: [forEach("answers", "/input/tickets", agentStep("answer", support, { input: "/item/message" }))],
  maxConcurrency: 3,
  onFailure: "collect",
  store,
});
try {
  const result = await batch.run({ tickets: TICKETS });
  check(result.status === "suspended", "the batch waits for one approval");
  check(result.children.length === 3, "every ticket ran as its own child run");
  const waiting = result.children.flatMap((child) => child.approvals);
  check(waiting.length === 1, "exactly one ticket asks for a refund");

  const done = await batch.approve(result.runId, waiting[0]?.callId ?? "", { actor: "scenario" });
  check(done.status === "completed", "the batch completes after approval");
  const answers: unknown[] = JSON.parse(done.output ?? "[]");
  for (const answer of answers) {
    console.log("-", JSON.stringify(answer));
  }
  check(
    answers.length === 3 && answers.every((answer) => typeof answer === "object" && answer !== null && "ok" in answer),
    "all three answers are ok",
  );
  const refunds = ledgerIn(state).map((entry) => `${entry.order_id}:${entry.amount_cents}`);
  check(refunds.join() === "1042:2490", "only the dripper of 1042 is refunded");
} finally {
  await store.close();
}
