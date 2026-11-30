/**
 * Whose credits does this user act on? A senior pays for themselves, a
 * referent for the senior they are linked to. Nobody else has a balance
 * (juniors never pay, see docs/decisions.md). Single source for every route
 * that reads or buys credits.
 */
export function creditOwnerId(user: { id: string; role: string; linkedSeniorId?: string | null }): string | null {
  if (user.role === "SENIOR") return user.id;
  if (user.role === "REFERENT_SENIOR" && user.linkedSeniorId) return user.linkedSeniorId;
  return null;
}

/**
 * Who may buy credit offers? Exactly the users who have a balance to act on
 * (creditOwnerId !== null): a senior, and a referent *linked* to a senior.
 * A referent without a linked senior, a junior, an admin or a teacher cannot
 * buy. One rule only, so the buy buttons, /mes-ateliers and the server
 * credit routes always agree. 1 referent = 1 senior (docs/decisions.md).
 */
export function canBuyCredits(
  user: { id: string; role: string; linkedSeniorId?: string | null } | null | undefined,
): boolean {
  if (!user) return false;
  return creditOwnerId(user) !== null;
}

/**
 * What to tell a user whose booking was refused with INSUFFICIENT_CREDITS
 * (HTTP 402). The server rule is unchanged; only the wording depends on who
 * is asking. A junior never pays, so is never offered to buy; the "buy"
 * action is offered only to users who can buy (canBuyCredits).
 */
export function insufficientCreditsNotice(
  user: { id: string; role: string; linkedSeniorId?: string | null } | null | undefined,
): { title: string; message: string; canBuy: boolean } {
  const title = "Plus d'atelier disponible";
  if (user?.role === "JUNIOR") {
    return { title, message: "Le senior n'a plus d'atelier disponible.", canBuy: false };
  }
  return { title, message: "Vous n'avez plus d'atelier disponible.", canBuy: canBuyCredits(user) };
}

/** Balance as sent to the client: ledger total, and what is left once planned paid meetings are set aside. */
export interface CreditBalanceResponse {
  balance: number;
  available: number;
}

/**
 * Who paid for a purchase line. `isMe` lets the page say "vous" without ever
 * sending the payer's id.
 */
export interface CreditPurchaser {
  name: string;
  isMe: boolean;
}

/** A ledger line as shown to seniors and referents (no internal ids). */
export interface CreditHistoryEntry {
  id: string;
  type: "PURCHASE" | "CONSUMPTION" | "ADJUSTMENT";
  amount: number;
  reason: string | null;
  createdAt: string;
  /** Only for a purchase whose payer is known; null otherwise. */
  purchasedBy: CreditPurchaser | null;
}

/** Wording of the "who bought" line, shared by the user page and the admin view. */
export function purchasedByLabel(purchasedBy: CreditPurchaser): string {
  return purchasedBy.isMe ? "Acheté par vous" : `Acheté par ${purchasedBy.name}`;
}

/**
 * A ledger line as shown to admins: adds who made it and, for a manual
 * adjustment, the provider reference and the admin's note. Never sent to
 * seniors or referents (see CreditHistoryEntry).
 */
export interface AdminCreditLedgerEntry extends CreditHistoryEntry {
  externalReference: string | null;
  adminNote: string | null;
  triggeredByName: string | null;
}

/** What the senior reads in their history for a manual adjustment. */
export function creditAdjustmentReason(amount: number, afterRefund: boolean): string {
  if (afterRefund) return "Achat remboursé — crédits retirés";
  return amount > 0 ? "Crédits ajoutés par l'équipe" : "Crédits retirés par l'équipe";
}

/**
 * - credited: paid and credits added.
 * - processing: being confirmed (or unknown to this user): wait.
 * - unpaid: the payer left the payment page without paying. Not charged.
 * - failed: cancelled, expired or refused. Not charged.
 */
export interface CheckoutStatusResponse {
  status: "credited" | "processing" | "unpaid" | "failed";
}

/**
 * Longest meeting that can still be the free first meeting of a relation
 * (decision 2026-10-12). Shared so the form defaults to a free duration.
 */
export const FREE_FIRST_MEETING_MAX_MINUTES = 30;

/**
 * Length of a workshop when nobody chose one (decision 2026-10-20): form
 * default and server default. The free first meeting keeps its own 30 minutes.
 */
export const DEFAULT_WORKSHOP_MINUTES = 60;

/**
 * Longest request (decision 2026-11-30): 1 workshop = 1 hour = 1 credit.
 * Someone who wants more books another workshop ("Demander un autre atelier"),
 * so each hour is accepted, debited and closed on its own.
 */
export const MAX_WORKSHOP_MINUTES = 60;

/**
 * Length the request form starts with: the free duration for a first meeting,
 * otherwise the default workshop, never longer than the chosen slot (or the
 * 1 h server maximum).
 */
export function defaultDurationMinutes(isFirst: boolean, slotMinutes?: number): number {
  const base = isFirst ? FREE_FIRST_MEETING_MAX_MINUTES : DEFAULT_WORKSHOP_MINUTES;
  return slotMinutes === undefined ? base : Math.min(base, slotMinutes, MAX_WORKSHOP_MINUTES);
}
