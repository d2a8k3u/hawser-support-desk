import {
  Agent,
  Workflow,
  agentStep,
  branch,
  parallel,
  toolStep,
  whenCase,
  type ApprovalAuthorizer,
  type McpStdio,
  type Providers,
  type Store,
} from "hawser-agents";

import { TRACK_PARCEL } from "./carrier.ts";
import type { SupportDesk } from "./desk.ts";
import type { ModelChoice } from "./model-choice.ts";
import { issueRefundTool, quoteReturnTool } from "./tools.ts";

const REPLY_INSTRUCTIONS = `You write to a customer of Kotva Coffee, a small online coffee shop, who asked to return an order.
You get JSON: quote says whether the order could be returned, parcel where it is,
and refund, if present, what happened to the refund.
Without a refund, explain that only a delivered order that is not fully refunded can be returned.
Amounts are in euro cents; write them in euros.
State only what the JSON says, in at most three sentences.`;

const IS_ELIGIBLE = { type: "object", properties: { eligible: { enum: [true] } }, required: ["eligible"] };

export function returnRequest(orderId: string, reason: string): Record<string, Record<string, string>> {
  return { request: { order_id: orderId, reason }, parcel: { order_id: orderId } };
}

export function buildReturnWorkflow(
  desk: SupportDesk,
  store: Store,
  choice: ModelChoice,
  providers: Providers,
  carrier: McpStdio,
  approvalAuthorizer?: ApprovalAuthorizer,
): Workflow {
  const writer = new Agent({
    name: "return-writer",
    model: choice.model,
    instructions: REPLY_INSTRUCTIONS,
    models: choice.models,
    providers,
  });
  const quote = toolStep("quote", quoteReturnTool(desk), { input: "/input/request" });
  const parcel = toolStep("parcel", TRACK_PARCEL, { input: "/input/parcel" });
  const refund = toolStep("refund", issueRefundTool(desk), { input: "/steps/quote/refund" });
  return new Workflow({
    name: "return",
    steps: [
      parallel("checks", [quote, parcel]),
      branch("decision", { cases: [whenCase(IS_ELIGIBLE, [refund], { at: "/steps/quote" })] }),
      agentStep("reply", writer, { input: "/steps" }),
    ],
    permissions: { allow: [{ tool: "quote_return" }, { tool: "issue_refund" }, { tool: TRACK_PARCEL }] },
    store,
    mcp: [carrier],
    approvalAuthorizer,
  });
}
