/**
 * Workspace budget maths: pure, integer minor units only (NFR-DATA-03).
 *
 *   final  = accepted, else proposed − discount (never below 0)
 *   costs  = Σ cost lines
 *   net    = final − costs (may be negative: a loss is shown, not hidden)
 *   shares = net split by partner basis points (largest remainder, Σ shares = net exactly)
 *   due    = final − advance (0 once paid)
 */
import { allocateLargestRemainder, divRoundHalfUp } from "@/lib/money";

export const BPS_FULL = 10_000;

export interface BudgetInput {
  proposedMinor: number | null;
  discountType: "amount" | "percent";
  /** Minor units for `amount`, basis points for `percent`. */
  discountValue: number;
  acceptedMinor: number | null;
  advanceMinor: number;
  paid: boolean;
  costs: readonly { amountMinor: number }[];
  splits: readonly { userId: string; bps: number }[];
}

export type PaymentStatus = "none" | "unpaid" | "partial" | "paid";

export interface BudgetSummary {
  discountMinor: number;
  finalMinor: number;
  costsMinor: number;
  netMinor: number;
  dueMinor: number;
  paymentStatus: PaymentStatus;
  shares: { userId: string; bps: number; amountMinor: number }[];
  /** True when splits exist and do not add up to 100%. */
  splitsIncomplete: boolean;
}

export function discountMinor(
  proposedMinor: number | null,
  type: BudgetInput["discountType"],
  value: number,
): number {
  if (proposedMinor === null || proposedMinor <= 0 || value <= 0) return 0;
  const raw =
    type === "percent"
      ? Number(divRoundHalfUp(BigInt(proposedMinor) * BigInt(value), BigInt(BPS_FULL)))
      : value;
  return Math.min(raw, proposedMinor);
}

export function summarizeBudget(input: BudgetInput): BudgetSummary {
  const discount = discountMinor(input.proposedMinor, input.discountType, input.discountValue);
  const finalMinor = input.acceptedMinor ?? Math.max(0, (input.proposedMinor ?? 0) - discount);
  const costsMinor = input.costs.reduce((sum, c) => sum + c.amountMinor, 0);
  const netMinor = finalMinor - costsMinor;
  const dueMinor = input.paid ? 0 : Math.max(0, finalMinor - input.advanceMinor);

  let paymentStatus: PaymentStatus = "none";
  if (finalMinor > 0) {
    if (input.paid || dueMinor === 0) paymentStatus = "paid";
    else if (input.advanceMinor > 0) paymentStatus = "partial";
    else paymentStatus = "unpaid";
  }

  const weights = input.splits.map((s) => s.bps);
  const totalBps = weights.reduce((a, b) => a + b, 0);
  let shares: BudgetSummary["shares"] = [];
  if (input.splits.length > 0 && totalBps > 0) {
    // Allocate against a full 100% so an incomplete split never inflates anyone's share.
    const padded = totalBps < BPS_FULL ? [...weights, BPS_FULL - totalBps] : weights;
    const parts = allocateLargestRemainder(netMinor, padded);
    shares = input.splits.map((s, i) => ({
      userId: s.userId,
      bps: s.bps,
      amountMinor: parts[i] ?? 0,
    }));
  }

  return {
    discountMinor: discount,
    finalMinor,
    costsMinor,
    netMinor,
    dueMinor,
    paymentStatus,
    shares,
    splitsIncomplete: input.splits.length > 0 && totalBps !== BPS_FULL,
  };
}
