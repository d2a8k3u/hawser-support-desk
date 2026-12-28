import { totalCents, type Order, type OrderStatus } from "./refunds.ts";

export type Cancellation = {
  readonly key: string;
  readonly orderId: string;
  readonly amountCents: number;
  readonly reason: string;
};

export type CancellationOutcome =
  | { readonly kind: "cancelled"; readonly cancellation: Cancellation; readonly cancellations: readonly Cancellation[] }
  | { readonly kind: "not_cancellable"; readonly orderStatus: OrderStatus };

export function withCancellations(order: Order, cancellations: readonly Cancellation[]): Order {
  const isCancelled = cancellations.some((cancellation) => cancellation.orderId === order.id);
  return isCancelled ? { ...order, status: "cancelled" } : order;
}

export function cancelOrder(
  order: Order,
  cancellations: readonly Cancellation[],
  key: string,
  reason: string,
): CancellationOutcome {
  const alreadyMade = cancellations.find((cancellation) => cancellation.key === key);
  if (alreadyMade !== undefined) {
    return { kind: "cancelled", cancellation: alreadyMade, cancellations };
  }
  if (order.status !== "paid") {
    return { kind: "not_cancellable", orderStatus: order.status };
  }
  const cancellation = { key, orderId: order.id, amountCents: totalCents(order), reason };
  return { kind: "cancelled", cancellation, cancellations: [...cancellations, cancellation] };
}
