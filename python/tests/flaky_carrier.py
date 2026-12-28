import runpy
import sys
from collections.abc import Iterator
from pathlib import Path

SERVER_PATH = Path(__file__).resolve().parents[1] / "support_desk" / "carrier_server.py"


def lines_until_the_first_call(crash_marker: Path) -> Iterator[str]:
    for line in sys.stdin:
        if "tools/call" in line and not crash_marker.exists():
            crash_marker.touch()
            sys.exit(1)
        yield line


if __name__ == "__main__":
    parcels_path = Path(sys.argv[1])
    server = runpy.run_path(str(SERVER_PATH))
    lines = lines_until_the_first_call(parcels_path.with_suffix(".crashed"))
    server["serve"](lines, server["load_parcels"](parcels_path))
