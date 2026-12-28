import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";

import { SupportDesk } from "../src/desk.ts";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "support-desk-"));
});
afterEach(() => rm(dir, { recursive: true }));

function openDesk(): SupportDesk {
  const state = join(dir, "state");
  return new SupportDesk(join(dir, "orders.json"), join(state, "refunds.json"), join(state, "cancellations.json"));
}

async function writeOrder(id: string, status: string): Promise<void> {
  const order = {
    id,
    customer: "Petr Svoboda",
    status,
    items: [
      { name: "Hario V60 dripper", quantity: 1, price_cents: 2490 },
      { name: "Colombia Huila 1 kg", quantity: 1, price_cents: 3890 },
    ],
  };
  await writeFile(join(dir, "orders.json"), JSON.stringify([order]));
}

it("a refund survives a restart and is not paid twice", async () => {
  await writeOrder("1042", "delivered");

  const first = await openDesk().refund("1042", 2490, "broken", "t/run/3");
  const restarted = openDesk();
  const again = await restarted.refund("1042", 2490, "broken", "t/run/3");

  const refunded = { status: "refunded", order_id: "1042", amount_cents: 2490 };
  assert.deepEqual(first, refunded);
  assert.deepEqual(again, refunded);
  assert.equal((await restarted.orderSummary("1042")).refundable_cents, 3890);
});

it("a cancellation survives a restart and is not repeated", async () => {
  await writeOrder("1046", "paid");

  const first = await openDesk().cancel("1046", "ordered by mistake", "t/run/3");
  const restarted = openDesk();
  const repeatedCall = await restarted.cancel("1046", "ordered by mistake", "t/run/3");
  const secondRequest = await restarted.cancel("1046", "ordered by mistake", "t/run/5");

  assert.deepEqual(first, { status: "cancelled", order_id: "1046", amount_cents: 6380 });
  assert.equal((await restarted.orderSummary("1046")).status, "cancelled");
  assert.deepEqual(repeatedCall, first);
  assert.deepEqual(secondRequest, { status: "rejected", rejection: "not_cancellable", order_status: "cancelled" });
  assert.equal(JSON.parse(await readFile(join(dir, "state", "cancellations.json"), "utf8")).length, 1);
});
