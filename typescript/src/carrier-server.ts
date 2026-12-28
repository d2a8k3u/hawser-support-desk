import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const PROTOCOL_VERSION = "2025-11-25";
const METHOD_NOT_FOUND = -32601;
const TRACK_PARCEL = {
  name: "track_parcel",
  description: "Track an order's parcel: its status and last known location.",
  inputSchema: {
    type: "object",
    properties: { order_id: { type: "string" } },
    required: ["order_id"],
    additionalProperties: false,
  },
};

type Parcel = { readonly order_id: string; readonly status: string; readonly location: string | null };
type Request = {
  readonly id?: number | string;
  readonly method: string;
  readonly params?: { readonly name?: string; readonly arguments?: { readonly order_id: string } };
};

export function loadParcels(path: string): readonly Parcel[] {
  return JSON.parse(readFileSync(path, "utf8")) as readonly Parcel[];
}

export async function serve(lines: AsyncIterable<string>, parcels: readonly Parcel[]): Promise<void> {
  for await (const line of lines) {
    const request = JSON.parse(line) as Request;
    if (request.id !== undefined) {
      console.log(JSON.stringify({ jsonrpc: "2.0", id: request.id, ...answer(request, parcels) }));
    }
  }
}

function answer({ method, params }: Request, parcels: readonly Parcel[]): Record<string, unknown> {
  if (method === "initialize") {
    const serverInfo = { name: "parcel-carrier", version: "1.0.0" };
    return { result: { protocolVersion: PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo } };
  }
  if (method === "tools/list") {
    return { result: { tools: [TRACK_PARCEL] } };
  }
  if (method === "tools/call" && params?.name === TRACK_PARCEL.name && params.arguments !== undefined) {
    const parcel = track(parcels, params.arguments.order_id);
    return { result: { content: [{ type: "text", text: JSON.stringify(parcel) }], structuredContent: parcel } };
  }
  return { error: { code: METHOD_NOT_FOUND, message: `Unknown method or tool in ${method}` } };
}

function track(parcels: readonly Parcel[], orderId: string): Parcel {
  return (
    parcels.find((parcel) => parcel.order_id === orderId) ?? { order_id: orderId, status: "no_parcel", location: null }
  );
}

if (import.meta.main) {
  await serve(createInterface({ input: process.stdin }), loadParcels(process.argv[2] ?? ""));
}
