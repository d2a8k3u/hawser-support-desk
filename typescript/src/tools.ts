import { tool, type Tool } from "hawser-agents";

import type { SupportDesk } from "./desk.ts";

export function lookupOrderTool(desk: SupportDesk): Tool {
  return tool({
    name: "lookup_order",
    description: "Look up an order: status, items, total and what can still be refunded, in euro cents.",
    parameters: {
      type: "object",
      properties: { order_id: { type: "string" } },
      required: ["order_id"],
      additionalProperties: false,
    },
    redact: ["/email"],
    execute: async ({ order_id }) => desk.orderSummary(String(order_id)),
  });
}

export function issueRefundTool(desk: SupportDesk): Tool {
  return tool({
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
}

export function cancelOrderTool(desk: SupportDesk): Tool {
  return tool({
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
}

export function issueVoucherTool(desk: SupportDesk): Tool {
  return tool({
    name: "issue_voucher",
    description: "Issue a store-credit voucher for a late parcel, in euro cents. A person approves it.",
    parameters: {
      type: "object",
      properties: { order_id: { type: "string" }, amount_cents: { type: "integer" } },
      required: ["order_id", "amount_cents"],
      additionalProperties: false,
    },
    requiresApproval: true,
    atMostOnce: true,
    execute: async ({ order_id, amount_cents }) => desk.issueVoucher(String(order_id), Number(amount_cents)),
  });
}

export function quoteReturnTool(desk: SupportDesk): Tool {
  return tool({
    name: "quote_return",
    description: "Work out whether an order can be returned and the refund it would get.",
    parameters: {
      type: "object",
      properties: { order_id: { type: "string" }, reason: { type: "string" } },
      required: ["order_id", "reason"],
      additionalProperties: false,
    },
    execute: async ({ order_id, reason }) => desk.quoteReturn(String(order_id), String(reason)),
  });
}
