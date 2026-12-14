/**
 * E-mails de notification : toute action qui attend une reponse ou une
 * presence de quelqu'un doit lui arriver par e-mail, pas seulement dans
 * l'application. Un senior ou un jeune qui ne se connecte pas souvent ne
 * verrait jamais la notification in-app.
 *
 * Table « action -> destinataires de l'e-mail ». sendEmail est remplace par
 * un espion : aucun envoi reel.
 *
 * Verifie aussi qu'avant la premiere rencontre, l'e-mail au jeune ne donne
 * que l'initiale du nom du senior (decision du 2026-12-01).
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";

vi.mock("../server/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue(null),
}));

import { resetDatabase, createUser, loginAs, createRelation, crediterSenior, ATELIER_TEST } from "./helpers";
import { prisma } from "../server/prisma";
import { sendEmail } from "../server/lib/email";

beforeEach(async () => {
  await resetDatabase();
  vi.mocked(sendEmail).mockClear();
});

afterAll(async () => {
  await prisma.$disconnect();
});

/** sendEmail est appele sans await (fire-and-forget) : on laisse passer la file. */
async function emailsEnvoyes() {
  await new Promise((r) => setTimeout(r, 50));
  return vi.mocked(sendEmail).mock.calls.map(([e]) => e as { to: string; subject: string; htmlContent: string });
}

async function destinataires() {
  return (await emailsEnvoyes()).map((e) => e.to).sort();
}

const CRENEAU = new Date("2026-06-15T14:00:00Z");

/** Senior + aidant + jeune, relation ACTIVE, jeune dispo, senior credite. */
async function foyer(statut: "ACTIVE" | "PENDING_FIRST_MEETING" = "ACTIVE") {
  const senior = await createUser("SENIOR", { firstName: "Marie", lastName: "Bernard" });
  const aidant = await createUser("REFERENT_SENIOR", { linkedSeniorId: senior.id });
  const junior = await createUser("JUNIOR", { firstName: "Lucas", lastName: "Deshayes" });
  const relation = await createRelation(senior.id, junior.id, statut);
  await prisma.availability.create({
    data: {
      userId: junior.id,
      startAt: new Date("2026-06-15T08:00:00Z"),
      endAt: new Date("2026-06-15T20:00:00Z"),
      kind: "AVAILABLE",
    },
  });
  await crediterSenior(senior.id);
  return { senior, aidant, junior, relation };
}

/** Rencontre a venir (dans 10 jours), creee directement en base. */
async function rencontreAVenir(relationId: string, status: "PROPOSED" | "CONFIRMED") {
  return prisma.intervention.create({
    data: {
      relationId,
      scheduledDate: new Date(Date.now() + 10 * 24 * 3600 * 1000),
      durationMinutes: 60,
      status,
      tasks: [],
    },
  });
}

describe("Relation", () => {
  it("demande de relation -> e-mail au jeune, avec l'initiale du nom du senior seulement", async () => {
    const senior = await createUser("SENIOR", { firstName: "Marie", lastName: "Bernard" });
    const junior = await createUser("JUNIOR");
    const agent = await loginAs(senior);

    await agent.post("/api/relations").send({ juniorId: junior.id });

    const emails = await emailsEnvoyes();
    expect(emails.map((e) => e.to)).toEqual([junior.email]);
    expect(emails[0].htmlContent).toContain("Marie B.");
    expect(emails[0].htmlContent).not.toContain("Bernard");
  });

  it("le jeune accepte -> e-mail au senior ET aux admins (1re rencontre a organiser)", async () => {
    const admin1 = await createUser("ADMIN");
    const admin2 = await createUser("ADMIN");
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR");
    const relation = await createRelation(senior.id, junior.id, "PENDING");
    const agent = await loginAs(junior);

    await agent.patch(`/api/relations/${relation.id}/accept`);

    expect(await destinataires()).toEqual([admin1.email, admin2.email, senior.email].sort());
    const notifsAdmin = await prisma.notification.count({ where: { userId: { in: [admin1.id, admin2.id] } } });
    expect(notifsAdmin).toBe(2);
  });

  it("fermeture de relation -> e-mail a l'autre membre", async () => {
    const { senior, junior, relation } = await foyer();
    const agent = await loginAs(junior);

    await agent.patch(`/api/relations/${relation.id}/close`);

    expect(await destinataires()).toEqual([senior.email]);
  });

  it("fermeture par l'admin -> e-mail aux deux membres", async () => {
    const { senior, junior, relation } = await foyer();
    const agent = await loginAs(await createUser("ADMIN"));

    await agent.patch(`/api/relations/${relation.id}/close`);

    expect(await destinataires()).toEqual([junior.email, senior.email].sort());
  });
});

describe("Ateliers", () => {
  it("le senior demande un atelier -> e-mail au jeune (a confirmer) et a l'aidant", async () => {
    const { senior, aidant, junior, relation } = await foyer();
    const agent = await loginAs(senior);

    const res = await agent
      .post(`/api/relations/${relation.id}/interventions`)
      .send({ scheduledDate: CRENEAU.toISOString(), durationMinutes: 60, tasks: [ATELIER_TEST] });
    expect(res.status).toBe(201);

    expect(await destinataires()).toEqual([aidant.email, junior.email].sort());
  });

  it("l'admin organise la 1re rencontre -> e-mail au jeune, au senior et a l'aidant", async () => {
    const { senior, aidant, junior, relation } = await foyer("PENDING_FIRST_MEETING");
    const agent = await loginAs(await createUser("ADMIN"));

    const res = await agent
      .post(`/api/relations/${relation.id}/interventions`)
      .send({ scheduledDate: CRENEAU.toISOString(), durationMinutes: 60, tasks: [ATELIER_TEST] });
    expect(res.status).toBe(201);

    expect(await destinataires()).toEqual([aidant.email, junior.email, senior.email].sort());
  });

  it("l'aidant demande un atelier -> e-mail au jeune (a confirmer) et au senior", async () => {
    const { senior, aidant, junior, relation } = await foyer();
    const agent = await loginAs(aidant);

    const res = await agent
      .post("/api/referent/interventions")
      .send({ relationId: relation.id, scheduledDate: CRENEAU.toISOString(), durationMinutes: 60, tasks: [ATELIER_TEST] });
    expect(res.status).toBe(201);

    const emails = await emailsEnvoyes();
    expect(emails.map((e) => e.to).sort()).toEqual([junior.email, senior.email].sort());
    expect(emails.find((e) => e.to === junior.email)?.subject).toContain("Atelier demandé");
  });

  it("le jeune confirme -> e-mail au senior et a l'aidant", async () => {
    const { senior, aidant, junior, relation } = await foyer();
    const rencontre = await rencontreAVenir(relation.id, "PROPOSED");
    const agent = await loginAs(junior);

    const res = await agent.patch(`/api/interventions/${rencontre.id}/confirm`);
    expect(res.status).toBe(200);

    expect(await destinataires()).toEqual([aidant.email, senior.email].sort());
  });

  it("le jeune refuse -> e-mail au senior, a l'aidant et a son professeur", async () => {
    const { senior, aidant, junior, relation } = await foyer();
    const prof = await createUser("TEACHER");
    await prisma.teacherStudent.create({ data: { teacherId: prof.id, studentId: junior.id } });
    const rencontre = await rencontreAVenir(relation.id, "PROPOSED");
    const agent = await loginAs(junior);

    const res = await agent.patch(`/api/interventions/${rencontre.id}/decline`).send({ reason: "Examen ce jour-la" });
    expect(res.status).toBe(200);

    const emails = await emailsEnvoyes();
    expect(emails.map((e) => e.to).sort()).toEqual([aidant.email, prof.email, senior.email].sort());
    // Le motif va au professeur, pas au foyer du senior.
    expect(emails.find((e) => e.to === prof.email)?.htmlContent).toContain("Examen");
    expect(emails.find((e) => e.to === senior.email)?.htmlContent).not.toContain("Examen");
  });

  it("le senior annule -> e-mail au jeune et a l'aidant (pas au senior lui-meme)", async () => {
    const { senior, aidant, junior, relation } = await foyer();
    const rencontre = await rencontreAVenir(relation.id, "CONFIRMED");
    const agent = await loginAs(senior);

    const res = await agent.patch(`/api/interventions/${rencontre.id}/cancel`).send({});
    expect(res.status).toBe(200);

    expect(await destinataires()).toEqual([aidant.email, junior.email].sort());
  });

  it("l'admin annule -> e-mail au jeune, au senior et a l'aidant", async () => {
    const { senior, aidant, junior, relation } = await foyer();
    const rencontre = await rencontreAVenir(relation.id, "CONFIRMED");
    const agent = await loginAs(await createUser("ADMIN"));

    const res = await agent.patch(`/api/interventions/${rencontre.id}/cancel`).send({ reason: "Cyclone" });
    expect(res.status).toBe(200);

    expect(await destinataires()).toEqual([aidant.email, junior.email, senior.email].sort());
  });
});

describe("Compte et equipe", () => {
  it("l'admin reactive un compte suspendu -> e-mail a la personne", async () => {
    const suspendu = await createUser("JUNIOR", { status: "SUSPENDED" });
    const agent = await loginAs(await createUser("ADMIN"));

    const res = await agent.patch(`/api/admin/users/${suspendu.id}/reactivate`);
    expect(res.status).toBe(200);

    expect(await destinataires()).toEqual([suspendu.email]);
  });

  it("l'admin valide un compte en attente -> e-mail a la personne", async () => {
    const enAttente = await createUser("SENIOR", { status: "PENDING_VALIDATION" });
    const agent = await loginAs(await createUser("ADMIN"));

    const res = await agent.patch(`/api/admin/users/${enAttente.id}/validate`);
    expect(res.status).toBe(200);

    expect(await destinataires()).toEqual([enAttente.email]);
  });

  it("signalement -> e-mail a chaque admin", async () => {
    const admin = await createUser("ADMIN");
    const agent = await loginAs(await createUser("SENIOR"));

    await agent.post("/api/reports").send({ reason: "QUESTION", message: "Aide" });

    expect(await destinataires()).toEqual([admin.email]);
  });

  it("note de professeur -> e-mail a chaque admin", async () => {
    const admin = await createUser("ADMIN");
    const prof = await createUser("TEACHER");
    const eleve = await createUser("JUNIOR");
    await prisma.teacherStudent.create({ data: { teacherId: prof.id, studentId: eleve.id } });
    const agent = await loginAs(prof);

    await agent.post(`/api/teacher/students/${eleve.id}/comments`).send({ content: "A suivre" });

    expect(await destinataires()).toEqual([admin.email]);
  });

  it("demande de suppression de compte -> e-mail a chaque admin", async () => {
    const admin = await createUser("ADMIN");
    const agent = await loginAs(await createUser("SENIOR"));

    const res = await agent.post("/api/account/deletion-request").send({ confirmed: true });
    expect(res.status).toBeLessThan(300);

    expect(await destinataires()).toEqual([admin.email]);
  });

  it("l'aidant contacte l'equipe -> e-mail a chaque admin", async () => {
    const admin = await createUser("ADMIN");
    const senior = await createUser("SENIOR");
    const aidant = await createUser("REFERENT_SENIOR", { linkedSeniorId: senior.id });
    const agent = await loginAs(aidant);

    const res = await agent
      .post("/api/referent/contact-admin")
      .send({ subject: "Question", message: "Bonjour, une question sur les ateliers." });
    expect(res.status).toBeLessThan(300);

    expect(await destinataires()).toEqual([admin.email]);
  });
});
