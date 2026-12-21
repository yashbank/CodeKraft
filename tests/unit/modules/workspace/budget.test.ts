import { describe, expect, it } from "vitest";
import { discountMinor, summarizeBudget, type BudgetInput } from "@/modules/workspace/budget";

const base: BudgetInput = {
  proposedMinor: null,
  discountType: "amount",
  discountValue: 0,
  acceptedMinor: null,
  advanceMinor: 0,
  paid: false,
  costs: [],
  splits: [],
};

describe("workspace budget", () => {
  it("empty budget is all zero with no payment status", () => {
    const s = summarizeBudget(base);
    expect(s).toMatchObject({ finalMinor: 0, netMinor: 0, dueMinor: 0, paymentStatus: "none" });
    expect(s.shares).toEqual([]);
  });

  it("percent discount rounds half up and never exceeds proposed", () => {
    expect(discountMinor(100_00, "percent", 1_250)).toBe(12_50);
    expect(discountMinor(333, "percent", 5_000)).toBe(167);
    expect(discountMinor(100_00, "amount", 500_00)).toBe(100_00);
    expect(discountMinor(null, "amount", 10)).toBe(0);
  });

  it("final is accepted when set, else proposed minus discount", () => {
    expect(
      summarizeBudget({ ...base, proposedMinor: 50_000_00, discountValue: 5_000_00 }).finalMinor,
    ).toBe(45_000_00);
    expect(
      summarizeBudget({ ...base, proposedMinor: 50_000_00, acceptedMinor: 42_000_00 }).finalMinor,
    ).toBe(42_000_00);
  });

  it("net subtracts costs and splits sum exactly to net", () => {
    const s = summarizeBudget({
      ...base,
      acceptedMinor: 10_001,
      costs: [{ amountMinor: 1_000 }, { amountMinor: 2_000 }],
      splits: [
        { userId: "a", bps: 6_000 },
        { userId: "b", bps: 4_000 },
      ],
    });
    expect(s.costsMinor).toBe(3_000);
    expect(s.netMinor).toBe(7_001);
    expect(s.shares.reduce((a, x) => a + x.amountMinor, 0)).toBe(7_001);
    expect(s.shares[0]?.amountMinor).toBe(4_201);
    expect(s.splitsIncomplete).toBe(false);
  });

  it("incomplete splits are flagged and not inflated", () => {
    const s = summarizeBudget({
      ...base,
      acceptedMinor: 10_000,
      splits: [{ userId: "a", bps: 5_000 }],
    });
    expect(s.shares[0]?.amountMinor).toBe(5_000);
    expect(s.splitsIncomplete).toBe(true);
  });

  it("losses stay negative", () => {
    const s = summarizeBudget({ ...base, acceptedMinor: 1_000, costs: [{ amountMinor: 1_500 }] });
    expect(s.netMinor).toBe(-500);
  });

  it("payment status: unpaid, partial, paid", () => {
    const b = { ...base, acceptedMinor: 10_000 };
    expect(summarizeBudget(b).paymentStatus).toBe("unpaid");
    expect(summarizeBudget({ ...b, advanceMinor: 4_000 })).toMatchObject({
      paymentStatus: "partial",
      dueMinor: 6_000,
    });
    expect(summarizeBudget({ ...b, advanceMinor: 10_000 }).paymentStatus).toBe("paid");
    expect(summarizeBudget({ ...b, paid: true })).toMatchObject({
      paymentStatus: "paid",
      dueMinor: 0,
    });
  });
});
