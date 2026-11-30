/**
 * Routes de lecture des credits et suivi d'un paiement.
 *
 * - Qui lit quel solde : le senior le sien, le referent celui de son senior,
 *   l'admin celui d'un senior designe (?seniorId=), personne d'autre.
 * - Le solde expose aussi les credits disponibles (solde - ateliers payants
 *   deja prevus).
 * - L'historique ne renvoie aucun identifiant interne.
 * - checkout-status : voir tests/credits-checkout.test.ts (faux Mollie).
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { resetDatabase, createUser, loginAs, createRelation, crediterSenior, anonymousAgent } from "./helpers";
import { prisma } from "../server/prisma";
import { storage } from "../server/storage";

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("GET /api/credits/balance", () => {
  it("renvoie le solde et les credits disponibles (ateliers prevus deduits)", async () => {
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR");
    const relation = await createRelation(senior.id, junior.id);
    await crediterSenior(senior.id, 3);
    await prisma.intervention.create({
      data: { relationId: relation.id, status: "CONFIRMED", scheduledDate: new Date("2026-06-15T14:00:00Z") },
    });

    const res = await (await loginAs(senior)).get("/api/credits/balance");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ balance: 3, available: 2 });
  });

  it("le referent lit le solde de son senior", async () => {
    const senior = await createUser("SENIOR");
    await crediterSenior(senior.id, 2);
    const referent = await createUser("REFERENT_SENIOR", { linkedSeniorId: senior.id });

    const res = await (await loginAs(referent)).get("/api/credits/balance");

    expect(res.body.balance).toBe(2);
  });

  it("un jeune n'a pas de solde (403)", async () => {
    const junior = await createUser("JUNIOR");
    expect((await (await loginAs(junior)).get("/api/credits/balance")).status).toBe(403);
  });

  it("un jeune ne peut pas lire le solde d'un senior via ?seniorId=", async () => {
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR");
    const res = await (await loginAs(junior)).get(`/api/credits/balance?seniorId=${senior.id}`);
    expect(res.status).toBe(403);
  });

  it("l'admin recoit 404 pour un senior inconnu ou un non-senior, au lieu d'un solde 0", async () => {
    const admin = await createUser("ADMIN");
    const junior = await createUser("JUNIOR");
    const agent = await loginAs(admin);

    expect((await agent.get("/api/credits/balance?seniorId=inconnu")).status).toBe(404);
    expect((await agent.get(`/api/credits/balance?seniorId=${junior.id}`)).status).toBe(404);
    expect((await agent.get("/api/credits/balance")).status).toBe(404);
  });
});

describe("GET /api/credits/history", () => {
  it("ne renvoie que type, montant, motif, date et acheteur", async () => {
    const senior = await createUser("SENIOR");
    await crediterSenior(senior.id, 2);

    const res = await (await loginAs(senior)).get("/api/credits/history");

    expect(res.status).toBe(200);
    expect(Object.keys(res.body[0]).sort()).toEqual(["amount", "createdAt", "id", "purchasedBy", "reason", "type"]);
  });

  it("dit qui a fait l'achat : le senior voit son aidant, l'aidant voit « vous », sans identifiant", async () => {
    const senior = await createUser("SENIOR");
    const aidant = await createUser("REFERENT_SENIOR", {
      linkedSeniorId: senior.id, firstName: "Marie", lastName: "Dupont",
    });
    // Achat en ligne fait par l'aidant pour le senior.
    await storage.createPayment({
      userId: aidant.id, amount: 15, label: "Pack 1", credits: 1,
      creditSeniorId: senior.id, triggeredById: aidant.id,
    });

    const vuParSenior = await (await loginAs(senior)).get("/api/credits/history");
    const vuParAidant = await (await loginAs(aidant)).get("/api/credits/history");

    expect(vuParSenior.body[0].purchasedBy).toEqual({ name: "Marie Dupont", isMe: false });
    expect(vuParAidant.body[0].purchasedBy).toEqual({ name: "Marie Dupont", isMe: true });
    expect(JSON.stringify(vuParSenior.body)).not.toContain(aidant.id);
  });

  it("pour un paiement saisi par l'admin, l'acheteur est la personne qui a paye, pas l'admin", async () => {
    const senior = await createUser("SENIOR", { firstName: "Paul", lastName: "Martin" });
    const admin = await createUser("ADMIN", { firstName: "Admin", lastName: "Feves" });
    await (await loginAs(admin))
      .post("/api/admin/payments")
      .send({ userId: senior.id, amount: 15, label: "Pack 1", credits: 1 });

    const res = await (await loginAs(senior)).get("/api/credits/history");

    expect(res.body[0].purchasedBy).toEqual({ name: "Paul Martin", isMe: true });
    expect(JSON.stringify(res.body)).not.toContain("Feves");
  });

  it("pas d'acheteur sur une consommation, un ajustement, ni un achat sans paiement rattache", async () => {
    const senior = await createUser("SENIOR");
    await crediterSenior(senior.id, 2); // achat sans PaymentRecord
    await prisma.creditLedger.create({
      data: { seniorId: senior.id, type: "CONSUMPTION", amount: -1, reason: "Atelier" },
    });

    const res = await (await loginAs(senior)).get("/api/credits/history");

    expect(res.body).toHaveLength(2);
    for (const ligne of res.body) expect(ligne.purchasedBy).toBeNull();
  });

  it("l'admin voit aussi l'acheteur dans l'historique complet", async () => {
    const senior = await createUser("SENIOR", { firstName: "Paul", lastName: "Martin" });
    const admin = await createUser("ADMIN");
    const agent = await loginAs(admin);
    await agent.post("/api/admin/payments").send({ userId: senior.id, amount: 15, label: "Pack 1", credits: 1 });

    const res = await agent.get(`/api/admin/credits/ledger?seniorId=${senior.id}`);

    expect(res.body[0].purchasedBy).toEqual({ name: "Paul Martin", isMe: false });
  });
});

describe("pas d'abonnement (#48 b)", () => {
  it("un paiement enregistre par l'admin n'ecrit plus subscriptionActive (ni senior ni referent payeur)", async () => {
    const senior = await createUser("SENIOR");
    const referent = await createUser("REFERENT_SENIOR", { linkedSeniorId: senior.id });
    const admin = await createUser("ADMIN");

    const res = await (await loginAs(admin))
      .post("/api/admin/payments")
      .send({ userId: referent.id, amount: 15, label: "Pack 1", credits: 1 });

    expect(res.status).toBe(201);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: senior.id } })).subscriptionActive).toBe(false);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: referent.id } })).subscriptionActive).toBe(false);
  });
});

describe("GET /api/credits/payment-status", () => {
  it("dit sans connexion si le paiement en ligne est ouvert", async () => {
    const agent = await anonymousAgent();

    const res = await agent.get("/api/credits/payment-status");

    expect(res.status).toBe(200);
    // tests/setup.ts configure un prestataire factice.
    expect(res.body).toEqual({ online: true });
  });
});
