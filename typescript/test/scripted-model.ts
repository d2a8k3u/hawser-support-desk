import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { json } from "node:stream/consumers";

import type { ModelChoice } from "../src/model-choice.ts";

const MODEL = "local:scripted";
const REFUND_COMMAND = "refund ";
export const ORDER_ID = "1042";

type ChatRequest = { readonly messages: readonly { readonly role: string; readonly content: string }[] };

export async function startScriptedModel(): Promise<{ readonly choice: ModelChoice; readonly stop: () => void }> {
  const server = createServer(async (request, response) => {
    const { messages } = (await json(request)) as ChatRequest;
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify(replyTo(messages)));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return {
    choice: {
      model: MODEL,
      models: { [MODEL]: { contextWindow: 32_768, maxOutputTokens: 1_024 } },
      local: { baseUrl: `http://127.0.0.1:${port}/v1` },
    },
    stop: () => {
      server.close();
      server.closeAllConnections();
    },
  };
}

function replyTo(messages: ChatRequest["messages"]): Record<string, unknown> {
  const last = messages.at(-1);
  const isRefund = last?.role === "user" && last.content.startsWith(REFUND_COMMAND);
  const message = isRefund
    ? refundCall(Number(last.content.slice(REFUND_COMMAND.length)))
    : { role: "assistant", content: "Done." };
  return {
    choices: [{ index: 0, message, finish_reason: isRefund ? "tool_calls" : "stop" }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  };
}

function refundCall(amountCents: number): Record<string, unknown> {
  const args = { order_id: ORDER_ID, amount_cents: amountCents, reason: "damaged" };
  return {
    role: "assistant",
    content: null,
    tool_calls: [
      { id: "call-1", type: "function", function: { name: "issue_refund", arguments: JSON.stringify(args) } },
    ],
  };
}
