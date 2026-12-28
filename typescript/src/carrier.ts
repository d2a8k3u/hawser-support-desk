import { fileURLToPath } from "node:url";

import { McpStdio } from "hawser-agents";

export const TRACK_PARCEL = "carrier__track_parcel";
export const PARCELS_PATH = fileURLToPath(new URL("../../parcels.json", import.meta.url));
const SERVER_PATH = fileURLToPath(new URL("./carrier-server.ts", import.meta.url));

export function parcelCarrier(serverPath = SERVER_PATH, parcelsPath = PARCELS_PATH): McpStdio {
  return McpStdio({
    name: "carrier",
    command: process.execPath,
    args: [serverPath, parcelsPath],
    tools: { track_parcel: { idempotent: true } },
  });
}
