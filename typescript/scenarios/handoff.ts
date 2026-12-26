import { join } from "node:path";

import { Agent, SqliteStore } from "hawser-agents";

import { buildAgent } from "../src/agent.ts";
import { providersFor } from "../src/model-choice.ts";
import { check, chosenModel, deskIn, ledgerIn, scratchDir } from "./common.ts";

const FRONT_DESK_INSTRUCTIONS = `You are the front desk of Kotva Coffee, a small online coffee shop.
Answer questions about coffee, brewing and products yourself, in at most three sentences.
Hand every question about an existing order, a delivery or a refund to support-desk.`;

const state = scratchDir();
const choice = chosenModel();
const store = new SqliteStore(join(state, "runs.db"));
const providers = providersFor(choice);
const support = buildAgent(deskIn(state), store, choice, providers);
const frontDesk = new Agent({
  name: "front-desk",
  model: choice.model,
  instructions: FRONT_DESK_INSTRUCTIONS,
  handoffs: [support],
  permissions: { allow: [{ tool: "handoff__support-desk" }] },
  store,
  models: choice.models,
  providers,
});
try {
  const advice = await frontDesk.run("What grind size should I use for a V60?");
  console.log(advice.output);
  check(advice.status === "completed", "the front desk answers a brewing question");
  check(advice.handedOffTo.length === 0, "a brewing question is not handed off");

  const claim = await frontDesk.run("Order 1045: one Brazil bag arrived split open, refund it.");
  check(claim.handedOffTo.length > 0, `the claim was handed off: ${claim.handedOffTo.join()}`);
  check(
    claim.status === "suspended" && claim.pendingApprovals.length > 0,
    `the support agent stops for approval (${claim.reason ?? "no error"})`,
  );
  const approval = claim.pendingApprovals[0];
  check(approval?.tool === "issue_refund", `it asks for ${JSON.stringify(approval?.arguments)}`);

  const done = await frontDesk.approve(claim.runId, approval?.callId ?? "", { actor: "scenario" });
  console.log(done.output);
  check(done.status === "completed", "the run completes after approval");
  const refunds = ledgerIn(state).map((entry) => `${entry.order_id}:${entry.amount_cents}`);
  check(refunds.join() === "1045:2990", "one bag of 1045 is refunded");
} finally {
  await store.close();
}
