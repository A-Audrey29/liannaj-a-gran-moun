/**
 * Points moyens et mineurs de l'audit des parcours du 2026-12-01.
 *
 *  - Dates de naissance sans borne (futur, 1850, jeune de 8 ans acceptes).
 *  - Disponibilites : passe, bloc de 39 jours, chevauchement, heure sans fuseau.
 *  - PATCH /api/auth/me renvoyait les colonnes internes, sans limite de longueur.
 *  - 500 au lieu de 400/404 : date de paiement invalide, commentaire d'un autre prof.
 *  - Refuser une rencontre deja annulee disait « vous avez deja accepte ».
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";

vi.mock("../server/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue(null),
}));

import { resetDatabase, createUser, loginAs, anonymousAgent, createRelation } from "./helpers";
import { prisma } from "../server/prisma";
import { ageOn } from "../shared/schema";

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const yearsAgo = (n: number) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - n);
  return isoDay(d);
};
const inHours = (h: number) => new Date(Date.now() + h * 3600 * 1000);

const jeune = (birthDate: string) => ({
  email: `jeune-${birthDate}@test.local`,
  password: "secret123",
  firstName: "Kenzo",
  lastName: "Test",
  role: "JUNIOR",
  birthDate,
  birthPlace: "Pointe-à-Pitre",
  schoolName: "Lycée Test",
  referentLastName: "Prof",
  referentEmail: "prof@lycee.test",
  validatorEmail: "prof@lycee.test",
  acceptTerms: true,
});

describe("dates de naissance", () => {
  it("ageOn compte les annees pleines", () => {
    expect(ageOn("2010-06-15", new Date("2026-06-14T12:00:00Z"))).toBe(15);
    expect(ageOn("2010-06-15", new Date("2026-06-15T12:00:00Z"))).toBe(16);
  });

  it.each([
    ["dans le futur", isoDay(inHours(24 * 400))],
    ["avant 1900", "1850-01-01"],
    ["jour impossible", "2008-02-30"],
    ["jeune de 8 ans", yearsAgo(8)],
    ["jeune de 15 ans", yearsAgo(15).replace(/\d\d$/, "28")],
  ])("refuse une inscription de jeune avec une date %s", async (_cas, birthDate) => {
    const res = await (await anonymousAgent()).post("/api/auth/register").send(jeune(birthDate));
    expect(res.status).toBe(400);
    expect(await prisma.user.count({ where: { role: "JUNIOR" } })).toBe(0);
  });

  it("accepte un jeune de 16 ans", async () => {
    const res = await (await anonymousAgent()).post("/api/auth/register").send(jeune(yearsAgo(16)));
    expect(res.status).toBe(201);
  });
});

describe("disponibilites", () => {
  const poser = async (body: object) => {
    const junior = await createUser("JUNIOR");
    const agent = await loginAs(junior);
    return { agent, res: await agent.post("/api/availabilities").send(body) };
  };

  it("refuse une heure sans fuseau", async () => {
    const { res } = await poser({ startAt: "2030-01-10T09:00", endAt: "2030-01-10T12:00" });
    expect(res.status).toBe(400);
  });

  it("refuse un creneau deja passe", async () => {
    const { res } = await poser({ startAt: inHours(-5).toISOString(), endAt: inHours(-2).toISOString() });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/passé/);
  });

  it("refuse un bloc de plus de 24 h", async () => {
    const { res } = await poser({ startAt: inHours(2).toISOString(), endAt: inHours(2 + 24 * 39).toISOString() });
    expect(res.status).toBe(400);
  });

  it("refuse un creneau qui en chevauche un autre du meme type, accepte une indisponibilite par-dessus", async () => {
    const { agent, res } = await poser({ startAt: inHours(24).toISOString(), endAt: inHours(27).toISOString() });
    expect(res.status).toBe(201);
    const chevauche = await agent.post("/api/availabilities").send({ startAt: inHours(26).toISOString(), endAt: inHours(28).toISOString() });
    expect(chevauche.status).toBe(409);
    const exception = await agent
      .post("/api/availabilities")
      .send({ startAt: inHours(25).toISOString(), endAt: inHours(26).toISOString(), kind: "UNAVAILABLE" });
    expect(exception.status).toBe(201);
    const apres = await agent.post("/api/availabilities").send({ startAt: inHours(27).toISOString(), endAt: inHours(29).toISOString() });
    expect(apres.status).toBe(201);
  });
});

describe("PATCH /api/auth/me", () => {
  it("ne renvoie pas les colonnes internes", async () => {
    const senior = await createUser("SENIOR");
    await prisma.user.update({ where: { id: senior.id }, data: { validatorEmail: "aidant@test.local" } });
    const res = await (await loginAs(senior)).patch("/api/auth/me").send({ city: "Le Moule" });
    expect(res.status).toBe(200);
    expect(res.body.user.city).toBe("Le Moule");
    expect(res.body.user).not.toHaveProperty("validatorEmail");
    expect(res.body.user).not.toHaveProperty("password");
    expect(res.body.user).not.toHaveProperty("inactivityWarnedAt");
  });

  it("refuse un prenom de 50 000 caracteres et un prenom fait d'espaces", async () => {
    const senior = await createUser("SENIOR");
    const agent = await loginAs(senior);
    expect((await agent.patch("/api/auth/me").send({ firstName: "a".repeat(50_000) })).status).toBe(400);
    expect((await agent.patch("/api/auth/me").send({ firstName: "   " })).status).toBe(400);
    expect((await agent.patch("/api/auth/me").send({ city: "x".repeat(201) })).status).toBe(400);
  });
});

describe("erreurs propres au lieu de 500", () => {
  it("paiement admin avec une date invalide : 400", async () => {
    const admin = await createUser("ADMIN");
    const senior = await createUser("SENIOR");
    const res = await (await loginAs(admin))
      .post("/api/admin/payments")
      .send({ userId: senior.id, amount: 10, label: "Test", date: "pas-une-date" });
    expect(res.status).toBe(400);
    expect(await prisma.paymentRecord.count()).toBe(0);
  });

  it("un prof ne peut ni modifier ni supprimer le commentaire d'un autre : 404, commentaire intact", async () => {
    const prof1 = await createUser("TEACHER");
    const prof2 = await createUser("TEACHER");
    const eleve = await createUser("JUNIOR");
    const comment = await prisma.teacherComment.create({
      data: { teacherId: prof1.id, studentId: eleve.id, content: "Très sérieux" },
    });
    const asProf2 = await loginAs(prof2);
    const url = `/api/teacher/students/${eleve.id}/comments/${comment.id}`;
    expect((await asProf2.patch(url).send({ content: "modifié" })).status).toBe(404);
    expect((await asProf2.delete(url)).status).toBe(404);
    expect((await prisma.teacherComment.findUnique({ where: { id: comment.id } }))?.content).toBe("Très sérieux");

    const asProf1 = await loginAs(prof1);
    expect((await asProf1.patch(url).send({ content: "Très sérieux et ponctuel" })).status).toBe(200);
    expect((await asProf1.delete(url)).status).toBe(200);
  });
});

describe("refus d'une rencontre", () => {
  it("une demande deja annulee n'est pas presentee comme acceptee", async () => {
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR");
    const relation = await createRelation(senior.id, junior.id);
    const intervention = await prisma.intervention.create({
      data: {
        relationId: relation.id,
        scheduledDate: inHours(72),
        durationMinutes: 60,
        status: "CANCELLED",
      },
    });
    const res = await (await loginAs(junior))
      .patch(`/api/interventions/${intervention.id}/decline`)
      .send({ reason: "Je ne peux pas" });
    expect(res.status).toBe(400);
    expect(res.body.message).not.toMatch(/accepté/);
  });
});
