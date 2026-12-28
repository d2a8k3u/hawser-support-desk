import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, beforeEach, describe, it } from "node:test";

import { ApprovalUnauthorized, JournalKeyMissing, TenantRunCap, type Agent } from "hawser-agents";

import { SupportDesk } from "../src/desk.ts";
import { InvalidJournalKeys, OPEN_RUN_CAP, openRuns, openStore } from "../src/run-store.ts";
import { askForRefund, withAgent, writeOrders } from "./running.ts";
import { startScriptedModel } from "./scripted-model.ts";

const OLD_KEY = "11".repeat(32);
const NEW_KEY = "22".repeat(32);

const { choice, stop } = await startScriptedModel();
after(stop);

let dir: string;
let desk: SupportDesk;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "support-desk-"));
  desk = new SupportDesk(await writeOrders(dir), dir);
});
afterEach(() => rm(dir, { recursive: true }));

function withKeys<T>(journalKeys: string, use: (agent: Agent) => Promise<T>): Promise<T> {
  return withAgent({ dir, desk, choice, journalKeys }, use);
}

it("a refused approval pays nothing and still waits for a supervisor", () =>
  withAgent({ dir, desk, choice }, async (agent) => {
    const asked = await agent.run(askForRefund(6000), { runId: "big" });
    const callId = asked.pendingApprovals[0]?.callId ?? "";

    await assert.rejects(agent.approve("big", callId, { actor: "clerk" }), ApprovalUnauthorized);
    assert.equal(existsSync(join(dir, "refunds.json")), false);

    const done = await agent.approve("big", callId, { actor: "boss" });
    assert.equal(done.status, "completed");
    const refunds = JSON.parse(await readFile(join(dir, "refunds.json"), "utf8"));
    assert.deepEqual(refunds.map((refund: { amount_cents: number }) => refund.amount_cents), [6000]);
  }));

it("an open run is listed until it is closed, and only finished runs are purged", () =>
  withAgent({ dir, desk, choice }, async (agent) => {
    await agent.run("hello", { runId: "answered" });
    await agent.run(askForRefund(100), { runId: "waiting" });

    const listed = (await openRuns(agent)).map((run) => [run.runId, run.pendingApprovals[0]?.tool]);
    assert.deepEqual(listed, [["waiting", "issue_refund"]]);
    assert.equal(await agent.purgeRuns(new Date(Date.now() + 1)), 1);

    await agent.closeRun("waiting", { actor: "clerk" });
    assert.deepEqual(await openRuns(agent), []);
  }));

it("an encrypted run survives key rotation and is unreadable without its key", async () => {
  const asked = await withKeys(OLD_KEY, (agent) => agent.run(askForRefund(100), { runId: "sealed" }));
  assert.equal((await readFile(join(dir, "runs.db"))).includes("damaged"), false);

  await withKeys("", (agent) => assert.rejects(agent.get("sealed"), JournalKeyMissing));

  const callId = asked.pendingApprovals[0]?.callId ?? "";
  const done = await withKeys(`${NEW_KEY}, ${OLD_KEY}`, (agent) => agent.approve("sealed", callId));
  assert.equal(done.status, "completed");

  await withKeys(OLD_KEY, (agent) => assert.rejects(agent.get("sealed"), JournalKeyMissing));
});

describe("unusable journal keys are rejected without repeating them", () => {
  for (const keys of ["not-hex", "1234", `${OLD_KEY}zz`, `${OLD_KEY},${OLD_KEY}`]) {
    it(keys, () => {
      assert.throws(
        () => openStore(join(dir, "runs.db"), { SUPPORT_DESK_JOURNAL_KEYS: keys }),
        (error: unknown) =>
          error instanceof InvalidJournalKeys &&
          error.message.includes("SUPPORT_DESK_JOURNAL_KEYS") &&
          !error.message.includes(keys),
      );
    });
  }
});

it("two shops share a store without sharing runs or the open run cap", () =>
  withAgent({ dir, desk, choice }, async (agent) => {
    for (let number = 0; number < OPEN_RUN_CAP; number += 1) {
      await agent.run(askForRefund(100), { runId: `run-${number}`, tenant: "kotva" });
    }
    await assert.rejects(agent.run(askForRefund(100), { tenant: "kotva" }), TenantRunCap);

    await agent.run("hello", { runId: "run-0", tenant: "lipa" });
    assert.equal((await agent.get("run-0", { tenant: "lipa" })).status, "completed");
    assert.equal((await agent.get("run-0", { tenant: "kotva" })).status, "suspended");
  }));
