import json
from collections.abc import Iterator
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

from hawser_agents import ModelSettings, ProviderConfig

from support_desk.model_choice import ModelChoice

MODEL = "local:scripted"
ORDER_ID = "1042"
REFUND_COMMAND = "refund "


@contextmanager
def scripted_model() -> Iterator[ModelChoice]:
    server = ThreadingHTTPServer(("127.0.0.1", 0), ScriptedReplies)
    thread = Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield ModelChoice(
            MODEL,
            {MODEL: ModelSettings(context_window=32_768, max_output_tokens=1_024)},
            ProviderConfig(base_url=f"http://127.0.0.1:{server.server_port}/v1"),
        )
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


class ScriptedReplies(BaseHTTPRequestHandler):
    def do_POST(self) -> None:
        request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        last = request["messages"][-1]
        is_refund = last["role"] == "user" and last["content"].startswith(REFUND_COMMAND)
        if is_refund:
            message = refund_call(int(last["content"].removeprefix(REFUND_COMMAND)))
        else:
            message = {"role": "assistant", "content": "Done."}
        body = json.dumps(
            {
                "choices": [
                    {
                        "index": 0,
                        "message": message,
                        "finish_reason": "tool_calls" if is_refund else "stop",
                    }
                ],
                "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
            }
        ).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, format: str, *args: object) -> None:
        pass


def refund_call(amount_cents: int) -> dict[str, object]:
    arguments = {"order_id": ORDER_ID, "amount_cents": amount_cents, "reason": "damaged"}
    function = {"name": "issue_refund", "arguments": json.dumps(arguments)}
    return {
        "role": "assistant",
        "content": None,
        "tool_calls": [{"id": "call-1", "type": "function", "function": function}],
    }
