/**
 * Right of withdrawal on credit purchases (Code de la consommation).
 *
 * - L221-18: 14 days from the conclusion of a service contract.
 * - L221-19: computed as per articles 641 and 642 of the Code de procédure
 *   civile: the day of purchase does not count, the period ends at the end of
 *   the last day, and a last day falling on a Saturday, Sunday or public
 *   holiday is pushed to the next working day.
 * - L221-25: if the consumer expressly asked for the service to start before
 *   the end of the period, they owe the share of the price for what was
 *   provided (proportional to the total price). Without that express request,
 *   they owe nothing: everything is refunded.
 *
 * Pure functions, shared by the server (which decides) and the client (which
 * displays). Dates are Guadeloupe calendar days (UTC-4, no DST).
 */
import { addDaysISO, gpDayISO, gpDateTimeToUtc, partsFromISO } from "./dates";

export const WITHDRAWAL_PERIOD_DAYS = 14;

/** Easter Sunday (Gregorian, anonymous algorithm), as "YYYY-MM-DD". */
function easterISO(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/**
 * Public holidays in Guadeloupe: national ones, 27 May (abolition of slavery)
 * and 21 July (Victor Schœlcher). Good Friday is added as a precaution.
 * Counting a day too many only makes the period longer, which is always
 * lawful; counting one too few is not.
 */
export function isGuadeloupeHoliday(iso: string): boolean {
  const { y } = partsFromISO(iso);
  const md = iso.slice(5, 10);
  const fixed = ["01-01", "05-01", "05-08", "05-27", "07-14", "07-21", "08-15", "11-01", "11-11", "12-25"];
  if (fixed.includes(md)) return true;
  const easter = easterISO(y);
  const movable = [-2, 1, 39, 50].map((offset) => addDaysISO(easter, offset));
  return movable.includes(iso);
}

function isNonWorkingDay(iso: string): boolean {
  const { dow } = partsFromISO(iso);
  return dow === 0 || dow === 6 || isGuadeloupeHoliday(iso);
}

/** Last instant (Guadeloupe 23:59:59.999) at which a purchase can be withdrawn. */
export function withdrawalDeadline(purchasedAt: Date): Date {
  let lastDay = addDaysISO(gpDayISO(purchasedAt), WITHDRAWAL_PERIOD_DAYS);
  while (isNonWorkingDay(lastDay)) lastDay = addDaysISO(lastDay, 1);
  const nextDayStart = gpDateTimeToUtc(addDaysISO(lastDay, 1), 0, 0);
  return new Date(nextDayStart.getTime() - 1);
}

export function isWithinWithdrawalPeriod(purchasedAt: Date, now: Date = new Date()): boolean {
  return now.getTime() <= withdrawalDeadline(purchasedAt).getTime();
}

export interface WithdrawalComputation {
  /** Credits removed from the balance: the unused part of this purchase. */
  creditsRemoved: number;
  /** Amount FEVES must refund, in euros (2 decimals). */
  refundEuros: number;
}

/**
 * Credits are used oldest first, so the credits of this purchase are the last
 * ones still on the balance: unused = min(credits bought, current balance).
 * Booked but not yet held workshops are not "provided": they count as unused.
 */
export function computeWithdrawal(input: {
  creditsBought: number;
  amountPaidEuros: number;
  currentBalance: number;
  earlyStartRequested: boolean;
}): WithdrawalComputation {
  const unused = Math.max(0, Math.min(input.creditsBought, input.currentBalance));
  if (!input.earlyStartRequested) {
    return { creditsRemoved: unused, refundEuros: round2(input.amountPaidEuros) };
  }
  const perCredit = input.creditsBought > 0 ? input.amountPaidEuros / input.creditsBought : 0;
  return { creditsRemoved: unused, refundEuros: round2(unused * perCredit) };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** GET /api/credits/withdrawable — one online purchase still open to withdrawal. */
export interface WithdrawablePurchaseResponse {
  id: string;
  label: string;
  amountEuros: number;
  creditsBought: number;
  purchasedAt: string;
  deadline: string;
  earlyStartRequested: boolean;
  /** What a withdrawal right now would give (the server recomputes on submit). */
  estimate: WithdrawalComputation;
}

/** POST /api/credits/purchases/:id/withdraw */
export interface WithdrawalResponse {
  creditsRemoved: number;
  refundEuros: number;
  sentAt: string;
  /** false when the receipt e-mail could not be sent: an admin sends it. */
  receiptSent: boolean;
}
