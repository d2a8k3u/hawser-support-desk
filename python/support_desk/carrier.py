import sys
from pathlib import Path

from hawser_agents import McpStdio, McpToolSettings

TRACK_PARCEL = "carrier__track_parcel"
PARCELS_PATH = Path(__file__).resolve().parents[2] / "parcels.json"
SERVER_PATH = Path(__file__).resolve().parent / "carrier_server.py"


def parcel_carrier(server_path: Path = SERVER_PATH, parcels_path: Path = PARCELS_PATH) -> McpStdio:
    return McpStdio(
        "carrier",
        sys.executable,
        [str(server_path), str(parcels_path)],
        tools={"track_parcel": McpToolSettings(idempotent=True)},
    )
