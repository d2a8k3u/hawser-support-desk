import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { cancelOrder, withCancellations, type Cancellation } from "./cancellations.ts";
import { issueRefund, refundableCents, totalCents, type Order, type OrderStatus, type Refund } from "./refunds.ts";

export const ORDERS_PATH = fileURLToPath(new URL("../../orders.json", import.meta.url));

type StoredOrder = {
  readonly id: string;
  readonly customer: string;
  readonly status: OrderStatus;
  readonly items: readonly { readonly name: string; readonly quantity: number; readonly price_cents: number }[];
};

type StoredEntry = {
  readonly key: string;
  readonly order_id: string;
  readonly amount_cents: number;
  readonly reason: string;
};

export class SupportDesk {
  readonly #ordersPath: string;
  readonly #ledgerPath: string;
  readonly #cancellationsPath: string;

  constructor(ordersPath: string, ledgerPath: string, cancellationsPath: string) {
    this.#ordersPath = ordersPath;
    this.#ledgerPath = ledgerPath;
    this.#cancellationsPath = cancellationsPath;
  }

  async orderSummary(orderId: string): Promise<Record<string, unknown>> {
    const order = await this.#order(orderId);
    return {
      id: order.id,
      customer: order.customer,
      status: order.status,
      items: order.items.map((item) => ({ name: item.name, quantity: item.quantity, price_cents: item.priceCents })),
      total_cents: totalCents(order),
      refundable_cents: refundableCents(order, await loadEntries(this.#ledgerPath)),
    };
  }

  async refund(orderId: string, amountCents: number, reason: string, key: string): Promise<Record<string, unknown>> {
    const ledger = await loadEntries(this.#ledgerPath);
    const outcome = issueRefund(await this.#order(orderId), ledger, key, amountCents, reason);
    if (outcome.kind === "rejected") {
      return { status: "rejected", rejection: outcome.rejection, refundable_cents: outcome.refundableCents };
    }
    await saveEntries(this.#ledgerPath, outcome.ledger);
    return { status: "refunded", order_id: outcome.refund.orderId, amount_cents: outcome.refund.amountCents };
  }

  async cancel(orderId: string, reason: string, key: string): Promise<Record<string, unknown>> {
    const cancellations = await loadEntries(this.#cancellationsPath);
    const outcome = cancelOrder(await this.#order(orderId), cancellations, key, reason);
    if (outcome.kind === "not_cancellable") {
      return { status: "rejected", rejection: outcome.kind, order_status: outcome.orderStatus };
    }
    await saveEntries(this.#cancellationsPath, outcome.cancellations);
    return {
      status: "cancelled",
      order_id: outcome.cancellation.orderId,
      amount_cents: outcome.cancellation.amountCents,
    };
  }

  async #order(orderId: string): Promise<Order> {
    const orders = JSON.parse(await readFile(this.#ordersPath, "utf8")) as readonly StoredOrder[];
    const stored = orders.find((order) => order.id === orderId);
    if (stored === undefined) {
      throw new Error(`Order ${orderId} does not exist`);
    }
    const order = {
      id: stored.id,
      customer: stored.customer,
      status: stored.status,
      items: stored.items.map((item) => ({ name: item.name, quantity: item.quantity, priceCents: item.price_cents })),
    };
    return withCancellations(order, await loadEntries(this.#cancellationsPath));
  }
}

async function loadEntries(path: string): Promise<readonly (Refund & Cancellation)[]> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (isMissingFile(error)) {
      return [];
    }
    throw error;
  }
  return (JSON.parse(text) as readonly StoredEntry[]).map((entry) => ({
    key: entry.key,
    orderId: entry.order_id,
    amountCents: entry.amount_cents,
    reason: entry.reason,
  }));
}

async function saveEntries(path: string, entries: readonly (Refund | Cancellation)[]): Promise<void> {
  const stored: StoredEntry[] = entries.map((entry) => ({
    key: entry.key,
    order_id: entry.orderId,
    amount_cents: entry.amountCents,
    reason: entry.reason,
  }));
  await mkdir(dirname(path), { recursive: true });
  const pending = `${path}.tmp`;
  await writeFile(pending, JSON.stringify(stored, null, 2));
  await rename(pending, path);
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}
