/**
 * "Renoncer au contrat ici" (Code de la consommation L221-21, D221-5):
 * GET /api/credits/withdrawable and POST /api/credits/purchases/:id/withdraw.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import request from "supertest";
import { resetDatabase, createUser, loginAs, getApp } from "./helpers";
import { prisma } from "../server/prisma";
import { storage } from "../server/storage";

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const DECLARATION = { firstName: "Marie", lastName: "Durand", email: "marie@example.com" };

/** An online purchase of 5 credits for 85 €, made by `buyerId` for `seniorId`. */
async function buyOnline(
  seniorId: string,
  buyerId = seniorId,
  opts: { date?: Date; earlyStart?: boolean; session?: string } = {}
) {
  return storage.createPayment({
    userId: buyerId,
    amount: 85,
    label: "Achat en ligne — Pack de 5 ateliers",
    credits: 5,
    creditSeniorId: seniorId,
    triggeredById: buyerId,
    externalPaymentId: opts.session ?? `tr_test_${Math.random().toString(36).slice(2)}`,
    date: opts.date,
    earlyStartRequestedAt: opts.earlyStart === false ? null : new Date(),
  });
}

/** Two workshops held: the ledger records them as consumptions. */
async function consume(seniorId: string, n: number) {
  await prisma.creditLedger.create({
    data: { seniorId, type: "CONSUMPTION", amount: -n, reason: "Ateliers réalisés (test)" },
  });
}

describe("GET /api/credits/withdrawable", () => {
  it("refuse a logged-out visitor", async () => {
    const app = await getApp();
    const res = await request(app).get("/api/credits/withdrawable");
    expect(res.status).toBe(401);
  });

  it("lists a recent online purchase with its deadline and the refund it would give", async () => {
    const senior = await createUser("SENIOR");
    const payment = await buyOnline(senior.id);
    await consume(senior.id, 2);
    const agent = await loginAs(senior);

    const res = await agent.get("/api/credits/withdrawable");
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0]).toMatchObject({
      id: payment.id,
      creditsBought: 5,
      earlyStartRequested: true,
      estimate: { creditsRemoved: 3, refundEuros: 51 },
    });
    expect(new Date(res.body[0].deadline).getTime()).toBeGreaterThan(Date.now());
  });

  it("hides old, withdrawn, offline and other people's purchases", async () => {
    const senior = await createUser("SENIOR");
    const other = await createUser("SENIOR");
    await buyOnline(senior.id, senior.id, { date: new Date(Date.now() - 20 * 24 * 60 * 60 * 1000) });
    await buyOnline(other.id);
    await storage.createPayment({
      userId: senior.id, amount: 85, label: "Paiement hors ligne", credits: 5, creditSeniorId: senior.id, triggeredById: senior.id,
    });
    const agent = await loginAs(senior);
    const res = await agent.get("/api/credits/withdrawable");
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });
});

describe("POST /api/credits/purchases/:id/withdraw", () => {
  it("removes the unused credits, records the declaration and returns the pro-rata refund", async () => {
    const senior = await createUser("SENIOR");
    const payment = await buyOnline(senior.id);
    await consume(senior.id, 2);
    const agent = await loginAs(senior);

    const res = await agent.post(`/api/credits/purchases/${payment.id}/withdraw`).send(DECLARATION);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ creditsRemoved: 3, refundEuros: 51 });

    expect(await storage.getCreditBalance(senior.id)).toBe(0);
    const saved = await prisma.paymentRecord.findUniqueOrThrow({ where: { id: payment.id } });
    expect(saved.withdrawnAt).not.toBeNull();
    expect(saved.withdrawalName).toBe("Marie Durand");
    expect(saved.withdrawalEmail).toBe("marie@example.com");
    expect(saved.withdrawalRefundEuros).toBe(51);

    // The purchase is no longer offered.
    const list = await agent.get("/api/credits/withdrawable");
    expect(list.body).toEqual([]);
  });

  it("refunds the full price when the buyer never asked to start early", async () => {
    const senior = await createUser("SENIOR");
    const payment = await buyOnline(senior.id, senior.id, { earlyStart: false });
    await consume(senior.id, 4);
    const agent = await loginAs(senior);
    const res = await agent.post(`/api/credits/purchases/${payment.id}/withdraw`).send(DECLARATION);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ creditsRemoved: 1, refundEuros: 85 });
  });

  it("says the receipt was not sent when the e-mail fails, and asks an admin to send it", async () => {
    const senior = await createUser("SENIOR");
    await createUser("ADMIN");
    const payment = await buyOnline(senior.id);
    const agent = await loginAs(senior);
    // Brevo configured but refusing the key (the case seen with a revoked key).
    vi.stubEnv("BREVO_API_KEY", "cle-refusee");
    const bodies: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: string }) => {
      bodies.push(init.body);
      const receipt = JSON.parse(init.body).subject.startsWith("Accusé");
      return new Response(JSON.stringify(receipt ? { message: "Key not found" } : {}), { status: receipt ? 401 : 200 });
    }));
    try {
      const res = await agent.post(`/api/credits/purchases/${payment.id}/withdraw`).send(DECLARATION);
      expect(res.status).toBe(200);
      expect(res.body.receiptSent).toBe(false);
      await vi.waitFor(() => expect(bodies.some((b) => b.includes("Rétractation à rembourser"))).toBe(true));
      const adminMail = bodies.find((b) => b.includes("Rétractation à rembourser"))!;
      expect(adminMail).toContain("pas pu être envoyé");
      expect(adminMail).toContain(DECLARATION.email);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("says the receipt was sent when Brevo accepts it", async () => {
    const senior = await createUser("SENIOR");
    const payment = await buyOnline(senior.id);
    const agent = await loginAs(senior);
    vi.stubEnv("BREVO_API_KEY", "cle-valide");
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ messageId: "x" }), { status: 201 })));
    try {
      const res = await agent.post(`/api/credits/purchases/${payment.id}/withdraw`).send(DECLARATION);
      expect(res.status).toBe(200);
      expect(res.body.receiptSent).toBe(true);
    } finally {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    }
  });

  it("works only once, even with two clicks at the same time", async () => {
    const senior = await createUser("SENIOR");
    const payment = await buyOnline(senior.id);
    const agent = await loginAs(senior);
    const [a, b] = await Promise.all([
      agent.post(`/api/credits/purchases/${payment.id}/withdraw`).send(DECLARATION),
      agent.post(`/api/credits/purchases/${payment.id}/withdraw`).send(DECLARATION),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(await storage.getCreditBalance(senior.id)).toBe(0);
  });

  it("refuses after the 14-day period", async () => {
    const senior = await createUser("SENIOR");
    const payment = await buyOnline(senior.id, senior.id, { date: new Date(Date.now() - 20 * 24 * 60 * 60 * 1000) });
    const agent = await loginAs(senior);
    const res = await agent.post(`/api/credits/purchases/${payment.id}/withdraw`).send(DECLARATION);
    expect(res.status).toBe(400);
    expect(await storage.getCreditBalance(senior.id)).toBe(5);
  });

  it("refuses someone else's purchase without revealing it", async () => {
    const senior = await createUser("SENIOR");
    const intruder = await createUser("SENIOR");
    const payment = await buyOnline(senior.id);
    const agent = await loginAs(intruder);
    const res = await agent.post(`/api/credits/purchases/${payment.id}/withdraw`).send(DECLARATION);
    expect(res.status).toBe(404);
    expect(await storage.getCreditBalance(senior.id)).toBe(5);
  });

  it("lets the aidant who paid withdraw; the credits leave the senior's balance", async () => {
    const senior = await createUser("SENIOR");
    const aidant = await createUser("REFERENT_SENIOR", { linkedSeniorId: senior.id });
    const payment = await buyOnline(senior.id, aidant.id);
    const agent = await loginAs(aidant);
    const res = await agent.post(`/api/credits/purchases/${payment.id}/withdraw`).send(DECLARATION);
    expect(res.status).toBe(200);
    expect(await storage.getCreditBalance(senior.id)).toBe(0);
  });

  it("refuses an offline payment (to be handled by the team)", async () => {
    const senior = await createUser("SENIOR");
    const payment = await storage.createPayment({
      userId: senior.id, amount: 85, label: "Paiement hors ligne", credits: 5, creditSeniorId: senior.id, triggeredById: senior.id,
    });
    const agent = await loginAs(senior);
    const res = await agent.post(`/api/credits/purchases/${payment.id}/withdraw`).send(DECLARATION);
    expect(res.status).toBe(400);
  });

  it("refuses an incomplete declaration (name, first name and e-mail are required)", async () => {
    const senior = await createUser("SENIOR");
    const payment = await buyOnline(senior.id);
    const agent = await loginAs(senior);
    for (const body of [{}, { ...DECLARATION, firstName: " " }, { ...DECLARATION, email: "pas-un-email" }]) {
      const res = await agent.post(`/api/credits/purchases/${payment.id}/withdraw`).send(body);
      expect(res.status).toBe(400);
    }
    expect(await storage.getCreditBalance(senior.id)).toBe(5);
  });
});

// The webhook side (express request read from Mollie) is in credits-checkout.test.ts.

// Silence the "no Brevo key" warnings of sendEmail in this file.
vi.spyOn(console, "warn").mockImplementation(() => {});
