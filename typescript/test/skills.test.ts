import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { copyFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { ApprovalUnauthorized, RunCancelled } from "hawser-agents";

import { PARCELS_PATH, TRACK_PARCEL, parcelCarrier } from "../src/carrier.ts";
import { SupportDesk } from "../src/desk.ts";
import { returnRequest } from "../src/returns.ts";
import { VOUCHER_LIMIT_CENTS } from "../src/vouchers.ts";
import { withAgent, withReturnWorkflow, writeOrders } from "./running.ts";
import { askToCall, startScriptedModel } from "./scripted-model.ts";

const FLAKY_CARRIER_PATH = fileURLToPath(new URL("./flaky-carrier.ts", import.meta.url));

const { choice, stop } = await startScriptedModel();
after(stop);

let dir: string;
let ordersPath: string;
let desk: SupportDesk;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "support-desk-"));
  ordersPath = await writeOrders(dir);
  desk = new SupportDesk(ordersPath, dir);
});
afterEach(() => rm(dir, { recursive: true }));

class DeskThatHangsAfterTheVoucher extends SupportDesk {
  readonly issued = Promise.withResolvers<void>();
  readonly released = Promise.withResolvers<void>();

  override async issueVoucher(orderId: string, amountCents: number): Promise<Record<string, unknown>> {
    const outcome = await super.issueVoucher(orderId, amountCents);
    this.issued.resolve();
    await this.released.promise;
    return outcome;
  }
}

it("tracking survives a crash of the carrier server", async () => {
  const parcelsPath = join(dir, "parcels.json");
  await copyFile(PARCELS_PATH, parcelsPath);
  const carrier = parcelCarrier(FLAKY_CARRIER_PATH, parcelsPath);

  const tracked = await withAgent({ dir, desk, choice, carrier }, (agent) =>
    agent.run(askToCall(TRACK_PARCEL, { order_id: "1043" })),
  );

  assert.match(tracked.output ?? "", /Brno depot/);
  assert.equal(existsSync(`${parcelsPath}.crashed`), true);
});

it("the support agent passes a brewing question to the barista", async () => {
  const answered = await withAgent({ dir, desk, choice }, (agent) =>
    agent.run(askToCall("barista", { input: "How fine for a V60?" })),
  );

  assert.deepEqual(answered.children.map((child) => child.agent), ["barista"]);
  assert.match(answered.output ?? "", /Heard: How fine for a V60\?/);
});

it("a voucher is not issued again when its run is interrupted", async () => {
  const hanging = new DeskThatHangsAfterTheVoucher(ordersPath, dir);
  await withAgent({ dir, desk: hanging, choice }, async (agent) => {
    const request = askToCall("issue_voucher", { order_id: "1043", amount_cents: 500 });
    const asked = await agent.run(request, { runId: "late-parcel" });
    const interruption = new AbortController();
    const approval = agent.approve("late-parcel", asked.pendingApprovals[0]?.callId ?? "", {
      signal: interruption.signal,
    });
    await Promise.race([hanging.issued.promise, approval]);
    interruption.abort();
    await assert.rejects(approval, RunCancelled);
    hanging.released.resolve();
  });

  const resumed = await withAgent({ dir, desk, choice }, (agent) => agent.resume("late-parcel"));

  assert.equal(resumed.status, "completed");
  assert.match(resumed.output ?? "", /interrupted/);
  assert.equal(JSON.parse(await readFile(join(dir, "vouchers.json"), "utf8")).length, 1);
});

describe("a voucher is issued only up to the limit", () => {
  const cases = [
    { amountCents: VOUCHER_LIMIT_CENTS, rejection: undefined },
    { amountCents: VOUCHER_LIMIT_CENTS + 1, rejection: "exceeds_limit" },
    { amountCents: 0, rejection: "invalid_amount" },
  ];

  for (const { amountCents, rejection } of cases) {
    it(`${amountCents} cents: ${rejection ?? "issued"}`, async () => {
      const outcome = await desk.issueVoucher("1043", amountCents);

      assert.equal(outcome["rejection"], rejection);
      assert.equal(existsSync(join(dir, "vouchers.json")), rejection === undefined);
    });
  }
});

it("a return of a delivered order is refunded once a supervisor approves", async () => {
  await withReturnWorkflow({ dir, desk, choice, carrier: parcelCarrier() }, async (workflow) => {
    const asked = await workflow.run(returnRequest("1042", "wrong grinder"), { runId: "return" });
    assert.deepEqual(
      asked.pendingApprovals.map((approval) => approval.arguments),
      [{ order_id: "1042", amount_cents: 24900, reason: "wrong grinder" }],
    );
    const callId = asked.pendingApprovals[0]?.callId ?? "";
    await assert.rejects(workflow.approve("return", callId, { actor: "clerk" }), ApprovalUnauthorized);

    const done = await workflow.approve("return", callId, { actor: "boss" });
    assert.equal(done.status, "completed");
    assert.match(done.output ?? "", /refunded/);
    assert.match(done.output ?? "", /Olomouc/);
  });

  const refunds = JSON.parse(await readFile(join(dir, "refunds.json"), "utf8"));
  assert.deepEqual(refunds.map((refund: { amount_cents: number }) => refund.amount_cents), [24900]);
});

it("a return of an undelivered order is answered without a refund", async () => {
  const done = await withReturnWorkflow({ dir, desk, choice, carrier: parcelCarrier() }, (workflow) =>
    workflow.run(returnRequest("1043", "changed my mind")),
  );

  assert.equal(done.status, "completed");
  assert.match(done.output ?? "", /delayed/);
  assert.equal(existsSync(join(dir, "refunds.json")), false);
});
