import { Agent, tool, type ApprovalAuthorizer, type Providers, type Store } from "hawser-agents";

import type { SupportDesk } from "./desk.ts";
import type { ModelChoice } from "./model-choice.ts";

const INSTRUCTIONS = `You are the customer support agent of Kotva Coffee, a small online coffee shop.
Look up the order before you say anything about it.
Tools work in euro cents; write amounts to the customer in euros.
Offer a refund only for a delivered order and never more than its refundable_cents.
For a damaged, missing or wrong item, refund that item's price times the affected quantity.
To refund, call issue_refund with a short reason. A person approves every refund before it is paid.
Cancel an order only if the customer asks for it and its status is paid; its full total is returned.
To cancel, call cancel_order with a short reason. A person approves every cancellation first.
If a refund or cancellation is denied, tell the customer why, politely.
State only what the tools returned; never promise how or when the money arrives.
Reply in the customer's language, in at most four sentences.`;

export function buildAgent(
  desk: SupportDesk,
  store: Store,
  choice: ModelChoice,
  providers: Providers,
  approvalAuthorizer?: ApprovalAuthorizer,
): Agent {
  const lookupOrder = tool({
    name: "lookup_order",
    description: "Look up an order: status, items, total and what can still be refunded, in euro cents.",
    parameters: {
      type: "object",
      properties: { order_id: { type: "string" } },
      required: ["order_id"],
      additionalProperties: false,
    },
    execute: async ({ order_id }) => desk.orderSummary(String(order_id)),
  });

  const issueRefund = tool({
    name: "issue_refund",
    description: "Refund part or all of a delivered order, in euro cents. A person approves it first.",
    parameters: {
      type: "object",
      properties: {
        order_id: { type: "string" },
        amount_cents: { type: "integer" },
        reason: { type: "string" },
      },
      required: ["order_id", "amount_cents", "reason"],
      additionalProperties: false,
    },
    requiresApproval: true,
    execute: async ({ order_id, amount_cents, reason }, ctx) =>
      desk.refund(String(order_id), Number(amount_cents), String(reason), ctx.idempotencyKey),
  });

  const cancelOrder = tool({
    name: "cancel_order",
    description: "Cancel a paid order before it ships and return its full total. A person approves it.",
    parameters: {
      type: "object",
      properties: { order_id: { type: "string" }, reason: { type: "string" } },
      required: ["order_id", "reason"],
      additionalProperties: false,
    },
    requiresApproval: true,
    execute: async ({ order_id, reason }, ctx) => desk.cancel(String(order_id), String(reason), ctx.idempotencyKey),
  });

  return new Agent({
    name: "support-desk",
    model: choice.model,
    instructions: INSTRUCTIONS,
    tools: [lookupOrder, issueRefund, cancelOrder],
    store,
    models: choice.models,
    providers,
    approvalAuthorizer,
  });
}
