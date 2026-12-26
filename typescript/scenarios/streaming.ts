import { join } from "node:path";

import { SqliteStore, type RunResult, type StreamEvent } from "hawser-agents";

import { buildAgent } from "../src/agent.ts";
import { providersFor } from "../src/model-choice.ts";
import { check, chosenModel, deskIn, scratchDir } from "./common.ts";

const REFUND_REQUEST = "Order 1042: the V60 dripper is cracked, refund it.";

type Streamed = { readonly text: string; readonly deltas: number; readonly result: RunResult };

async function consume(events: AsyncIterable<StreamEvent>): Promise<Streamed> {
  let text = "";
  let deltas = 0;
  for await (const event of events) {
    if (event.type === "text_delta") {
      process.stdout.write(event.text);
      text += event.text;
      deltas += 1;
    } else if (event.type === "restart" || event.type === "step_end") {
      text = "";
    } else {
      process.stdout.write("\n");
      return { text, deltas, result: event.result };
    }
  }
  throw new Error("stream ended without done");
}

const state = scratchDir();
const choice = chosenModel();
const store = new SqliteStore(join(state, "runs.db"));
const agent = buildAgent(deskIn(state), store, choice, providersFor(choice));
try {
  const status = await consume(agent.stream("Hi, where is my order 1043 now?"));
  check(status.result.status === "completed", "status question completes");
  check(status.deltas > 1, `reply arrived in ${status.deltas} pieces`);
  check(status.text === status.result.output, "text after the last step end equals the run output");

  const refund = await consume(agent.stream(REFUND_REQUEST));
  check(refund.result.status === "suspended", "streamed refund request stops for approval");
  check(
    refund.result.pendingApprovals.map((approval) => approval.tool).join() === "issue_refund",
    "the pending call is issue_refund",
  );
} finally {
  await store.close();
}
