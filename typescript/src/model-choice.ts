import { Providers, type ModelSettings, type ProviderConfig } from "hawser-agents";

const PROVIDER_VARIABLE = "SUPPORT_DESK_PROVIDER";
const CLAUDE_MODEL = "claude-sonnet-5-5";
const GEMINI_MODEL = "gemini-3.8-flash";
const OLLAMA_MODEL = "local:inkling-2-mini:latest";
const OLLAMA_BASE_URL = "http://127.0.0.1:11434/v1";
const OLLAMA_CONTEXT_WINDOW_TOKENS = 8_192;
const OLLAMA_MAX_OUTPUT_TOKENS = 2_048;

export class UnknownProvider extends Error {}

export type ModelChoice = {
  readonly model: string;
  readonly models: Readonly<Record<string, ModelSettings>>;
  readonly local: ProviderConfig;
};

export function chooseModel(env: Readonly<Record<string, string | undefined>>): ModelChoice {
  const provider = env[PROVIDER_VARIABLE] ?? "anthropic";
  if (provider === "anthropic") {
    return { model: CLAUDE_MODEL, models: {}, local: {} };
  }
  if (provider === "gemini") {
    return { model: GEMINI_MODEL, models: {}, local: {} };
  }
  if (provider === "ollama") {
    return {
      model: OLLAMA_MODEL,
      models: { [OLLAMA_MODEL]: { contextWindow: OLLAMA_CONTEXT_WINDOW_TOKENS, maxOutputTokens: OLLAMA_MAX_OUTPUT_TOKENS } },
      local: { baseUrl: OLLAMA_BASE_URL },
    };
  }
  throw new UnknownProvider(`${PROVIDER_VARIABLE} must be anthropic, gemini or ollama, not "${provider}"`);
}

export function providersFor(choice: ModelChoice): Providers {
  return new Providers({ local: choice.local });
}
