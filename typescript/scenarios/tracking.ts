import { join } from "node:path";

import { SqliteStore } from "hawser-agents";

import { buildAgent } from "../src/agent.ts";
import { parcelCarrier } from "../src/carrier.ts";
import { providersFor } from "../src/model-choice.ts";
import { check, chosenModel, deskIn, entriesIn, scratchDir } from "./common.ts";

const state = scratchDir();
const choice = chosenModel();
const store = new SqliteStore(join(state, "runs.db"));
const agent = buildAgent(deskIn(state), store, choice, providersFor(choice), { carrier: parcelCarrier() });
try {
  const tracked = await agent.run("Where is the parcel of my order 1043 right now?");
  console.log(tracked.output);
  check(tracked.output?.includes("Brno") ?? false, "the reply names the depot the carrier reports");

  const asked = await agent.run("My order 1043 is late. I would like some compensation, please.");
  check(
    asked.pendingApprovals.map((approval) => approval.tool).join() === "issue_voucher",
    `the voucher waits for approval (${asked.reason ?? "no error"})`,
  );
  const done = await agent.approve(asked.runId, asked.pendingApprovals[0]?.callId ?? "", { actor: "scenario" });
  console.log(done.output);
  const [voucher] = entriesIn<{ readonly code: string }>(state, "vouchers.json");
  check(voucher !== undefined && (done.output?.includes(voucher.code) ?? false), "the customer gets the voucher code");
} finally {
  await agent.close();
  await store.close();
}
