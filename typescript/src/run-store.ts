import { SqliteStore, type Agent, type JournalEncryption, type RunResult } from "hawser-agents";

export const JOURNAL_KEYS_VARIABLE = "SUPPORT_DESK_JOURNAL_KEYS";
export const OPEN_RUN_CAP = 20;
const JOURNAL_KEY_PATTERN = /^[0-9a-f]{64}$/;

export class InvalidJournalKeys extends Error {}

export function openStore(path: string, env: Readonly<Record<string, string | undefined>>): SqliteStore {
  return new SqliteStore(path, { tenantRunCap: OPEN_RUN_CAP, encryption: encryptionFrom(env) });
}

export async function openRuns(agent: Agent): Promise<readonly RunResult[]> {
  const page = await agent.listRuns({ state: "open" });
  return Promise.all(page.runs.map((run) => agent.get(run.runId)));
}

function encryptionFrom(env: Readonly<Record<string, string | undefined>>): JournalEncryption | undefined {
  const configured = env[JOURNAL_KEYS_VARIABLE];
  if (!configured) {
    return undefined;
  }
  const keys = configured.split(",").map((key) => key.trim().toLowerCase());
  const areUsable = keys.every((key) => JOURNAL_KEY_PATTERN.test(key)) && new Set(keys).size === keys.length;
  if (!areUsable) {
    throw new InvalidJournalKeys(
      `${JOURNAL_KEYS_VARIABLE} must hold different keys of 64 hex digits, separated by commas`,
    );
  }
  return { keys: keys.map((key) => Buffer.from(key, "hex")) };
}
