import asyncio

from hawser_agents import ChildEvent, Done, RunResult, SQLiteStore, TextDelta, ToolCallStart

from scenarios.common import check, chosen_model, desk_in, scratch_dir
from support_desk.agent import build_agent


async def main() -> None:
    state = scratch_dir()
    choice = chosen_model()
    store = SQLiteStore(state / "runs.db")
    providers = choice.providers()
    agent = build_agent(desk_in(state), store, choice, providers)
    called: list[str] = []
    barista_text = ""
    result: RunResult | None = None
    try:
        async for event in agent.stream_events("How fine do I grind for a V60?", children=True):
            match event:
                case ToolCallStart(name=name):
                    called.append(name)
                case ChildEvent(path=("barista",), event=TextDelta(text)):
                    print(text, end="", flush=True)
                    barista_text += text
                case Done(done):
                    result = done
        print()
        check("barista" in called, "the support agent asks the barista")
        check(barista_text != "", "the barista's answer streams through the support agent")
        check(result is not None and result.status == "completed", "the support agent replies")
    finally:
        await agent.aclose()
        await store.close()
        await providers.aclose()


asyncio.run(main())
