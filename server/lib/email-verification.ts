import crypto from "crypto";

/**
 * Link "Confirmer mon adresse e-mail". Signed, not stored: the token carries
 * the user id, the address and an expiry, sealed with an HMAC of
 * SESSION_SECRET. Nothing to clean up in the database, and a link sent to an
 * old address stops working if the address changes.
 *
 * Non-blocking by decision (2026-11-30): an unconfirmed account can still log
 * in; it only sees a reminder banner, and the admin sees who has not confirmed.
 */
export const EMAIL_VERIFICATION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function key(): Buffer {
  const secret = process.env.SESSION_SECRET;
  if (!secret) throw new Error("SESSION_SECRET is required");
  // Derived key: the session secret is never used as-is for another purpose.
  return crypto.createHmac("sha256", secret).update("email-verification").digest();
}

function sign(payload: string): string {
  return crypto.createHmac("sha256", key()).update(payload).digest("base64url");
}

export function createEmailVerificationToken(
  userId: string,
  email: string,
  now: number = Date.now(),
): string {
  const payload = Buffer.from(
    JSON.stringify({ u: userId, e: email.toLowerCase().trim(), x: now + EMAIL_VERIFICATION_TTL_MS }),
  ).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export type EmailVerificationCheck =
  | { ok: true; userId: string; email: string }
  | { ok: false; reason: "invalid" | "expired" };

/** Signature first, then expiry. The caller still compares the address with the account's. */
export function readEmailVerificationToken(token: string, now: number = Date.now()): EmailVerificationCheck {
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined) return { ok: false, reason: "invalid" };

  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) {
    return { ok: false, reason: "invalid" };
  }

  let data: unknown;
  try {
    data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "invalid" };
  }
  const { u, e, x } = (data ?? {}) as { u?: unknown; e?: unknown; x?: unknown };
  if (typeof u !== "string" || typeof e !== "string" || typeof x !== "number") {
    return { ok: false, reason: "invalid" };
  }
  if (x < now) return { ok: false, reason: "expired" };
  return { ok: true, userId: u, email: e };
}
