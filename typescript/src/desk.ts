import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";

import { issueRefund, refundableCents, totalCents, type Order, type OrderStatus, type Refund } from "./refunds.ts";

export const ORDERS_PATH = fileURLToPath(new URL("../../orders.json", import.meta.url));

type StoredOrder = {
  readonly id: string;
  readonly customer: string;
  readonly status: OrderStatus;
  readonly items: readonly { readonly name: string; readonly quantity: number; readonly price_cents: number }[];
};

type StoredRefund = {
  readonly key: string;
  readonly order_id: string;
  readonly amount_cents: number;
  readonly reason: string;
};

export class SupportDesk {
  readonly #ordersPath: string;
  readonly #ledgerPath: string;

  constructor(ordersPath: string, ledgerPath: string) {
    this.#ordersPath = ordersPath;
    this.#ledgerPath = ledgerPath;
  }

  async orderSummary(orderId: string): Promise<Record<string, unknown>> {
    const order = await this.#order(orderId);
    return {
      id: order.id,
      customer: order.customer,
      status: order.status,
      items: order.items.map((item) => ({ name: item.name, quantity: item.quantity, price_cents: item.priceCents })),
      total_cents: totalCents(order),
      refundable_cents: refundableCents(order, await this.#ledger()),
    };
  }

  async refund(orderId: string, amountCents: number, reason: string, key: string): Promise<Record<string, unknown>> {
    const outcome = issueRefund(await this.#order(orderId), await this.#ledger(), key, amountCents, reason);
    if (outcome.kind === "rejected") {
      return { status: "rejected", rejection: outcome.rejection, refundable_cents: outcome.refundableCents };
    }
    await this.#saveLedger(outcome.ledger);
    return { status: "refunded", order_id: outcome.refund.orderId, amount_cents: outcome.refund.amountCents };
  }

  async #order(orderId: string): Promise<Order> {
    const orders = JSON.parse(await readFile(this.#ordersPath, "utf8")) as readonly StoredOrder[];
    const stored = orders.find((order) => order.id === orderId);
    if (stored === undefined) {
      throw new Error(`Order ${orderId} does not exist`);
    }
    return {
      id: stored.id,
      customer: stored.customer,
      status: stored.status,
      items: stored.items.map((item) => ({ name: item.name, quantity: item.quantity, priceCents: item.price_cents })),
    };
  }

  async #ledger(): Promise<readonly Refund[]> {
    let text: string;
    try {
      text = await readFile(this.#ledgerPath, "utf8");
    } catch (error) {
      if (isMissingFile(error)) {
        return [];
      }
      throw error;
    }
    return (JSON.parse(text) as readonly StoredRefund[]).map((refund) => ({
      key: refund.key,
      orderId: refund.order_id,
      amountCents: refund.amount_cents,
      reason: refund.reason,
    }));
  }

  async #saveLedger(ledger: readonly Refund[]): Promise<void> {
    const stored: StoredRefund[] = ledger.map((refund) => ({
      key: refund.key,
      order_id: refund.orderId,
      amount_cents: refund.amountCents,
      reason: refund.reason,
    }));
    await mkdir(dirname(this.#ledgerPath), { recursive: true });
    const pending = `${this.#ledgerPath}.tmp`;
    await writeFile(pending, JSON.stringify(stored, null, 2));
    await rename(pending, this.#ledgerPath);
  }
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}
