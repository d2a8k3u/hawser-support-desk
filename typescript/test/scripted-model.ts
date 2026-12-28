import { createServer } from "node:http";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { json } from "node:stream/consumers";

import type { ModelChoice } from "../src/model-choice.ts";

const MODEL = "local:scripted";
const CALL_COMMAND = "call ";

type ChatMessage = { readonly role: string; readonly content: string };
type ChatRequest = { readonly messages: readonly ChatMessage[] };

export function askToCall(tool: string, args: Readonly<Record<string, unknown>>): string {
  return `${CALL_COMMAND}${tool} ${JSON.stringify(args)}`;
}

export async function startScriptedModel(): Promise<{ readonly choice: ModelChoice; readonly stop: () => void }> {
  const server = createServer(async (request, response) => {
    const { messages } = (await json(request)) as ChatRequest;
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify(completion(messages)));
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

function completion(messages: readonly ChatMessage[]): Record<string, unknown> {
  const message = replyTo(messages.at(-1) ?? { role: "user", content: "" });
  return {
    choices: [{ index: 0, message, finish_reason: "tool_calls" in message ? "tool_calls" : "stop" }],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  };
}

function replyTo({ role, content }: ChatMessage): Record<string, unknown> {
  if (role !== "user" || !content.startsWith(CALL_COMMAND)) {
    return { role: "assistant", content: `Heard: ${content}` };
  }
  const command = content.slice(CALL_COMMAND.length);
  const nameEnd = command.indexOf(" ");
  const call = { name: command.slice(0, nameEnd), arguments: command.slice(nameEnd + 1) };
  return { role: "assistant", content: null, tool_calls: [{ id: "call-1", type: "function", function: call }] };
}
