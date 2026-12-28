import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { SUPERVISOR_LIMIT_CENTS, mayDecide, supervisorsFrom } from "../src/approvals.ts";

describe("only a supervisor approves a refund over the limit", () => {
  const atLimit = { order_id: "1042", amount_cents: SUPERVISOR_LIMIT_CENTS };
  const overLimit = { order_id: "1042", amount_cents: SUPERVISOR_LIMIT_CENTS + 1 };
  const cases = [
    { name: "clerk approves at the limit", tool: "issue_refund", args: atLimit, approved: true, actor: "clerk", allowed: true },
    { name: "clerk approves over it", tool: "issue_refund", args: overLimit, approved: true, actor: "clerk", allowed: false },
    { name: "boss approves over it", tool: "issue_refund", args: overLimit, approved: true, actor: "boss", allowed: true },
    { name: "clerk denies over it", tool: "issue_refund", args: overLimit, approved: false, actor: "clerk", allowed: true },
    { name: "clerk approves a cancellation", tool: "cancel_order", args: { order_id: "1046" }, approved: true, actor: "clerk", allowed: true },
  ];

  for (const { name, tool, args, approved, actor, allowed } of cases) {
    it(`${name}: ${allowed ? "allowed" : "refused"}`, () => {
      const attempt = {
        tenant: "default",
        runId: "run",
        holderRunId: "run",
        request: { callId: "call-1", tool, arguments: args },
        approved,
        actor,
      };

      assert.equal(mayDecide(attempt, new Set(["boss"])), allowed);
    });
  }
});

describe("supervisors are read from a comma-separated list", () => {
  const cases = [
    { value: undefined, expected: [] },
    { value: "", expected: [] },
    { value: "boss, lead,", expected: ["boss", "lead"] },
  ];

  for (const { value, expected } of cases) {
    it(`${value}`, () => {
      assert.deepEqual([...supervisorsFrom({ SUPPORT_DESK_SUPERVISORS: value })], expected);
    });
  }
});
