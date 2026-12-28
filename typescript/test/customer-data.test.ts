import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, beforeEach, it } from "node:test";

import { PostgresMemory, RunNotFound, type Memory } from "hawser-agents";
import pg from "pg";

import { EMBEDDING_DIMENSIONS, customerMemory, forgetCustomer } from "../src/customer-memory.ts";
import { SupportDesk } from "../src/desk.ts";
import { openTracerProvider } from "../src/traces.ts";
import { withAgent, writeOrders } from "./running.ts";
import { askToCall, startScriptedModel } from "./scripted-model.ts";

const PG_DSN = process.env["SUPPORT_DESK_PG_DSN"];
const WITHOUT_POSTGRES = PG_DSN === undefined ? "SUPPORT_DESK_PG_DSN is not set" : false;

type SpanLine = {
  readonly span_id: string;
  readonly parent_span_id: string | null;
  readonly name: string;
  readonly attributes: Readonly<Record<string, unknown>>;
};

const { choice, stop } = await startScriptedModel();
after(stop);

let dir: string;
let desk: SupportDesk;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "support-desk-"));
  desk = new SupportDesk(await writeOrders(dir), dir);
});
afterEach(() => rm(dir, { recursive: true }));

async function withMemory(use: (memory: Memory) => Promise<void>): Promise<void> {
  const pool = new pg.Pool({ connectionString: PG_DSN });
  try {
    await pool.query("CREATE EXTENSION IF NOT EXISTS vector");
    const adapter = new PostgresMemory(pool, { dimensions: EMBEDDING_DIMENSIONS });
    await adapter.migrate();
    await use(customerMemory(adapter));
  } finally {
    await pool.end();
  }
}

it("preferences are recalled per customer until the customer is forgotten", { skip: WITHOUT_POSTGRES }, () =>
  withMemory((memory) =>
    withAgent({ dir, desk, choice, memory }, async (agent) => {
      const tenant = `test-${randomUUID()}`;
      const jana = { tenant, memoryNamespace: "jana" };
      const petr = { tenant, memoryNamespace: "petr" };
      const search = askToCall("memory_search", { query: "Which AeroPress recipe?", k: 1 });
      const preferences = [{ text: "Drinks oat milk only" }, { text: "Brews with an AeroPress" }];
      const told = await agent.run(askToCall("memory_write", { items: preferences }), jana);
      await agent.run(askToCall("memory_write", { items: [{ text: "Brews with a Chemex" }] }), petr);

      const recalled = await agent.run(search, jana);
      assert.match(recalled.output ?? "", /AeroPress/);
      assert.doesNotMatch(recalled.output ?? "", /oat milk/);
      const other = await agent.run(search, petr);
      assert.match(other.output ?? "", /Chemex/);
      assert.doesNotMatch(other.output ?? "", /AeroPress/);

      const runIds = [told.runId, recalled.runId];
      await forgetCustomer(agent, memory, { tenant, customer: "jana", runIds, actor: "clerk" });
      await forgetCustomer(agent, memory, { tenant, customer: "jana", runIds, actor: "clerk" });
      assert.equal((await memory.search("AeroPress", { tenant, namespace: "jana" })).length, 0);
      for (const runId of runIds) {
        await assert.rejects(agent.get(runId, { tenant }), RunNotFound);
      }
      assert.equal((await memory.search("Chemex", { tenant, namespace: "petr" })).length, 1);
    }),
  ),
);

it("the customer's email reaches neither the model nor the stored run", async () => {
  const lookedUp = await withAgent({ dir, desk, choice }, (agent) =>
    agent.run(askToCall("lookup_order", { order_id: "1042" })),
  );

  assert.match(lookedUp.output ?? "", /Petr Svoboda/);
  assert.doesNotMatch(lookedUp.output ?? "", /petr@example\.com/);
  assert.equal((await readFile(join(dir, "runs.db"))).includes("petr@example.com"), false);
});

it("a run is traced as one tree without customer text", async () => {
  const tracesPath = join(dir, "traces.jsonl");
  const traces = openTracerProvider(tracesPath, { SUPPORT_DESK_TRACES: "1" });
  assert.notEqual(traces, undefined);
  await withAgent({ dir, desk, choice, tracer: traces?.getTracer("test") }, (agent) =>
    agent.run(askToCall("barista", { input: "How fine for a V60?" })),
  );
  await traces?.shutdown();

  const text = await readFile(tracesPath, "utf8");
  const spans = text.trim().split("\n").map((line) => JSON.parse(line) as SpanLine);
  const parentOf = (child: SpanLine | undefined) => spans.find((span) => span.span_id === child?.parent_span_id);
  const barista = spans.find((span) => span.name === "invoke_agent barista");
  const call = parentOf(barista);
  assert.equal(call?.name, "execute_tool barista");
  assert.equal(parentOf(call)?.name, "invoke_agent support-desk");
  assert.equal(barista?.attributes["hawser_agents.tenant"], "default");
  assert.doesNotMatch(text, /V60/);
});

it("nothing is traced unless asked", () => {
  assert.equal(openTracerProvider(join(dir, "traces.jsonl"), { SUPPORT_DESK_TRACES: "" }), undefined);
});
