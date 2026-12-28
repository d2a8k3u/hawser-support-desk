import json
import sys
from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import Any

PROTOCOL_VERSION = "2025-11-25"
METHOD_NOT_FOUND = -32601
TRACK_PARCEL = {
    "name": "track_parcel",
    "description": "Track an order's parcel: its status and last known location.",
    "inputSchema": {
        "type": "object",
        "properties": {"order_id": {"type": "string"}},
        "required": ["order_id"],
        "additionalProperties": False,
    },
}

Parcels = Mapping[str, Mapping[str, object]]


def load_parcels(path: Path) -> Parcels:
    return {parcel["order_id"]: parcel for parcel in json.loads(path.read_text())}


def track(parcels: Parcels, order_id: str) -> Mapping[str, object]:
    return parcels.get(order_id, {"order_id": order_id, "status": "no_parcel", "location": None})


def answer(request: Mapping[str, Any], parcels: Parcels) -> dict[str, object]:
    method = request["method"]
    if method == "initialize":
        server = {"name": "parcel-carrier", "version": "1.0.0"}
        return result(
            {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {"tools": {}},
                "serverInfo": server,
            }
        )
    if method == "tools/list":
        return result({"tools": [TRACK_PARCEL]})
    if method == "tools/call" and request["params"]["name"] == TRACK_PARCEL["name"]:
        parcel = track(parcels, request["params"]["arguments"]["order_id"])
        content = [{"type": "text", "text": json.dumps(parcel)}]
        return result({"content": content, "structuredContent": parcel})
    return {"error": {"code": METHOD_NOT_FOUND, "message": f"Unknown method or tool in {method}"}}


def result(value: object) -> dict[str, object]:
    return {"result": value}


def serve(lines: Iterable[str], parcels: Parcels) -> None:
    for line in lines:
        request = json.loads(line)
        if "id" in request:
            reply = {"jsonrpc": "2.0", "id": request["id"], **answer(request, parcels)}
            print(json.dumps(reply), flush=True)


if __name__ == "__main__":
    serve(sys.stdin, load_parcels(Path(sys.argv[1])))
