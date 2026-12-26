import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, it } from "node:test";

import { SupportDesk } from "../src/desk.ts";

const dir = await mkdtemp(join(tmpdir(), "support-desk-"));
after(() => rm(dir, { recursive: true }));

it("a refund survives a restart and is not paid twice", async () => {
  const ordersPath = join(dir, "orders.json");
  await writeFile(
    ordersPath,
    JSON.stringify([
      {
        id: "1042",
        customer: "Petr Svoboda",
        status: "delivered",
        items: [
          { name: "Hario V60 dripper", quantity: 1, price_cents: 2490 },
          { name: "Colombia Huila 1 kg", quantity: 1, price_cents: 3890 },
        ],
      },
    ]),
  );
  const ledgerPath = join(dir, "state", "refunds.json");

  const first = await new SupportDesk(ordersPath, ledgerPath).refund("1042", 2490, "broken", "t/run/3");
  const restarted = new SupportDesk(ordersPath, ledgerPath);
  const again = await restarted.refund("1042", 2490, "broken", "t/run/3");

  const refunded = { status: "refunded", order_id: "1042", amount_cents: 2490 };
  assert.deepEqual(first, refunded);
  assert.deepEqual(again, refunded);
  assert.equal((await restarted.orderSummary("1042")).refundable_cents, 3890);
});
