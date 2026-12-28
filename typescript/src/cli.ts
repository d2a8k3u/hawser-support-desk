import { mkdirSync } from "node:fs";
import { userInfo } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import {
  ApprovalNotPending,
  ApprovalUnauthorized,
  JournalKeyMissing,
  JournalTampered,
  MissingApiKey,
  RunNotFound,
  TenantRunCap,
  type Agent,
  type RunResult,
} from "hawser-agents";

import { buildAgent } from "./agent.ts";
import { SUPERVISORS_VARIABLE, approvalAuthorizer, supervisorsFrom } from "./approvals.ts";
import { parcelCarrier } from "./carrier.ts";
import { ORDERS_PATH, SupportDesk } from "./desk.ts";
import { UnknownProvider, chooseModel, providersFor } from "./model-choice.ts";
import { InvalidJournalKeys, JOURNAL_KEYS_VARIABLE, OPEN_RUN_CAP, openRuns, openStore } from "./run-store.ts";
import { openTracerProvider } from "./traces.ts";

const STATE_DIR = fileURLToPath(new URL("../state/", import.meta.url));
const COMMAND = "npm run desk --";
const DAY_MS = 24 * 60 * 60 * 1000;
const WHOLE_DAYS_PATTERN = /^\d+$/;

const USAGE = `usage: ${COMMAND} <command>

  ask "<customer message>" [--run-id <id>]   answer a customer message
  approve <run-id> <call-id>                 approve what the agent asked for
  deny <run-id> <call-id> "<reason>"         deny it and tell the agent why
  show <run-id>                              show where a run stands
  pending                                    list unfinished runs and what they wait for
  close <run-id>                             stop an unfinished run for good
  purge <days>                               delete runs that finished over <days> days ago`;

type Command =
  | { readonly name: "ask"; readonly message: string; readonly runId: string | undefined }
  | { readonly name: "approve"; readonly runId: string; readonly callId: string }
  | { readonly name: "deny"; readonly runId: string; readonly callId: string; readonly reason: string }
  | { readonly name: "show" | "close"; readonly runId: string }
  | { readonly name: "pending" }
  | { readonly name: "purge"; readonly days: number };

function parseCommand(argv: string[]): Command | undefined {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { "run-id": { type: "string" } },
  });
  const [name, first, second, third] = positionals;
  if (name === "ask" && first !== undefined) {
    return { name, message: first, runId: values["run-id"] };
  }
  if (name === "approve" && first !== undefined && second !== undefined) {
    return { name, runId: first, callId: second };
  }
  if (name === "deny" && first !== undefined && second !== undefined && third !== undefined) {
    return { name, runId: first, callId: second, reason: third };
  }
  if ((name === "show" || name === "close") && first !== undefined) {
    return { name, runId: first };
  }
  if (name === "pending") {
    return { name };
  }
  if (name === "purge" && first !== undefined && WHOLE_DAYS_PATTERN.test(first)) {
    return { name, days: Number(first) };
  }
  return undefined;
}

async function execute(agent: Agent, command: Command): Promise<string> {
  const actor = userInfo().username;
  switch (command.name) {
    case "ask":
      return describe(await agent.run(command.message, { runId: command.runId }));
    case "approve":
      return describe(await agent.approve(command.runId, command.callId, { actor }));
    case "deny":
      return describe(await agent.deny(command.runId, command.callId, { reason: command.reason, actor }));
    case "show":
      return describe(await agent.get(command.runId));
    case "pending":
      return (await openRuns(agent)).map(describe).join("\n\n") || "no unfinished runs";
    case "close":
      return describe(await agent.closeRun(command.runId, { actor }));
    case "purge":
      return `deleted runs: ${await agent.purgeRuns(new Date(Date.now() - command.days * DAY_MS))}`;
  }
}

async function runCommand(command: Command): Promise<string> {
  mkdirSync(STATE_DIR, { recursive: true });
  const choice = chooseModel(process.env);
  const store = openStore(`${STATE_DIR}runs.db`, process.env);
  const desk = new SupportDesk(ORDERS_PATH, STATE_DIR);
  const traces = openTracerProvider(`${STATE_DIR}traces.jsonl`, process.env);
  const agent = buildAgent(desk, store, choice, providersFor(choice), {
    approvalAuthorizer: approvalAuthorizer(supervisorsFrom(process.env)),
    carrier: parcelCarrier(),
    tracer: traces?.getTracer("support-desk"),
  });
  try {
    return await execute(agent, command);
  } finally {
    await agent.close();
    await store.close();
    await traces?.shutdown();
  }
}

function describe(result: RunResult): string {
  const header = `run ${result.runId}: ${result.status}`;
  if (result.status === "completed") {
    return `${header}\n\n${result.output}`;
  }
  if (result.pendingApprovals.length === 0) {
    return result.reason ? `${header} (${result.reason})` : header;
  }
  const lines = [header, "", "waiting for approval:"];
  for (const approval of result.pendingApprovals) {
    lines.push(
      `  ${approval.tool} ${JSON.stringify(approval.arguments)}`,
      `    approve: ${COMMAND} approve ${result.runId} ${approval.callId}`,
      `    deny:    ${COMMAND} deny ${result.runId} ${approval.callId} "<reason>"`,
    );
  }
  return lines.join("\n");
}

const command = parseCommand(process.argv.slice(2));
if (command === undefined) {
  console.error(USAGE);
  process.exit(2);
}

try {
  console.log(await runCommand(command));
} catch (error) {
  const runId = "runId" in command ? command.runId : undefined;
  if (error instanceof MissingApiKey || error instanceof UnknownProvider || error instanceof InvalidJournalKeys) {
    console.error(`${error.message}. Set it in ../.env`);
    process.exit(2);
  }
  if (error instanceof JournalKeyMissing || error instanceof JournalTampered) {
    console.error(`${error.message}. Check ${JOURNAL_KEYS_VARIABLE} in ../.env`);
    process.exit(1);
  }
  if (error instanceof RunNotFound) {
    console.error(`No run ${runId} in ${STATE_DIR}runs.db`);
    process.exit(1);
  }
  if (error instanceof ApprovalNotPending) {
    console.error(`Nothing waits for approval under that call in run ${runId}, it was decided already`);
    process.exit(1);
  }
  if (error instanceof ApprovalUnauthorized) {
    console.error(`Only a supervisor can approve this refund. ${SUPERVISORS_VARIABLE} in ../.env names them`);
    process.exit(1);
  }
  if (error instanceof TenantRunCap) {
    console.error(`${OPEN_RUN_CAP} runs are unfinished already. List them with pending, then decide or close some`);
    process.exit(1);
  }
  throw error;
}
