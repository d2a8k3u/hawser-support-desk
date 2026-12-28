import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { cancelOrder } from "../src/cancellations.ts";

describe("only a paid order is cancelled and its full total returned", () => {
  const cancellation = { key: "call-1", orderId: "1046", amountCents: 5000, reason: "ordered by mistake" };
  const cases = [
    { status: "paid", expected: { kind: "cancelled", cancellation, cancellations: [cancellation] } },
    { status: "shipped", expected: { kind: "not_cancellable", orderStatus: "shipped" } },
  ] as const;

  for (const { status, expected } of cases) {
    it(`${status}: ${expected.kind}`, () => {
      const order = {
        id: "1046",
        customer: "Marek Horak",
        email: "marek@example.com",
        status,
        items: [
          { name: "Hario V60 dripper", quantity: 2, priceCents: 2000 },
          { name: "Filters", quantity: 1, priceCents: 1000 },
        ],
      };

      assert.deepEqual(cancelOrder(order, [], "call-1", "ordered by mistake"), expected);
    });
  }
});
