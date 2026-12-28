import { existsSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";

import { loadParcels, serve } from "../src/carrier-server.ts";

async function* linesUntilTheFirstCall(crashMarker: string): AsyncGenerator<string> {
  for await (const line of createInterface({ input: process.stdin })) {
    if (line.includes("tools/call") && !existsSync(crashMarker)) {
      writeFileSync(crashMarker, "");
      process.exit(1);
    }
    yield line;
  }
}

const parcelsPath = process.argv[2] ?? "";
await serve(linesUntilTheFirstCall(`${parcelsPath}.crashed`), loadParcels(parcelsPath));
