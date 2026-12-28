export const VOUCHER_LIMIT_CENTS = 1_000;

export type VoucherRejection = "invalid_amount" | "exceeds_limit";
export type Voucher = { readonly code: string; readonly orderId: string; readonly amountCents: number };

export function voucherRejection(amountCents: number): VoucherRejection | undefined {
  if (amountCents <= 0) {
    return "invalid_amount";
  }
  if (amountCents > VOUCHER_LIMIT_CENTS) {
    return "exceeds_limit";
  }
  return undefined;
}
