import type { ApprovalAttempt, ApprovalAuthorizer } from "hawser-agents";

export const SUPERVISORS_VARIABLE = "SUPPORT_DESK_SUPERVISORS";
export const SUPERVISOR_LIMIT_CENTS = 5_000;

export function supervisorsFrom(env: Readonly<Record<string, string | undefined>>): ReadonlySet<string> {
  const names = (env[SUPERVISORS_VARIABLE] ?? "").split(",").map((name) => name.trim());
  return new Set(names.filter((name) => name !== ""));
}

export function mayDecide(attempt: ApprovalAttempt, supervisors: ReadonlySet<string>): boolean {
  if (!attempt.approved || attempt.request.tool !== "issue_refund") {
    return true;
  }
  const amountCents = attempt.request.arguments["amount_cents"];
  const isWithinLimit = typeof amountCents === "number" && amountCents <= SUPERVISOR_LIMIT_CENTS;
  return isWithinLimit || (attempt.actor !== undefined && supervisors.has(attempt.actor));
}

export function approvalAuthorizer(supervisors: ReadonlySet<string>): ApprovalAuthorizer {
  return async (attempt) => mayDecide(attempt, supervisors);
}
