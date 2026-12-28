export type OrderStatus = "paid" | "shipped" | "delivered" | "cancelled";
export type RefundRejection = "invalid_amount" | "not_delivered" | "exceeds_refundable";

export type LineItem = { readonly name: string; readonly quantity: number; readonly priceCents: number };

export type Order = {
  readonly id: string;
  readonly customer: string;
  readonly email: string;
  readonly status: OrderStatus;
  readonly items: readonly LineItem[];
};

export type Refund = {
  readonly key: string;
  readonly orderId: string;
  readonly amountCents: number;
  readonly reason: string;
};

export type RefundOutcome =
  | { readonly kind: "issued"; readonly refund: Refund; readonly ledger: readonly Refund[] }
  | { readonly kind: "rejected"; readonly rejection: RefundRejection; readonly refundableCents: number };

export function totalCents(order: Order): number {
  return order.items.reduce((sum, item) => sum + item.quantity * item.priceCents, 0);
}

export function refundableCents(order: Order, ledger: readonly Refund[]): number {
  if (order.status !== "delivered") {
    return 0;
  }
  const refunded = ledger
    .filter((refund) => refund.orderId === order.id)
    .reduce((sum, refund) => sum + refund.amountCents, 0);
  return totalCents(order) - refunded;
}

export function issueRefund(
  order: Order,
  ledger: readonly Refund[],
  key: string,
  amountCents: number,
  reason: string,
): RefundOutcome {
  const alreadyIssued = ledger.find((refund) => refund.key === key);
  if (alreadyIssued !== undefined) {
    return { kind: "issued", refund: alreadyIssued, ledger };
  }
  const rejection = rejectionOf(order, ledger, amountCents);
  if (rejection !== undefined) {
    return { kind: "rejected", rejection, refundableCents: refundableCents(order, ledger) };
  }
  const refund = { key, orderId: order.id, amountCents, reason };
  return { kind: "issued", refund, ledger: [...ledger, refund] };
}

function rejectionOf(order: Order, ledger: readonly Refund[], amountCents: number): RefundRejection | undefined {
  if (amountCents <= 0) {
    return "invalid_amount";
  }
  if (order.status !== "delivered") {
    return "not_delivered";
  }
  if (amountCents > refundableCents(order, ledger)) {
    return "exceeds_refundable";
  }
  return undefined;
}
