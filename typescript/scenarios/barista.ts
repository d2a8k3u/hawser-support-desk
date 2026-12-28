import { join } from "node:path";

import { SqliteStore } from "hawser-agents";

import { buildAgent } from "../src/agent.ts";
import { providersFor } from "../src/model-choice.ts";
import { check, chosenModel, deskIn, scratchDir } from "./common.ts";

const state = scratchDir();
const choice = chosenModel();
const store = new SqliteStore(join(state, "runs.db"));
const agent = buildAgent(deskIn(state), store, choice, providersFor(choice));
const called: string[] = [];
let baristaText = "";
let status: string | undefined;
try {
  for await (const event of agent.streamEvents("How fine do I grind for a V60?", { children: true })) {
    if (event.type === "tool_call_start") {
      called.push(event.name);
    } else if (event.type === "child" && event.path.join() === "barista" && event.event.type === "text_delta") {
      process.stdout.write(event.event.text);
      baristaText += event.event.text;
    } else if (event.type === "done") {
      status = event.result.status;
    }
  }
  process.stdout.write("\n");
  check(called.includes("barista"), "the support agent asks the barista");
  check(baristaText !== "", "the barista's answer streams through the support agent");
  check(status === "completed", "the support agent replies");
} finally {
  await agent.close();
  await store.close();
}
