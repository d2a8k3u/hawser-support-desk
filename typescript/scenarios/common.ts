import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { ORDERS_PATH, SupportDesk } from "../src/desk.ts";
import { chooseModel, type ModelChoice } from "../src/model-choice.ts";

export type LedgerEntry = { readonly key: string; readonly order_id: string; readonly amount_cents: number };

export function check(condition: boolean, claim: string): void {
  if (!condition) {
    console.error(`FAIL: ${claim}`);
    process.exit(1);
  }
  console.log(`ok: ${claim}`);
}

export function chosenModel(): ModelChoice {
  const choice = chooseModel(process.env);
  console.log(`model: ${choice.model}`);
  return choice;
}

export function scratchDir(): string {
  return mkdtempSync(join(tmpdir(), "support-desk-"));
}

export function deskIn(state: string): SupportDesk {
  return new SupportDesk(ORDERS_PATH, state);
}

export function ledgerIn(state: string): readonly LedgerEntry[] {
  return entriesIn<LedgerEntry>(state, "refunds.json");
}

export function entriesIn<Entry>(state: string, fileName: string): readonly Entry[] {
  const path = join(state, fileName);
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Entry[]) : [];
}
