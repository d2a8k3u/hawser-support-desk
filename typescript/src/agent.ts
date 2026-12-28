import type { Tracer } from "@opentelemetry/api";
import {
  Agent,
  type ApprovalAuthorizer,
  type McpStdio,
  type Memory,
  type Providers,
  type Store,
} from "hawser-agents";

import { TRACK_PARCEL } from "./carrier.ts";
import type { SupportDesk } from "./desk.ts";
import type { ModelChoice } from "./model-choice.ts";
import { cancelOrderTool, issueRefundTool, issueVoucherTool, lookupOrderTool } from "./tools.ts";

const INSTRUCTIONS = `You are the customer support agent of Kotva Coffee, a small online coffee shop.
Look up the order before you say anything about it.
If you have a parcel tracking tool, track the parcel of a shipped order before you say where it is.
Tools work in euro cents; write amounts to the customer in euros.
Offer a refund only for a delivered order and never more than its refundable_cents.
For a damaged, missing or wrong item, refund that item's price times the affected quantity.
To refund, call issue_refund with a short reason. A person approves every refund before it is paid.
Cancel an order only if the customer asks for it and its status is paid; its full total is returned.
To cancel, call cancel_order with a short reason. A person approves every cancellation first.
If a parcel is delayed and the customer wants compensation, call issue_voucher once for 500 cents.
A person approves every voucher first. Give the customer the voucher code the tool returns.
If the voucher call was interrupted, do not repeat it; say that a colleague will check it.
If a refund, cancellation or voucher is denied, tell the customer why, politely.
Ask the barista about brewing, grinding or storing coffee instead of answering yourself.
If you have memory tools, search them for the customer's preferences before you answer about coffee,
and save a preference the customer tells you. Never save order details, contacts or payment data.
State only what the tools returned; never promise how or when the money arrives.
Reply in the language the customer wrote in, whatever their name, in at most four sentences.`;

const BARISTA_INSTRUCTIONS = `You are the barista of Kotva Coffee, a small online coffee shop.
Answer one question about brewing, grinding or storing coffee, in at most two sentences.`;

const PERMISSIONS = {
  allow: [
    { tool: "lookup_order" },
    { tool: "issue_refund" },
    { tool: "cancel_order" },
    { tool: "issue_voucher" },
    { tool: "barista" },
    { tool: TRACK_PARCEL },
    { tool: "memory_search" },
    { tool: "memory_write" },
  ],
};

export type AgentExtras = {
  readonly approvalAuthorizer?: ApprovalAuthorizer;
  readonly carrier?: McpStdio;
  readonly memory?: Memory;
  readonly tracer?: Tracer;
};

export function buildAgent(
  desk: SupportDesk,
  store: Store,
  choice: ModelChoice,
  providers: Providers,
  { approvalAuthorizer, carrier, memory, tracer }: AgentExtras = {},
): Agent {
  const barista = new Agent({
    name: "barista",
    model: choice.model,
    instructions: BARISTA_INSTRUCTIONS,
    models: choice.models,
    providers,
    tracer,
  });
  return new Agent({
    name: "support-desk",
    model: choice.model,
    instructions: INSTRUCTIONS,
    tools: [
      lookupOrderTool(desk),
      issueRefundTool(desk),
      cancelOrderTool(desk),
      issueVoucherTool(desk),
      barista.asTool({ description: "Ask one question about brewing, grinding or storing." }),
    ],
    mcp: carrier === undefined ? [] : [carrier],
    permissions: PERMISSIONS,
    store,
    models: choice.models,
    providers,
    approvalAuthorizer,
    memory,
    tracer,
  });
}
