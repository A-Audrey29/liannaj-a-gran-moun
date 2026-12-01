/**
 * Corrections de l'audit des parcours du 2026-12-01.
 *
 *  1. Supprimer un compte qui a signale, demande sa suppression ou ete
 *     recommande par l'admin echouait (500, contraintes RESTRICT).
 *  2. Supprimer un compte effacait ses paiements (conserves 10 ans).
 *  3. Fermer une relation laissait ses rencontres a venir : credits bloques,
 *     le jeune pouvait encore confirmer, la cloture auto debitait.
 *  4. "Trouver un profil" et les relations envoyaient e-mail, date de
 *     naissance et ecole de l'autre personne (mineurs compris).
 *  5. Un compte suspendu ne pouvait pas etre reactive, et son message de
 *     connexion parlait d'une validation en attente.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";

vi.mock("../server/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue(null),
}));

import {
  resetDatabase,
  createUser,
  loginAs,
  anonymousAgent,
  createRelation,
  crediterSenior,
  MOT_DE_PASSE_TEST,
} from "./helpers";
import { prisma } from "../server/prisma";

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const inDays = (d: number) => new Date(Date.now() + d * 24 * 3600 * 1000);

describe("1-2. Suppression d'un compte par l'admin", () => {
  it("supprime un compte qui a demande sa suppression ; la demande reste, anonyme", async () => {
    const admin = await createUser("ADMIN");
    const senior = await createUser("SENIOR", { firstName: "Jeanne", lastName: "Partir" });
    const asSenior = await loginAs(senior);
    expect((await asSenior.post("/api/account/deletion-request").send({ confirmed: true })).status).toBe(201);

    const res = await (await loginAs(admin)).delete(`/api/admin/users/${senior.id}`);
    expect(res.status).toBe(200);

    expect(await prisma.user.findUnique({ where: { id: senior.id } })).toBeNull();
    const [report] = await prisma.report.findMany({ where: { reason: "ACCOUNT_DELETION" } });
    expect(report.reporterId).toBeNull();
    expect(report.status).toBe("HANDLED");
    // Le message portait le nom et l'e-mail : il ne doit plus les contenir.
    expect(report.message).not.toContain("Partir");
    expect(report.message).not.toContain(senior.email);
  });

  it("supprime un compte recommande par l'admin et un compte ayant signale une relation", async () => {
    const admin = await createUser("ADMIN");
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR");
    const relation = await createRelation(senior.id, junior.id);
    await prisma.adminRecommendation.create({ data: { seniorId: senior.id, juniorId: junior.id } });
    const asSenior = await loginAs(senior);
    expect((await asSenior.post("/api/reports").send({ reason: "PERSON", relationId: relation.id, message: "souci" })).status).toBe(201);

    const asAdmin = await loginAs(admin);
    expect((await asAdmin.delete(`/api/admin/users/${junior.id}`)).status).toBe(200);
    expect((await asAdmin.delete(`/api/admin/users/${senior.id}`)).status).toBe(200);

    expect(await prisma.adminRecommendation.count()).toBe(0);
    const [report] = await prisma.report.findMany();
    expect(report.reporterId).toBeNull();
    expect(report.message).toBe("souci");
  });

  it("garde le paiement, avec l'identite de l'acheteur figee, apres suppression du compte", async () => {
    const admin = await createUser("ADMIN");
    const senior = await createUser("SENIOR", { firstName: "Paul", lastName: "Acheteur" });
    const asAdmin = await loginAs(admin);
    const pay = await asAdmin.post("/api/admin/payments").send({ userId: senior.id, amount: 85, label: "Pack 5", credits: 5 });
    expect(pay.status).toBe(201);

    expect((await asAdmin.delete(`/api/admin/users/${senior.id}`)).status).toBe(200);

    const payment = await prisma.paymentRecord.findUnique({ where: { id: pay.body.id } });
    expect(payment).not.toBeNull();
    expect(payment!.userId).toBeNull();
    expect(payment!.buyerName).toBe("Paul Acheteur");
    expect(payment!.buyerEmail).toBe(senior.email);
    expect(payment!.amount).toBe(85);

    const list = await asAdmin.get("/api/admin/payments");
    expect(list.status).toBe(200);
    expect(list.body[0].user).toBeNull();
    expect(list.body[0].buyerName).toBe("Paul Acheteur");
  });
});

describe("3. Fermeture d'une relation", () => {
  async function setup() {
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR", { birthDate: new Date("2000-01-01") });
    const relation = await createRelation(senior.id, junior.id);
    await crediterSenior(senior.id, 5);
    const mk = (status: string, scheduledDate: Date) =>
      prisma.intervention.create({ data: { relationId: relation.id, scheduledDate, durationMinutes: 60, status: status as any, tasks: [] } });
    const proposed = await mk("PROPOSED", inDays(5));
    const confirmed = await mk("CONFIRMED", inDays(6));
    const past = await mk("CONFIRMED", inDays(-1));
    return { senior, junior, relation, proposed, confirmed, past };
  }

  it("annule les rencontres a venir, rend les credits, garde celles deja passees", async () => {
    const { senior, relation, proposed, confirmed, past } = await setup();
    const asSenior = await loginAs(senior);
    expect((await asSenior.get("/api/credits/balance")).body.available).toBe(2);

    const res = await asSenior.patch(`/api/relations/${relation.id}/close`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("CLOSED");

    const status = async (id: string) => (await prisma.intervention.findUniqueOrThrow({ where: { id } })).status;
    expect(await status(proposed.id)).toBe("CANCELLED");
    expect(await status(confirmed.id)).toBe("CANCELLED");
    expect(await status(past.id)).toBe("CONFIRMED");
    expect(await prisma.interventionCancellation.count()).toBe(2);
    // Seule la rencontre passee (a declarer) reserve encore un credit.
    expect((await asSenior.get("/api/credits/balance")).body.available).toBe(4);
  });

  it("le jeune ne peut plus confirmer une rencontre d'une relation fermee", async () => {
    const { junior, relation, proposed } = await setup();
    await prisma.relation.update({ where: { id: relation.id }, data: { status: "CLOSED" } });
    const res = await (await loginAs(junior)).patch(`/api/interventions/${proposed.id}/confirm`);
    expect(res.status).toBe(400);
    expect((await prisma.intervention.findUniqueOrThrow({ where: { id: proposed.id } })).status).toBe("PROPOSED");
  });

  it("previent l'autre personne du nombre de rencontres annulees", async () => {
    const { junior, relation } = await setup();
    await (await loginAs(junior)).patch(`/api/relations/${relation.id}/close`);
    const notif = await prisma.notification.findFirst({ where: { title: "Relation fermée" } });
    expect(notif?.message).toContain("Les 2 rencontres prévues sont annulées");
  });
});

describe("4. Ce que senior et jeune voient l'un de l'autre", () => {
  const SENSIBLES = ["email", "birthDate", "schoolName", "lastLoginAt", "phone", "address", "validatorEmail", "createdAt"];

  it("Trouver un profil : prenom + initiale, ni e-mail ni date de naissance ni ecole", async () => {
    const senior = await createUser("SENIOR", { city: "Les Abymes" });
    await createUser("JUNIOR", {
      firstName: "Kevin", lastName: "Mineur", city: "Les Abymes",
      birthDate: new Date("2010-05-10"), schoolName: "Lycee X",
    });
    const res = await (await loginAs(senior)).get("/api/matching/suggestions");
    expect(res.status).toBe(200);
    const u = res.body[0].user;
    expect(u.firstName).toBe("Kevin");
    expect(u.lastName).toBe("M.");
    expect(u.isMinor).toBe(true);
    for (const k of SENSIBLES) expect(u).not.toHaveProperty(k);
  });

  it("un jeune ne voit pas l'e-mail ni la date de naissance d'un senior", async () => {
    await createUser("SENIOR", { firstName: "Jean", lastName: "Dupont", birthDate: new Date("1950-01-01") });
    const junior = await createUser("JUNIOR", { birthDate: new Date("2000-01-01") });
    const res = await (await loginAs(junior)).get("/api/matching/suggestions");
    const u = res.body[0].user;
    expect(u.lastName).toBe("D.");
    for (const k of SENSIBLES) expect(u).not.toHaveProperty(k);
  });

  it("relation en attente : initiale ; relation active : nom complet ; jamais l'e-mail", async () => {
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR", { lastName: "Martin", birthDate: new Date("2000-01-01") });
    const relation = await createRelation(senior.id, junior.id, "PENDING");
    const asSenior = await loginAs(senior);

    let res = await asSenior.get(`/api/relations/${relation.id}`);
    expect(res.body.junior.lastName).toBe("M.");
    expect(res.body.junior.isMinor).toBe(false);
    for (const k of SENSIBLES) expect(res.body.junior).not.toHaveProperty(k);
    // Son propre cote reste complet.
    expect(res.body.senior.email).toBe(senior.email);

    await prisma.relation.update({ where: { id: relation.id }, data: { status: "ACTIVE" } });
    res = await asSenior.get("/api/relations");
    expect(res.body[0].junior.lastName).toBe("Martin");
    expect(res.body[0].junior).not.toHaveProperty("email");
  });

  it("l'aidant voit son senior en entier, le jeune en profil restreint", async () => {
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR", { birthDate: new Date("2000-01-01") });
    await createRelation(senior.id, junior.id, "ACTIVE");
    const aidant = await createUser("REFERENT_SENIOR", { linkedSeniorId: senior.id });
    const res = await (await loginAs(aidant)).get("/api/referent/relations");
    expect(res.body[0].senior.email).toBe(senior.email);
    for (const k of SENSIBLES) expect(res.body[0].junior).not.toHaveProperty(k);
  });
});

describe("5. Reactivation d'un compte suspendu", () => {
  it("l'admin reactive un compte suspendu, qui peut se reconnecter", async () => {
    const admin = await createUser("ADMIN");
    const senior = await createUser("SENIOR", { status: "SUSPENDED" });
    const anon = await anonymousAgent();

    const refused = await anon.post("/api/auth/login").send({ email: senior.email, password: MOT_DE_PASSE_TEST });
    expect(refused.status).toBe(401);
    expect(refused.body.message).toContain("suspendu");
    expect(refused.body.message).not.toContain("en attente");

    const res = await (await loginAs(admin)).patch(`/api/admin/users/${senior.id}/reactivate`);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ACTIVE");
    await loginAs(senior);
  });

  it("refuse de reactiver un compte non suspendu, et un non-admin", async () => {
    const admin = await createUser("ADMIN");
    const pending = await createUser("SENIOR", { status: "PENDING_VALIDATION" });
    const suspended = await createUser("JUNIOR", { status: "SUSPENDED" });
    const other = await createUser("SENIOR");

    expect((await (await loginAs(admin)).patch(`/api/admin/users/${pending.id}/reactivate`)).status).toBe(400);
    expect((await (await loginAs(other)).patch(`/api/admin/users/${suspended.id}/reactivate`)).status).toBe(403);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: suspended.id } })).status).toBe("SUSPENDED");
  });

  it("message d'attente adapte : professeur pour un jeune, aidant pour un senior", async () => {
    const junior = await createUser("JUNIOR", { status: "PENDING_VALIDATION" });
    const senior = await createUser("SENIOR", { status: "PENDING_VALIDATION" });
    const anon = await anonymousAgent();
    const rj = await anon.post("/api/auth/login").send({ email: junior.email, password: MOT_DE_PASSE_TEST });
    const rs = await anon.post("/api/auth/login").send({ email: senior.email, password: MOT_DE_PASSE_TEST });
    expect(rj.body.message).toContain("votre professeur");
    expect(rs.body.message).toContain("aidant");
  });
});
