import { subscribe } from "node:diagnostics_channel";

import { Agent, Providers } from "hawser-agents";

import { check, chosenModel } from "./common.ts";

const UNREACHABLE_MODEL = "openai:offline";
const UNREACHABLE_SERVER = { baseUrl: "http://127.0.0.1:9/v1", apiKey: "unreachable-key" };

const events: string[] = [];
subscribe("hawser-agents.log", (message) => {
  if (typeof message === "object" && message !== null && "event" in message) {
    events.push(String(message.event));
  }
});

const choice = chosenModel();
const agent = new Agent({
  name: "fallback-check",
  model: UNREACHABLE_MODEL,
  instructions: "Answer in one short sentence.",
  fallback: [choice.model],
  models: { ...choice.models, [UNREACHABLE_MODEL]: { contextWindow: 32_768, maxOutputTokens: 1_024 } },
  providers: new Providers({ openai: UNREACHABLE_SERVER, local: choice.local }),
  retry: { maxRetries: 1, baseMs: 50, capMs: 100 },
});
const result = await agent.run("Name one coffee growing country.");
console.log(result.output);

check(result.status === "completed", "run completes although the first model is down");
check(events.includes("model_retry"), "the unreachable model was retried first");
check(events.includes("model_fallback"), `the run fell back to ${choice.model}`);
