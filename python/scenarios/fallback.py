import asyncio
import logging

from hawser_agents import Agent, ModelSettings, ProviderConfig, Providers, Retry

from scenarios.common import check, chosen_model

UNREACHABLE_MODEL = "openai:offline"
UNREACHABLE_SERVER = ProviderConfig(base_url="http://127.0.0.1:9/v1", api_key="unreachable-key")


class EventLog(logging.Handler):
    def __init__(self) -> None:
        super().__init__()
        self.events: list[str] = []

    def emit(self, record: logging.LogRecord) -> None:
        self.events.append(vars(record)["event"])


async def main() -> None:
    log = EventLog()
    sdk_logger = logging.getLogger("hawser_agents")
    sdk_logger.addHandler(log)
    sdk_logger.setLevel(logging.INFO)

    choice = chosen_model()
    providers = Providers(openai=UNREACHABLE_SERVER, local=choice.local)
    agent = Agent(
        "fallback-check",
        UNREACHABLE_MODEL,
        "Answer in one short sentence.",
        fallback=[choice.model],
        models={
            **choice.settings,
            UNREACHABLE_MODEL: ModelSettings(context_window=32_768, max_output_tokens=1_024),
        },
        providers=providers,
        retry=Retry(max_retries=1, base_ms=50, cap_ms=100),
    )
    try:
        result = await agent.run("Name one coffee growing country.")
    finally:
        await providers.aclose()
    print(result.output)

    check(result.status == "completed", "run completes although the first model is down")
    check("model_retry" in log.events, "the unreachable model was retried first")
    check("model_fallback" in log.events, f"the run fell back to {choice.model}")


asyncio.run(main())
