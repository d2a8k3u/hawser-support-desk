import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { cancelOrder, withCancellations, type Cancellation } from "./cancellations.ts";
import { issueRefund, refundableCents, totalCents, type Order, type OrderStatus, type Refund } from "./refunds.ts";
import { VOUCHER_LIMIT_CENTS, voucherRejection, type Voucher } from "./vouchers.ts";

export const ORDERS_PATH = fileURLToPath(new URL("../../orders.json", import.meta.url));

type StoredOrder = {
  readonly id: string;
  readonly customer: string;
  readonly email: string;
  readonly status: OrderStatus;
  readonly items: readonly { readonly name: string; readonly quantity: number; readonly price_cents: number }[];
};

type StoredEntry = {
  readonly key: string;
  readonly order_id: string;
  readonly amount_cents: number;
  readonly reason: string;
};

type StoredVoucher = { readonly code: string; readonly order_id: string; readonly amount_cents: number };

export class SupportDesk {
  readonly #ordersPath: string;
  readonly #ledgerPath: string;
  readonly #cancellationsPath: string;
  readonly #vouchersPath: string;

  constructor(ordersPath: string, stateDir: string) {
    this.#ordersPath = ordersPath;
    this.#ledgerPath = join(stateDir, "refunds.json");
    this.#cancellationsPath = join(stateDir, "cancellations.json");
    this.#vouchersPath = join(stateDir, "vouchers.json");
  }

  async orderSummary(orderId: string): Promise<Record<string, unknown>> {
    const order = await this.#order(orderId);
    return {
      id: order.id,
      customer: order.customer,
      email: order.email,
      status: order.status,
      items: order.items.map((item) => ({ name: item.name, quantity: item.quantity, price_cents: item.priceCents })),
      total_cents: totalCents(order),
      refundable_cents: refundableCents(order, await loadEntries(this.#ledgerPath)),
    };
  }

  async quoteReturn(orderId: string, reason: string): Promise<Record<string, unknown>> {
    const amountCents = refundableCents(await this.#order(orderId), await loadEntries(this.#ledgerPath));
    return { eligible: amountCents > 0, refund: { order_id: orderId, amount_cents: amountCents, reason } };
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

  async issueVoucher(orderId: string, amountCents: number): Promise<Record<string, unknown>> {
    const order = await this.#order(orderId);
    const rejection = voucherRejection(amountCents);
    if (rejection !== undefined) {
      return { status: "rejected", rejection, limit_cents: VOUCHER_LIMIT_CENTS };
    }
    const code = `KOTVA-${randomBytes(4).toString("hex").toUpperCase()}`;
    const voucher = storedVoucher({ code, orderId: order.id, amountCents });
    await saveRows(this.#vouchersPath, [...(await loadRows<StoredVoucher>(this.#vouchersPath)), voucher]);
    return { status: "issued", ...voucher };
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
      email: stored.email,
      status: stored.status,
      items: stored.items.map((item) => ({ name: item.name, quantity: item.quantity, priceCents: item.price_cents })),
    };
    return withCancellations(order, await loadEntries(this.#cancellationsPath));
  }
}

function storedVoucher({ code, orderId, amountCents }: Voucher): StoredVoucher {
  return { code, order_id: orderId, amount_cents: amountCents };
}

async function loadEntries(path: string): Promise<readonly (Refund & Cancellation)[]> {
  return (await loadRows<StoredEntry>(path)).map((entry) => ({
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
  await saveRows(path, stored);
}

async function loadRows<Row>(path: string): Promise<readonly Row[]> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as readonly Row[];
  } catch (error) {
    if (isMissingFile(error)) {
      return [];
    }
    throw error;
  }
}

async function saveRows(path: string, rows: readonly (StoredEntry | StoredVoucher)[]): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const pending = `${path}.tmp`;
  await writeFile(pending, JSON.stringify(rows, null, 2));
  await rename(pending, path);
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}
