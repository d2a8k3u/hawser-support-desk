# Hawser Support Desk

A support agent for Kotva Coffee, a made-up online coffee shop, built twice on [hawser-agents](https://github.com/d2a8k3u/hawser-agents): once in Python and once in TypeScript. The agent reads a customer's message, looks up the order, tracks the parcel and proposes a refund, a cancellation or a voucher. A person approves or denies each one with a separate command, possibly much later, and the run continues from where it stopped.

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

## Approve or deny a request

`ask` stops before any money moves and prints the refund the agent wants, with the commands to decide it:

```
run py-1042: suspended

waiting for approval:
  issue_refund {"amount_cents": 2490, "order_id": "1042", "reason": "Damaged Hario V60 dripper (1x) in delivered order 1042"}
    approve: uv run --env-file ../.env python -m support_desk.cli approve py-1042 toolu_01MkYEaRAWXMHyKHMZVvhj6o
    deny:    uv run --env-file ../.env python -m support_desk.cli deny py-1042 toolu_01MkYEaRAWXMHyKHMZVvhj6o "<reason>"
```

`approve` pays the refund into `state/refunds.json` and the agent writes its reply to the customer. `deny` passes your reason to the agent, which explains it to the customer.

A cancellation works the same way. Try it with `ask "Please cancel order 1046, I ordered it by mistake."`; `approve` records the cancellation and the returned total in `state/cancellations.json`, and the agent sees the order as cancelled from then on.

A voucher for a late parcel waits for approval too. Try it with `ask "My order 1043 is late. Can I get some compensation?"`; `approve` writes a voucher of at most €10 to `state/vouchers.json` and the agent gives the customer its code.

| Command | What it does |
| --- | --- |
| `ask "<message>" [--run-id <id>]` | Answers a customer message. Without `--run-id` the run gets a random id. |
| `approve <run-id> <call-id>` | Approves the refund, cancellation or voucher the agent asked for. |
| `deny <run-id> <call-id> "<reason>"` | Denies it and tells the agent why. |
| `show <run-id>` | Shows where a run stands, without calling the model. |
| `pending` | Lists unfinished runs and what they wait for. |
| `close <run-id>` | Stops an unfinished run for good. Use it only when no process is working on the run. |
| `purge <days>` | Deletes runs that finished more than `<days>` days ago. Refunds, cancellations and vouchers stay. |

In Python prefix each command with `uv run --env-file ../.env python -m support_desk.cli`, in TypeScript with `npm run desk --`. The person deciding is recorded in the run as your OS user name.

At most 20 runs can be unfinished at once. After that `ask` refuses new messages until you decide or close some.

## Refunds over €50

Only a supervisor can approve a refund over €50; anyone can deny it. List the supervisors' OS user names in `.env`, separated by commas:

```
SUPPORT_DESK_SUPERVISORS=jana,petr
```

Without the list nobody can approve such a refund. The limit applies to each refund, not to the order total, and cancellations have no limit. Whoever can edit `.env` or the files in `state/` can get around it.

## Encrypt the runs

Runs hold customer messages. To encrypt them in `state/runs.db`, generate a key with `openssl rand -hex 32` and put it in `.env` before the first run:

```
SUPPORT_DESK_JOURNAL_KEYS=<key>
```

To rotate, put the new key first and keep the old one after a comma: new entries use the first key, and every listed key can read. A run whose key is gone cannot be read again. Runs stored before you set a key are rejected, so delete `state/runs.db` first if you have any. `refunds.json`, `cancellations.json` and `vouchers.json` are not encrypted.

## Trace the runs

Set `SUPPORT_DESK_TRACES=1` and every command appends its OpenTelemetry spans to `state/traces.jsonl`, one JSON object per line: each model call, tool call and barista question with its duration, its parent span and the tokens used. Spans hold no customer messages. Delete the file when it grows too large.

## Customer data

Orders carry the customer's email, but `lookup_order` marks it with `redact`, so neither the model nor the stored run gets it.

The agent can remember a customer's preferences between runs, such as the brewer they own. This needs Postgres with pgvector and is not connected to the commands above; the `memory` scenario shows it. Each customer has a separate namespace. `forget_customer` (`forgetCustomer` in TypeScript) deletes the runs you name and every fact they saved, so keep the run ids of each customer.

Facts are found by the words they share with the question, which needs no embedding model. For a real shop, replace the embedding function in `customer_memory.py` or `customer-memory.ts` with one that understands meaning. The memory tables are not encrypted.

## How it works

| Python | TypeScript | Contents |
| --- | --- | --- |
| `support_desk/refunds.py` | `src/refunds.ts` | The refund policy: only delivered orders, at most the order total minus earlier refunds. |
| `support_desk/cancellations.py` | `src/cancellations.ts` | The cancellation policy: only paid orders that have not shipped, always for the full total. |
| `support_desk/vouchers.py` | `src/vouchers.ts` | The voucher policy: at most €10 each. |
| `support_desk/desk.py` | `src/desk.ts` | Reads `orders.json` and keeps refunds, cancellations and vouchers in `state/`. |
| `support_desk/carrier_server.py` | `src/carrier-server.ts` | The parcel carrier: a small MCP server over stdio that reads `parcels.json`. |
| `support_desk/carrier.py` | `src/carrier.ts` | Connects the agent to the carrier and marks tracking as safe to retry. |
| `support_desk/model_choice.py` | `src/model-choice.ts` | The model and provider settings behind each `SUPPORT_DESK_PROVIDER` value. |
| `support_desk/approvals.py` | `src/approvals.ts` | Who may approve what: the €50 limit and the supervisors. |
| `support_desk/run_store.py` | `src/run-store.ts` | Opens `state/runs.db` with the encryption keys and the limit of 20 unfinished runs. |
| `support_desk/customer_memory.py` | `src/customer-memory.ts` | What the agent remembers about a customer, and how to forget it. |
| `support_desk/traces.py` | `src/traces.ts` | Writes spans to `state/traces.jsonl`. |
| `support_desk/agent.py` | `src/agent.ts` | The agent: instructions, permissions and the barista, a second agent it asks about coffee. |
| `support_desk/tools.py` | `src/tools.ts` | The tools the agent and the returns workflow call. |
| `support_desk/returns.py` | `src/returns.ts` | The returns workflow: check the order and the parcel, refund after approval, write the reply. |
| `support_desk/cli.py` | `src/cli.ts` | The commands above. |

`issue_refund`, `cancel_order` and `issue_voucher` are marked `requires_approval`, so hawser suspends the run before the tool is called and keeps it in `state/runs.db`, a SQLite store. Any later process that builds the same agent on that store can approve or deny it. Each refund and cancellation is keyed by the tool call's idempotency key, so a run that repeats the call after a crash does not pay twice. A voucher has no such key, so `issue_voucher` is marked `at_most_once`: after a crash it is not called again, and the agent tells the customer that a colleague will check it.

`orders.json` holds six made-up orders, 1041 to 1046; 1043 is still in transit and 1044 is cancelled, so neither can be refunded. 1046 is paid but not shipped, so it is the one that can be cancelled. `parcels.json` holds what the carrier knows; the parcel of 1043 is delayed.

Each version keeps its own state in `python/state/` or `typescript/state/`. Delete that folder to start over. Refunds, cancellations and vouchers are plain JSON files without locking, so run one command at a time.

## Test

```
(cd python && uv run pytest && uv run ruff check . && uv run ruff format --check . && uv run mypy .)
(cd typescript && npm test && npm run typecheck)
```

The tests cover the refund, cancellation, voucher and approval policies, and run the agent through approval, closing, purging, key rotation, two shops on one store, a crash of the carrier server, an interrupted voucher, the returns workflow, the hidden email, tracing and customer memory. The memory test is skipped unless `SUPPORT_DESK_PG_DSN` is set (see [Scenarios](#scenarios)). A scripted model server on your machine stands in for the real model, so they need no API key.

## Scenarios

Each scenario runs the agent on the model `SUPPORT_DESK_PROVIDER` picks, prints `ok:` for every check and stops at the first `FAIL:`. It keeps its state in a fresh temporary folder.

| Scenario | What it checks |
| --- | --- |
| `streaming` | The reply streams in pieces, and a streamed refund request stops for approval. |
| `fallback` | With the first model unreachable, the run retries it and then falls back to the chosen model. |
| `handoff` | A front-desk agent answers a brewing question itself and hands a refund claim to the support agent; the refund is approved through the front desk. |
| `workflow` | Three tickets run in parallel as one batch; the one refund waits for approval, then the batch completes. |
| `tracking` | The agent tracks a parcel through the carrier's MCP server, then a voucher waits for approval and the customer gets its code. |
| `barista` | The support agent asks the barista, whose answer streams through it. |
| `returns` | The returns workflow refuses a parcel that is still on its way and refunds a delivered order after approval. |
| `memory` | The agent saves a customer's preference and recalls it in a later run; another customer's run does not see it, and nothing is left after the customer is forgotten. |
| `postgres` | A run started in one process is approved in another, on a Postgres store. |
| `crash_in_tool` (`crash-in-tool` in TypeScript) | The process dies after the refund is written but before the tool returns; `resume` runs the tool again and the ledger still holds one refund. |

```
(cd python && uv run --env-file ../.env python -m scenarios.<name>)
(cd typescript && npm run scenario -- scenarios/<name>.ts)
```

The `postgres` and `memory` scenarios need a database. This starts one that accepts any connection from your machine without a password:

```
docker run -d --rm --name support-desk-pg -p 127.0.0.1:55433:5432 -e POSTGRES_HOST_AUTH_METHOD=trust pgvector/pgvector:1.0.0-pg17
export SUPPORT_DESK_PG_DSN=postgresql://postgres@127.0.0.1:55433/postgres
```

`docker stop support-desk-pg` stops and removes it.

## License

[Apache 2.0](LICENSE)
