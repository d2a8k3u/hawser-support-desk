# Hawser Support Desk

A support agent for Kotva Coffee, a made-up online coffee shop, built twice on [hawser-agents](https://github.com/d2a8k3u/hawser-agents): once in Python and once in TypeScript. The agent reads a customer's message, looks up the order and proposes a refund. A person approves or denies each refund with a separate command, possibly much later, and the run continues from where it stopped.

## Set up

You need Python 3.11 or newer with [uv](https://docs.astral.sh/uv/), or Node.js 24.20 or newer, and a model to run the agent on.

```
git clone https://github.com/d2a8k3u/hawser-support-desk.git
cd hawser-support-desk
cp .env.example .env
```

`SUPPORT_DESK_PROVIDER` picks the model. Put the key it needs in `.env`; both versions read it from there.

| `SUPPORT_DESK_PROVIDER` | Model | Needs |
| --- | --- | --- |
| `anthropic` (default) | `claude-sonnet-5-5` | `ANTHROPIC_API_KEY` |
| `gemini` | `gemini-3.8-flash` | `GEMINI_API_KEY` |
| `ollama` | `inkling-2-mini:latest` | [Ollama](https://ollama.com) running on this machine with that model pulled; no key |

Set it in `.env` or in your shell, for example `export SUPPORT_DESK_PROVIDER=gemini`; the shell value wins. Use the same value for `ask` and for the `approve` or `deny` that continues it.

## Run the Python version

```
cd python
uv sync
uv run --env-file ../.env python -m support_desk.cli ask "Order 1042 arrived, but the V60 dripper was broken. Can I get my money back?"
```

## Run the TypeScript version

```
cd typescript
npm install
npm run desk -- ask "Order 1042 arrived, but the V60 dripper was broken. Can I get my money back?"
```

## Approve or deny a refund

`ask` stops before any money moves and prints the refund the agent wants, with the commands to decide it:

```
run py-1042: suspended

waiting for approval:
  issue_refund {"amount_cents": 2490, "order_id": "1042", "reason": "Damaged Hario V60 dripper (1x) in delivered order 1042"}
    approve: uv run --env-file ../.env python -m support_desk.cli approve py-1042 toolu_01MkYEaRAWXMHyKHMZVvhj6o
    deny:    uv run --env-file ../.env python -m support_desk.cli deny py-1042 toolu_01MkYEaRAWXMHyKHMZVvhj6o "<reason>"
```

`approve` pays the refund into `state/refunds.json` and the agent writes its reply to the customer. `deny` passes your reason to the agent, which explains it to the customer.

| Command | What it does |
| --- | --- |
| `ask "<message>" [--run-id <id>]` | Answers a customer message. Without `--run-id` the run gets a random id. |
| `approve <run-id> <call-id>` | Approves a refund the agent asked for. |
| `deny <run-id> <call-id> "<reason>"` | Denies it and tells the agent why. |
| `show <run-id>` | Shows where a run stands, without calling the model. |

In Python prefix each command with `uv run --env-file ../.env python -m support_desk.cli`, in TypeScript with `npm run desk --`. The person deciding is recorded in the run as your OS user name.

## How it works

| Python | TypeScript | Contents |
| --- | --- | --- |
| `support_desk/refunds.py` | `src/refunds.ts` | The refund policy: only delivered orders, at most the order total minus earlier refunds. |
| `support_desk/desk.py` | `src/desk.ts` | Reads `orders.json` and keeps the refund ledger in `state/refunds.json`. |
| `support_desk/model_choice.py` | `src/model-choice.ts` | The model and provider settings behind each `SUPPORT_DESK_PROVIDER` value. |
| `support_desk/agent.py` | `src/agent.ts` | The agent: instructions and its two tools, `lookup_order` and `issue_refund`. |
| `support_desk/cli.py` | `src/cli.ts` | The commands above. |

`issue_refund` is marked `requires_approval`, so hawser suspends the run before the tool is called and keeps it in `state/runs.db`, a SQLite store. Any later process that builds the same agent on that store can approve or deny it. Each ledger entry is keyed by the tool call's idempotency key, so a run that repeats the call after a crash does not pay twice.

`orders.json` holds five made-up orders, 1041 to 1045; 1043 is still in transit and 1044 is cancelled, so neither can be refunded.

Each version keeps its own state in `python/state/` or `typescript/state/`. Delete that folder to start over. The ledger is a plain JSON file without locking, so run one command at a time.

## Test

```
(cd python && uv run pytest && uv run ruff check . && uv run ruff format --check . && uv run mypy .)
(cd typescript && npm test && npm run typecheck)
```

The tests cover the refund policy and the ledger. They do not call the model.

## Scenarios

Each scenario runs the agent on the model `SUPPORT_DESK_PROVIDER` picks, prints `ok:` for every check and stops at the first `FAIL:`. It keeps its state in a fresh temporary folder.

| Scenario | What it checks |
| --- | --- |
| `streaming` | The reply streams in pieces, and a streamed refund request stops for approval. |
| `fallback` | With the first model unreachable, the run retries it and then falls back to the chosen model. |
| `handoff` | A front-desk agent answers a brewing question itself and hands a refund claim to the support agent; the refund is approved through the front desk. |
| `workflow` | Three tickets run in parallel as one batch; the one refund waits for approval, then the batch completes. |
| `postgres` | A run started in one process is approved in another, on a Postgres store. |
| `crash_in_tool` (`crash-in-tool` in TypeScript) | The process dies after the refund is written but before the tool returns; `resume` runs the tool again and the ledger still holds one refund. |

```
(cd python && uv run --env-file ../.env python -m scenarios.<name>)
(cd typescript && npm run scenario -- scenarios/<name>.ts)
```

The `postgres` scenario needs a database. This starts one that accepts any connection from your machine without a password:

```
docker run -d --rm --name support-desk-pg -p 127.0.0.1:55433:5432 -e POSTGRES_HOST_AUTH_METHOD=trust pgvector/pgvector:1.0.0-pg17
export SUPPORT_DESK_PG_DSN=postgresql://postgres@127.0.0.1:55433/postgres
```

`docker stop support-desk-pg` stops and removes it.

## License

[Apache 2.0](LICENSE)
