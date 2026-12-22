/**
 * Garde-fous du travail des mineurs : pas de dimanche ni de jour férié (dont
 * l'abolition de l'esclavage, 27 mai), 6 h-22 h, 8 h par jour, 35 h par
 * semaine. Un jeune majeur n'est pas concerné.
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { resetDatabase, createUser, loginAs, createRelation, crediterSenior, ATELIER_TEST } from "./helpers";
import { prisma } from "../server/prisma";
import { estJourFerie, estMineur, zonesAutoriseesMineur } from "../shared/mineurs";
import { anonymousAgent } from "./helpers";

describe("jours fériés en Guadeloupe", () => {
  it("2026 : fériés mobiles et 27 mai", () => {
    for (const j of ["2026-04-06", "2026-05-14", "2026-05-25", "2026-05-27", "2026-11-11"]) {
      expect(estJourFerie(j), j).toBe(true);
    }
    expect(estJourFerie("2026-06-15")).toBe(false);
  });

  it("2027 : Pâques le 28 mars, donc lundi le 29", () => {
    expect(estJourFerie("2027-03-29")).toBe(true);
    expect(estJourFerie("2027-05-06")).toBe(true);
  });
});

describe("estMineur", () => {
  const rencontre = new Date("2026-06-15T14:00:00Z");
  it("17 ans et 364 jours = mineur, 18 ans pile = majeur", () => {
    expect(estMineur(new Date("2008-06-16T12:00:00Z"), rencontre)).toBe(true);
    expect(estMineur(new Date("2008-06-15T12:00:00Z"), rencontre)).toBe(false);
  });
  it("date de naissance inconnue = mineur (le plus protecteur)", () => {
    expect(estMineur(null, rencontre)).toBe(true);
  });
});

const MINEUR = new Date("2009-01-10T12:00:00Z");
const MAJEUR = new Date("2000-01-10T12:00:00Z");

async function contexte(birthDate: Date) {
  const junior = await createUser("JUNIOR", { birthDate });
  const senior = await createUser("SENIOR");
  const relation = await createRelation(senior.id, junior.id);
  await crediterSenior(senior.id, 20);
  // Disponible toute la période de test, pour ne tester que les règles mineurs.
  await prisma.availability.create({
    data: {
      userId: junior.id,
      startAt: new Date("2026-05-01T00:00:00Z"),
      endAt: new Date("2026-07-01T00:00:00Z"),
      kind: "AVAILABLE",
    },
  });
  return { senior, relation, agent: await loginAs(senior) };
}

/**
 * Rencontre déjà prévue, posée directement en base : une demande ne dépasse
 * pas 1 h, il faudrait sinon des dizaines d'appels pour remplir une semaine.
 */
async function rencontreExistante(relationId: string, jour: string, heure: number, duree: number) {
  await prisma.intervention.create({
    data: { relationId, status: "CONFIRMED", scheduledDate: new Date(gp(jour, heure)), durationMinutes: duree },
  });
}

/** Heure de Guadeloupe (UTC-4) -> instant ISO. */
const gp = (jour: string, heure: number) =>
  new Date(new Date(`${jour}T00:00:00Z`).getTime() + (heure + 4) * 3_600_000).toISOString();

const corps = (jour: string, heure: number, duree = 60) => ({
  scheduledDate: gp(jour, heure),
  durationMinutes: duree,
  location: "Chez le senior",
  tasks: [ATELIER_TEST],
});

beforeEach(async () => {
  await resetDatabase();
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("création de rencontre avec un jeune mineur", () => {
  it("accepte un lundi ordinaire à 10 h", async () => {
    const { agent, relation } = await contexte(MINEUR);
    const res = await agent.post(`/api/relations/${relation.id}/interventions`).send(corps("2026-06-15", 10));
    expect(res.status).toBe(201);
  });

  it("refuse le dimanche", async () => {
    const { agent, relation } = await contexte(MINEUR);
    const res = await agent.post(`/api/relations/${relation.id}/interventions`).send(corps("2026-06-14", 10));
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/dimanche/);
  });

  it("refuse un jour férié guadeloupéen (27 mai)", async () => {
    const { agent, relation } = await contexte(MINEUR);
    const res = await agent.post(`/api/relations/${relation.id}/interventions`).send(corps("2026-05-27", 10));
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/férié/);
  });

  it("refuse après 22 h (fin comprise) et avant 6 h", async () => {
    const { agent, relation } = await contexte(MINEUR);
    const url = `/api/relations/${relation.id}/interventions`;
    expect((await agent.post(url).send(corps("2026-06-15", 21.5, 60))).status).toBe(400);
    expect((await agent.post(url).send(corps("2026-06-15", 5))).status).toBe(400);
    expect((await agent.post(url).send(corps("2026-06-15", 21))).status).toBe(201);
  });

  it("refuse de dépasser 8 h dans la journée", async () => {
    const { agent, relation } = await contexte(MINEUR);
    const url = `/api/relations/${relation.id}/interventions`;
    await rencontreExistante(relation.id, "2026-06-15", 7, 420);
    expect((await agent.post(url).send(corps("2026-06-15", 14, 60))).status).toBe(201);
    const res = await agent.post(url).send(corps("2026-06-15", 16, 60));
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/8 h/);
  });

  it("refuse de dépasser 35 h dans la semaine", async () => {
    const { agent, relation } = await contexte(MINEUR);
    const url = `/api/relations/${relation.id}/interventions`;
    // Lundi à jeudi : 4 x 8 h = 32 h, puis le vendredi 2 h + 1 h demandée -> 35 h pile.
    for (const j of ["2026-06-15", "2026-06-16", "2026-06-17", "2026-06-18"]) {
      await rencontreExistante(relation.id, j, 7, 480);
    }
    await rencontreExistante(relation.id, "2026-06-19", 8, 120);
    expect((await agent.post(url).send(corps("2026-06-19", 10, 60))).status).toBe(201);
    const res = await agent.post(url).send(corps("2026-06-20", 8, 60));
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/35 h/);
  });
});

describe("création de rencontre avec un jeune majeur", () => {
  it("n'applique aucune de ces règles (un dimanche est accepté)", async () => {
    const { agent, relation } = await contexte(MAJEUR);
    const res = await agent.post(`/api/relations/${relation.id}/interventions`).send(corps("2026-06-14", 18, 60));
    expect(res.status).toBe(201);
  });
});

describe("zones autorisées (affichage grisé)", () => {
  it("coupe à 6 h-22 h et retire dimanche et férié", () => {
    // Samedi 13 au lundi 15 juin 2026, disponible en continu.
    const zones = zonesAutoriseesMineur([
      { startAt: new Date("2026-06-13T04:00:00Z"), endAt: new Date("2026-06-16T04:00:00Z") },
    ]);
    // Samedi 6 h-22 h GP = 10 h-02 h UTC, dimanche retiré, lundi 6 h-22 h.
    expect(zones.map((z) => [z.startAt.toISOString(), z.endAt.toISOString()])).toEqual([
      ["2026-06-13T10:00:00.000Z", "2026-06-14T02:00:00.000Z"],
      ["2026-06-15T10:00:00.000Z", "2026-06-16T02:00:00.000Z"],
    ]);
  });
  it("retire un jour férié (27 mai 2026)", () => {
    const zones = zonesAutoriseesMineur([
      { startAt: new Date("2026-05-27T12:00:00Z"), endAt: new Date("2026-05-27T18:00:00Z") },
    ]);
    expect(zones).toEqual([]);
  });
});

describe("inscription d'un jeune", () => {
  const base = {
    email: "jeune@test.local",
    password: "secret123",
    firstName: "Jo",
    lastName: "Test",
    role: "JUNIOR",
    validatorEmail: "prof@ecole.test.local",
    referentLastName: "Dupont",
    referentEmail: "prof@ecole.test.local",
    acceptTerms: true,
  };
  it("refuse un jeune sans date de naissance", async () => {
    const res = await (await anonymousAgent()).post("/api/auth/register").send(base);
    expect(res.status).toBe(400);
    // Refused for the right reason (not, say, a missing CGU box).
    expect(res.body.errors.birthDate).toBeDefined();
    expect(res.body.errors.acceptTerms).toBeUndefined();
    expect(await prisma.user.count()).toBe(0);
  });
  it("accepte un jeune avec date de naissance", async () => {
    const res = await (await anonymousAgent()).post("/api/auth/register").send({ ...base, birthDate: "2009-03-02", birthPlace: "Le Moule" });
    expect(res.status).toBe(201);
    // Lieu de naissance enregistré : la RH en a besoin pour la déclaration d'embauche.
    expect((await prisma.user.findFirstOrThrow({ where: { role: "JUNIOR" } })).birthPlace).toBe("Le Moule");
  });
  it("refuse un jeune sans lieu de naissance", async () => {
    const res = await (await anonymousAgent()).post("/api/auth/register").send({ ...base, birthDate: "2009-03-02" });
    expect(res.status).toBe(400);
    expect(res.body.errors.birthPlace).toBeDefined();
    expect(await prisma.user.count()).toBe(0);
  });
});
