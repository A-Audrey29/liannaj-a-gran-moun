/**
 * 1 atelier = 1 crédit = 1 h = 1 service (décision du 2026-12-14).
 *
 * What matters, in order:
 *  - a request carries exactly one atelier of the official list, never zero,
 *    never several, never an invented one (senior and aidant routes);
 *  - a request lasts exactly 1 h; 30 min only for the free first meeting, and
 *    only once per relation (checked in the creation transaction);
 *  - history is untouched: old meetings with several services or 45 min still
 *    count in the payroll export.
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { resetDatabase, createUser, loginAs, createRelation, crediterSenior, ATELIER_TEST } from "./helpers";
import { prisma } from "../server/prisma";
import { ATELIERS } from "../shared/ateliers";

const DEBUT = "2026-06-15T14:00:00Z";

async function contexte(statut: "ACTIVE" | "PENDING_FIRST_MEETING" = "ACTIVE") {
  const senior = await createUser("SENIOR");
  const junior = await createUser("JUNIOR", { birthDate: new Date("1999-01-01") });
  const relation = await createRelation(senior.id, junior.id, statut);
  await prisma.availability.create({
    data: {
      userId: junior.id,
      startAt: new Date("2026-06-15T06:00:00Z"),
      endAt: new Date("2026-06-15T23:00:00Z"),
      kind: "AVAILABLE",
    },
  });
  await crediterSenior(senior.id, 5);
  return { senior, junior, relation };
}

const demande = (extra: Record<string, unknown> = {}) => ({
  scheduledDate: DEBUT,
  durationMinutes: 60,
  tasks: [ATELIER_TEST],
  ...extra,
});

beforeEach(async () => {
  await resetDatabase();
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("un seul atelier par demande", () => {
  it.each([
    ["aucun atelier", { tasks: [] }],
    ["pas de champ tasks", { tasks: undefined }],
    ["deux ateliers", { tasks: [ATELIERS[0], ATELIERS[1]] }],
    ["un atelier inventé", { tasks: ["Jardinage"] }],
  ])("le senior : %s est refusé (400), rien n'est créé", async (_nom, extra) => {
    const { senior, relation } = await contexte();
    const agent = await loginAs(senior);
    const res = await agent.post(`/api/relations/${relation.id}/interventions`).send(demande(extra));
    expect(res.status).toBe(400);
    expect(res.body.errors.tasks).toBeDefined();
    expect(await prisma.intervention.count()).toBe(0);
  });

  it("l'aidant : deux ateliers refusés, un atelier accepté", async () => {
    const { senior, relation } = await contexte();
    const aidant = await createUser("REFERENT_SENIOR", { linkedSeniorId: senior.id });
    const agent = await loginAs(aidant);
    const corps = { relationId: relation.id, ...demande() };

    const deux = await agent.post("/api/referent/interventions").send({ ...corps, tasks: [ATELIERS[0], ATELIERS[1]] });
    expect(deux.status).toBe(400);
    expect(deux.body.errors.tasks).toBeDefined();

    const un = await agent.post("/api/referent/interventions").send(corps);
    expect(un.status).toBe(201);
    expect(un.body.tasks).toEqual([ATELIER_TEST]);
  });

  it.each(ATELIERS.map((a) => [a]))("l'atelier « %s » de la liste officielle est accepté", async (atelier) => {
    const { senior, relation } = await contexte();
    const agent = await loginAs(senior);
    const res = await agent.post(`/api/relations/${relation.id}/interventions`).send(demande({ tasks: [atelier] }));
    expect(res.status).toBe(201);
  });
});

describe("un atelier dure exactement 1 h", () => {
  it.each([15, 30, 45, 90])("%i min sur une relation active : refusé (400)", async (minutes) => {
    const { senior, relation } = await contexte();
    const agent = await loginAs(senior);
    const res = await agent
      .post(`/api/relations/${relation.id}/interventions`)
      .send(demande({ durationMinutes: minutes }));
    expect(res.status).toBe(400);
    expect(res.body.errors.durationMinutes).toBeDefined();
    expect(await prisma.intervention.count()).toBe(0);
  });

  it("sans durée envoyée, l'atelier dure 1 h", async () => {
    const { senior, relation } = await contexte();
    const agent = await loginAs(senior);
    const res = await agent
      .post(`/api/relations/${relation.id}/interventions`)
      .send({ scheduledDate: DEBUT, tasks: [ATELIER_TEST] });
    expect(res.status).toBe(201);
    expect(res.body.durationMinutes).toBe(60);
  });

  it("l'aidant ne peut pas non plus demander 30 min", async () => {
    const { senior, relation } = await contexte();
    const aidant = await createUser("REFERENT_SENIOR", { linkedSeniorId: senior.id });
    const agent = await loginAs(aidant);
    const res = await agent
      .post("/api/referent/interventions")
      .send({ relationId: relation.id, ...demande({ durationMinutes: 30 }) });
    expect(res.status).toBe(400);
    expect(await prisma.intervention.count()).toBe(0);
  });
});

describe("la première rencontre offerte, seule exception", () => {
  async function premiere() {
    const admin = await createUser("ADMIN");
    const ctx = await contexte("PENDING_FIRST_MEETING");
    return { ...ctx, adminAgent: await loginAs(admin) };
  }

  it("30 min avec un atelier : acceptée et offerte", async () => {
    const { relation, adminAgent } = await premiere();
    const res = await adminAgent
      .post(`/api/relations/${relation.id}/interventions`)
      .send(demande({ durationMinutes: 30 }));
    expect(res.status).toBe(201);
    expect(res.body.isFree).toBe(true);
  });

  it("une première rencontre d'1 h est un atelier comme un autre (non offerte)", async () => {
    const { relation, adminAgent } = await premiere();
    const res = await adminAgent.post(`/api/relations/${relation.id}/interventions`).send(demande());
    expect(res.status).toBe(201);
    expect(res.body.isFree).toBe(false);
  });

  it("une seconde rencontre de 30 min est refusée : la gratuité n'existe qu'une fois", async () => {
    const { relation, adminAgent } = await premiere();
    const url = `/api/relations/${relation.id}/interventions`;
    expect((await adminAgent.post(url).send(demande({ durationMinutes: 30 }))).status).toBe(201);
    const seconde = await adminAgent
      .post(url)
      .send(demande({ durationMinutes: 30, scheduledDate: "2026-06-15T16:00:00Z" }));
    expect(seconde.status).toBe(400);
    expect(seconde.body.errors.durationMinutes).toBeDefined();
    expect(await prisma.intervention.count()).toBe(1);
  });

  it("la rencontre offerte porte aussi un seul atelier", async () => {
    const { relation, adminAgent } = await premiere();
    const res = await adminAgent
      .post(`/api/relations/${relation.id}/interventions`)
      .send(demande({ durationMinutes: 30, tasks: [] }));
    expect(res.status).toBe(400);
    expect(res.body.errors.tasks).toBeDefined();
  });
});

describe("l'historique d'avant la règle n'est pas touché", () => {
  it("une ancienne rencontre de 45 min et 2 services compte toujours dans l'export paie", async () => {
    const admin = await createUser("ADMIN");
    const { relation } = await contexte();
    await prisma.intervention.create({
      data: {
        relationId: relation.id,
        scheduledDate: new Date("2026-11-10T14:00:00Z"),
        durationMinutes: 45,
        status: "COMPLETED",
        tasks: [ATELIERS[0], ATELIERS[1]],
      },
    });
    const res = await (await loginAs(admin)).get("/api/admin/payroll-hours?month=2026-11");
    expect(res.status).toBe(200);
    expect(res.body.juniors[0].totalMinutes).toBe(45);
    expect(res.body.juniors[0].meetings[0].tasks).toHaveLength(2);
  });
});
