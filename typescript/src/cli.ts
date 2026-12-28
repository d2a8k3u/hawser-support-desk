import { mkdirSync } from "node:fs";
import { userInfo } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import {
  ApprovalNotPending,
  MissingApiKey,
  RunNotFound,
  SqliteStore,
  type Agent,
  type RunResult,
} from "hawser-agents";

import { buildAgent } from "./agent.ts";
import { ORDERS_PATH, SupportDesk } from "./desk.ts";
import { UnknownProvider, chooseModel, providersFor } from "./model-choice.ts";

const STATE_DIR = fileURLToPath(new URL("../state/", import.meta.url));
const COMMAND = "npm run desk --";

const USAGE = `usage: ${COMMAND} <command>

  ask "<customer message>" [--run-id <id>]   answer a customer message
  approve <run-id> <call-id>                 approve what the agent asked for
  deny <run-id> <call-id> "<reason>"         deny it and tell the agent why
  show <run-id>                              show where a run stands`;

type Command =
  | { readonly name: "ask"; readonly message: string; readonly runId: string | undefined }
  | { readonly name: "approve"; readonly runId: string; readonly callId: string }
  | { readonly name: "deny"; readonly runId: string; readonly callId: string; readonly reason: string }
  | { readonly name: "show"; readonly runId: string };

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
  if (name === "show" && first !== undefined) {
    return { name, runId: first };
  }
  return undefined;
}

async function execute(agent: Agent, command: Command): Promise<RunResult> {
  const actor = userInfo().username;
  switch (command.name) {
    case "ask":
      return agent.run(command.message, { runId: command.runId });
    case "approve":
      return agent.approve(command.runId, command.callId, { actor });
    case "deny":
      return agent.deny(command.runId, command.callId, { reason: command.reason, actor });
    case "show":
      return agent.get(command.runId);
  }
}

async function runCommand(command: Command): Promise<RunResult> {
  mkdirSync(STATE_DIR, { recursive: true });
  const choice = chooseModel(process.env);
  const store = new SqliteStore(`${STATE_DIR}runs.db`);
  const desk = new SupportDesk(ORDERS_PATH, `${STATE_DIR}refunds.json`, `${STATE_DIR}cancellations.json`);
  const agent = buildAgent(desk, store, choice, providersFor(choice));
  try {
    return await execute(agent, command);
  } finally {
    await store.close();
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
  console.log(describe(await runCommand(command)));
} catch (error) {
  if (error instanceof MissingApiKey || error instanceof UnknownProvider) {
    console.error(`${error.message}. Set it in ../.env`);
    process.exit(2);
  }
  if (error instanceof RunNotFound) {
    console.error(`No run ${command.runId} in ${STATE_DIR}runs.db`);
    process.exit(1);
  }
  if (error instanceof ApprovalNotPending) {
    console.error(`Nothing waits for approval under that call in run ${command.runId}, it was decided already`);
    process.exit(1);
  }
  throw error;
}
