import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { issueRefund, refundableCents, type Order, type OrderStatus, type Refund } from "../src/refunds.ts";

const TOTAL_CENTS = 5000;

function order(status: OrderStatus = "delivered"): Order {
  return {
    id: "1042",
    customer: "Petr Svoboda",
    email: "petr@example.com",
    status,
    items: [
      { name: "Hario V60 dripper", quantity: 2, priceCents: 2000 },
      { name: "Filters", quantity: 1, priceCents: 1000 },
    ],
  };
}

function earlierRefund(amountCents: number): Refund {
  return { key: "earlier", orderId: "1042", amountCents, reason: "damaged" };
}

describe("issueRefund applies the refund policy", () => {
  const cases = [
    { status: "delivered", refundedBefore: 0, amountCents: TOTAL_CENTS, rejection: undefined },
    { status: "delivered", refundedBefore: 0, amountCents: TOTAL_CENTS + 1, rejection: "exceeds_refundable" },
    { status: "delivered", refundedBefore: 2000, amountCents: TOTAL_CENTS - 2000 + 1, rejection: "exceeds_refundable" },
    { status: "shipped", refundedBefore: 0, amountCents: 100, rejection: "not_delivered" },
    { status: "delivered", refundedBefore: 0, amountCents: 0, rejection: "invalid_amount" },
  ] as const;

  for (const { status, refundedBefore, amountCents, rejection } of cases) {
    it(`${status}, ${refundedBefore} refunded before, ${amountCents} asked: ${rejection ?? "issued"}`, () => {
      const ledger = refundedBefore > 0 ? [earlierRefund(refundedBefore)] : [];

      const outcome = issueRefund(order(status), ledger, "call-1", amountCents, "damaged");

      if (rejection === undefined) {
        const refund = { key: "call-1", orderId: "1042", amountCents, reason: "damaged" };
        assert.deepEqual(outcome, { kind: "issued", refund, ledger: [refund] });
      } else {
        assert.equal(outcome.kind === "rejected" && outcome.rejection, rejection);
      }
    });
  }
});

describe("refundableCents counts only delivered orders minus earlier refunds", () => {
  const cases = [
    { status: "shipped", refundedBefore: 0, expectedCents: 0 },
    { status: "delivered", refundedBefore: 2000, expectedCents: 3000 },
  ] as const;

  for (const { status, refundedBefore, expectedCents } of cases) {
    it(`${status} with ${refundedBefore} refunded before`, () => {
      assert.equal(refundableCents(order(status), [earlierRefund(refundedBefore)]), expectedCents);
    });
  }
});

it("reissuing the same call returns the original refund without paying twice", () => {
  const first = issueRefund(order(), [], "call-1", TOTAL_CENTS, "damaged");
  assert.equal(first.kind, "issued");
  if (first.kind !== "issued") return;

  const again = issueRefund(order(), first.ledger, "call-1", TOTAL_CENTS, "damaged");

  assert.deepEqual(again, first);
});
