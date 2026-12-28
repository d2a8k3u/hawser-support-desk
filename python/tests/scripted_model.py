import json
from collections.abc import Iterator, Mapping
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

from hawser_agents import ModelSettings, ProviderConfig

from support_desk.model_choice import ModelChoice

MODEL = "local:scripted"
CALL_COMMAND = "call "


def ask_to_call(tool: str, **arguments: object) -> str:
    return f"{CALL_COMMAND}{tool} {json.dumps(arguments)}"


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
        message = reply_to(request["messages"][-1])
        finish_reason = "tool_calls" if "tool_calls" in message else "stop"
        body = json.dumps(
            {
                "choices": [{"index": 0, "message": message, "finish_reason": finish_reason}],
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


def reply_to(last: Mapping[str, str]) -> dict[str, object]:
    content = last["content"]
    if last["role"] != "user" or not content.startswith(CALL_COMMAND):
        return {"role": "assistant", "content": f"Heard: {content}"}
    tool, arguments = content.removeprefix(CALL_COMMAND).split(" ", 1)
    call = {"id": "call-1", "type": "function", "function": {"name": tool, "arguments": arguments}}
    return {"role": "assistant", "content": None, "tool_calls": [call]}
