from collections.abc import Mapping
from dataclasses import dataclass, field

from hawser_agents import ModelSettings, ProviderConfig, Providers

PROVIDER_VARIABLE = "SUPPORT_DESK_PROVIDER"
CLAUDE_MODEL = "claude-sonnet-5-5"
GEMINI_MODEL = "gemini-3.8-flash"
OLLAMA_MODEL = "local:inkling-2-mini:latest"
OLLAMA_BASE_URL = "http://127.0.0.1:11434/v1"
OLLAMA_CONTEXT_WINDOW_TOKENS = 8_192
OLLAMA_MAX_OUTPUT_TOKENS = 2_048


class UnknownProvider(ValueError):
    pass


@dataclass(frozen=True)
class ModelChoice:
    model: str
    settings: Mapping[str, ModelSettings] = field(default_factory=dict)
    local: ProviderConfig = field(default_factory=ProviderConfig)

    def providers(self) -> Providers:
        return Providers(local=self.local)


def choose_model(environ: Mapping[str, str]) -> ModelChoice:
    provider = environ.get(PROVIDER_VARIABLE, "anthropic")
    if provider == "anthropic":
        return ModelChoice(CLAUDE_MODEL)
    if provider == "gemini":
        return ModelChoice(GEMINI_MODEL)
    if provider == "ollama":
        settings = ModelSettings(
            context_window=OLLAMA_CONTEXT_WINDOW_TOKENS, max_output_tokens=OLLAMA_MAX_OUTPUT_TOKENS
        )
        return ModelChoice(
            OLLAMA_MODEL, {OLLAMA_MODEL: settings}, ProviderConfig(base_url=OLLAMA_BASE_URL)
        )
    raise UnknownProvider(
        f"{PROVIDER_VARIABLE} must be anthropic, gemini or ollama, not {provider!r}"
    )
