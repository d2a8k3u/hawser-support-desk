import { join } from "node:path";

import { SqliteStore } from "hawser-agents";

import { parcelCarrier } from "../src/carrier.ts";
import { providersFor } from "../src/model-choice.ts";
import { buildReturnWorkflow, returnRequest } from "../src/returns.ts";
import { check, chosenModel, deskIn, ledgerIn, scratchDir } from "./common.ts";

const state = scratchDir();
const choice = chosenModel();
const store = new SqliteStore(join(state, "runs.db"));
const workflow = buildReturnWorkflow(deskIn(state), store, choice, providersFor(choice), parcelCarrier());
try {
  const refused = await workflow.run(returnRequest("1043", "I changed my mind"));
  console.log(JSON.parse(refused.output ?? '""'));
  check(refused.status === "completed", "a parcel still on its way is answered right away");
  check(ledgerIn(state).length === 0, "and nothing is refunded");

  const asked = await workflow.run(returnRequest("1041", "I ordered the wrong coffee"));
  check(
    asked.pendingApprovals.map((approval) => approval.tool).join() === "issue_refund",
    `a delivered order waits for approval (${asked.reason ?? "no error"})`,
  );
  const callId = asked.pendingApprovals[0]?.callId ?? "";
  const done = await workflow.approve(asked.runId, callId, { actor: "scenario" });
  console.log(JSON.parse(done.output ?? '""'));
  check(done.status === "completed", "the customer gets a reply after approval");
  const refunds = ledgerIn(state).map((entry) => `${entry.order_id}:${entry.amount_cents}`);
  check(refunds.join() === "1041:2980", "the whole order 1041 is refunded");
} finally {
  await workflow.close();
  await store.close();
}
