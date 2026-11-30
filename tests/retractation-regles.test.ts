/**
 * Withdrawal rules (shared/withdrawal.ts), no database involved.
 *
 * Deadline: Code de la consommation L221-18 and L221-19 (articles 641-642 of
 * the Code de procédure civile). Refund: L221-25.
 */
import { describe, it, expect } from "vitest";
import { computeWithdrawal, isGuadeloupeHoliday, withdrawalDeadline, isWithinWithdrawalPeriod } from "../shared/withdrawal";
import { gpDateTimeToUtc, gpDayISO, gpParts } from "../shared/dates";

/** Guadeloupe calendar day of the deadline, and its wall-clock time. */
function deadlineOf(purchaseDayISO: string, hour = 10) {
  const deadline = withdrawalDeadline(gpDateTimeToUtc(purchaseDayISO, hour, 0));
  const p = gpParts(deadline);
  return { day: gpDayISO(deadline), time: `${p.h}:${p.mi}` };
}

describe("withdrawalDeadline", () => {
  it("ends 14 days after the purchase day, at the very end of the day (Guadeloupe time)", () => {
    // Wednesday 4 November 2026 -> Wednesday 18 November 2026, 23:59.
    expect(deadlineOf("2026-11-04")).toEqual({ day: "2026-11-18", time: "23:59" });
  });

  it("does not depend on the time of day of the purchase", () => {
    expect(deadlineOf("2026-11-04", 0).day).toBe("2026-11-18");
    expect(deadlineOf("2026-11-04", 23).day).toBe("2026-11-18");
  });

  it("moves a Saturday or Sunday deadline to the next Monday", () => {
    // Saturday 7 Nov + 14 = Saturday 21 Nov -> Monday 23 Nov.
    expect(deadlineOf("2026-11-07").day).toBe("2026-11-23");
    // Sunday 8 Nov + 14 = Sunday 22 Nov -> Monday 23 Nov.
    expect(deadlineOf("2026-11-08").day).toBe("2026-11-23");
  });

  it("moves a public-holiday deadline to the next working day", () => {
    // 30 June 2026 + 14 = Tuesday 14 July (national holiday) -> Wednesday 15 July.
    expect(deadlineOf("2026-06-30").day).toBe("2026-07-15");
    // 13 May 2026 + 14 = Wednesday 27 May (abolition of slavery, Guadeloupe) -> 28 May.
    expect(deadlineOf("2026-05-13").day).toBe("2026-05-28");
    // 11 Dec 2026 + 14 = Friday 25 Dec -> Saturday, Sunday -> Monday 28 Dec.
    expect(deadlineOf("2026-12-11").day).toBe("2026-12-28");
  });

  it("knows the movable holidays (Easter Monday 2027 is 29 March)", () => {
    expect(isGuadeloupeHoliday("2027-03-29")).toBe(true);
    expect(isGuadeloupeHoliday("2027-03-30")).toBe(false);
    // Ascension 2027: 6 May. Whit Monday 2027: 17 May.
    expect(isGuadeloupeHoliday("2027-05-06")).toBe(true);
    expect(isGuadeloupeHoliday("2027-05-17")).toBe(true);
  });

  it("is open until the last instant and closed one millisecond later", () => {
    const purchasedAt = gpDateTimeToUtc("2026-11-04", 10, 0);
    const deadline = withdrawalDeadline(purchasedAt);
    expect(isWithinWithdrawalPeriod(purchasedAt, deadline)).toBe(true);
    expect(isWithinWithdrawalPeriod(purchasedAt, new Date(deadline.getTime() + 1))).toBe(false);
  });
});

describe("computeWithdrawal", () => {
  it("refunds the unused credits at the pack price (2 of 5 used: 3 x 17 = 51)", () => {
    expect(
      computeWithdrawal({ creditsBought: 5, amountPaidEuros: 85, currentBalance: 3, earlyStartRequested: true })
    ).toEqual({ creditsRemoved: 3, refundEuros: 51 });
  });

  it("refunds everything when nothing was used", () => {
    expect(
      computeWithdrawal({ creditsBought: 5, amountPaidEuros: 85, currentBalance: 5, earlyStartRequested: true })
    ).toEqual({ creditsRemoved: 5, refundEuros: 85 });
  });

  it("counts older credits as used first: a bigger balance never refunds more than the pack", () => {
    expect(
      computeWithdrawal({ creditsBought: 5, amountPaidEuros: 85, currentBalance: 12, earlyStartRequested: true })
    ).toEqual({ creditsRemoved: 5, refundEuros: 85 });
  });

  it("refunds nothing and removes nothing when every credit was used, or the balance is negative", () => {
    expect(
      computeWithdrawal({ creditsBought: 5, amountPaidEuros: 85, currentBalance: 0, earlyStartRequested: true })
    ).toEqual({ creditsRemoved: 0, refundEuros: 0 });
    expect(
      computeWithdrawal({ creditsBought: 5, amountPaidEuros: 85, currentBalance: -2, earlyStartRequested: true })
    ).toEqual({ creditsRemoved: 0, refundEuros: 0 });
  });

  it("refunds the full price when the buyer never asked to start early, even if credits were used", () => {
    expect(
      computeWithdrawal({ creditsBought: 5, amountPaidEuros: 85, currentBalance: 1, earlyStartRequested: false })
    ).toEqual({ creditsRemoved: 1, refundEuros: 85 });
  });

  it("rounds to the cent", () => {
    // 160 / 10 = 16; an uneven price: 100 / 3 credits, 1 unused -> 33.33.
    expect(
      computeWithdrawal({ creditsBought: 3, amountPaidEuros: 100, currentBalance: 1, earlyStartRequested: true })
    ).toEqual({ creditsRemoved: 1, refundEuros: 33.33 });
  });
});
