/**
 * Refus et annulation des rencontres (décision du 2026-11-30).
 *
 * - Le jeune (payé en CDI intermittent) refuse une demande tant qu'il ne l'a
 *   pas acceptée, avec un motif lu seulement par l'admin et son professeur.
 *   Une fois acceptée, seul l'admin peut l'annuler.
 * - Le sénior et son aidant annulent une demande pas encore acceptée, ou
 *   acceptée jusqu'à 48 h avant le début.
 * - Les aidants sont prévenus quand le jeune accepte.
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { resetDatabase, createUser, loginAs, createRelation, crediterSenior } from "./helpers";
import { prisma } from "../server/prisma";

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const HEURE = 3_600_000;
const MOTIF = "Examen blanc ce jour-là, plutôt le samedi";

async function contexte(status: "PROPOSED" | "CONFIRMED" = "PROPOSED", dansHeures = 72) {
  const junior = await createUser("JUNIOR", { firstName: "Marie" });
  const senior = await createUser("SENIOR", { firstName: "Jean" });
  const aidant = await createUser("REFERENT_SENIOR", { linkedSeniorId: senior.id });
  const prof = await createUser("TEACHER");
  const admin = await createUser("ADMIN");
  await prisma.teacherStudent.create({ data: { teacherId: prof.id, studentId: junior.id } });
  const relation = await createRelation(senior.id, junior.id, "ACTIVE");
  await crediterSenior(senior.id, 2);
  const rencontre = await prisma.intervention.create({
    data: {
      relationId: relation.id,
      status,
      scheduledDate: new Date(Date.now() + dansHeures * HEURE),
      durationMinutes: 60,
      tasks: ["Atelier de cuisine"],
    },
  });
  return { junior, senior, aidant, prof, admin, relation, rencontre };
}

const notifsDe = (userId: string) => prisma.notification.findMany({ where: { userId } });

describe("le jeune refuse une demande", () => {
  it("refuse avec motif : rencontre annulée, crédit rendu, trace gardée", async () => {
    const { junior, senior, rencontre } = await contexte();
    const avant = await (await loginAs(senior)).get("/api/credits/balance");
    expect(avant.body.available).toBe(1);

    const res = await (await loginAs(junior)).patch(`/api/interventions/${rencontre.id}/decline`).send({ reason: MOTIF });
    expect(res.status).toBe(200);

    expect((await prisma.intervention.findUniqueOrThrow({ where: { id: rencontre.id } })).status).toBe("CANCELLED");
    const trace = await prisma.interventionCancellation.findUniqueOrThrow({ where: { interventionId: rencontre.id } });
    expect(trace.cancelledById).toBe(junior.id);
    expect(trace.reason).toBe(MOTIF);
    const apres = await (await loginAs(senior)).get("/api/credits/balance");
    expect(apres.body.available).toBe(2);
  });

  it("le motif est obligatoire", async () => {
    const { junior, rencontre } = await contexte();
    const agent = await loginAs(junior);
    expect((await agent.patch(`/api/interventions/${rencontre.id}/decline`).send({})).status).toBe(400);
    expect((await agent.patch(`/api/interventions/${rencontre.id}/decline`).send({ reason: "  " })).status).toBe(400);
    expect((await prisma.intervention.findUniqueOrThrow({ where: { id: rencontre.id } })).status).toBe("PROPOSED");
  });

  it("une fois acceptée, le jeune ne peut plus ni refuser ni annuler", async () => {
    const { junior, rencontre } = await contexte("CONFIRMED");
    const agent = await loginAs(junior);
    expect((await agent.patch(`/api/interventions/${rencontre.id}/decline`).send({ reason: MOTIF })).status).toBe(400);
    expect((await agent.patch(`/api/interventions/${rencontre.id}/cancel`).send({})).status).toBe(403);
    expect((await prisma.intervention.findUniqueOrThrow({ where: { id: rencontre.id } })).status).toBe("CONFIRMED");
  });

  it("seul le jeune de la relation peut refuser", async () => {
    const { senior, rencontre } = await contexte();
    const autreJeune = await createUser("JUNIOR");
    expect((await (await loginAs(autreJeune)).patch(`/api/interventions/${rencontre.id}/decline`).send({ reason: MOTIF })).status).toBe(403);
    expect((await (await loginAs(senior)).patch(`/api/interventions/${rencontre.id}/decline`).send({ reason: MOTIF })).status).toBe(403);
  });

  it("le motif va à l'admin et au professeur, jamais au sénior ni à l'aidant", async () => {
    const { junior, senior, aidant, prof, admin, relation, rencontre } = await contexte();
    await (await loginAs(junior)).patch(`/api/interventions/${rencontre.id}/decline`).send({ reason: MOTIF });

    // Notifications : sénior et aidant prévenus sans le motif.
    for (const u of [senior, aidant]) {
      const n = await notifsDe(u.id);
      expect(n.map((x) => x.title)).toContain("Atelier refusé");
      expect(JSON.stringify(n)).not.toContain(MOTIF);
    }
    expect(JSON.stringify(await notifsDe(admin.id))).toContain(MOTIF);
    expect(JSON.stringify(await notifsDe(prof.id))).toContain(MOTIF);

    // Aucune route lue par le sénior ou l'aidant ne transporte le motif.
    for (const u of [senior, aidant]) {
      const agent = await loginAs(u);
      const historique = await agent.get("/api/meetings/history");
      expect(historique.status).toBe(200);
      expect(JSON.stringify(historique.body)).not.toContain(MOTIF);
      const entree = historique.body.entries.find((e: any) => e.id === rencontre.id);
      expect(entree.cancellation).toMatchObject({ by: "JUNIOR", reason: null });
    }
    const seniorAgent = await loginAs(senior);
    expect(JSON.stringify((await seniorAgent.get(`/api/relations/${relation.id}`)).body)).not.toContain(MOTIF);
    expect(JSON.stringify((await seniorAgent.get("/api/relations")).body)).not.toContain(MOTIF);
    const aidantAgent = await loginAs(aidant);
    expect(JSON.stringify((await aidantAgent.get("/api/referent/relations")).body)).not.toContain(MOTIF);

    // L'admin et le professeur le lisent dans l'historique.
    for (const u of [admin, prof]) {
      const h = await (await loginAs(u)).get("/api/meetings/history");
      const entree = h.body.entries.find((e: any) => e.id === rencontre.id);
      expect(entree.cancellation).toMatchObject({ by: "JUNIOR", reason: MOTIF });
    }
  });
});

describe("le sénior ou l'aidant annule", () => {
  it("l'aidant peut annuler une demande pas encore acceptée", async () => {
    const { aidant, junior, senior, rencontre } = await contexte();
    const res = await (await loginAs(aidant)).patch(`/api/interventions/${rencontre.id}/cancel`).send({});
    expect(res.status).toBe(200);
    const trace = await prisma.interventionCancellation.findUniqueOrThrow({ where: { interventionId: rencontre.id } });
    expect(trace.cancelledById).toBe(aidant.id);
    // Le jeune et le sénior sont prévenus, pas l'aidant qui a annulé.
    expect((await notifsDe(junior.id)).map((n) => n.title)).toContain("Rencontre annulée");
    expect((await notifsDe(senior.id)).map((n) => n.title)).toContain("Rencontre annulée");
    expect(await notifsDe(aidant.id)).toHaveLength(0);
  });

  it("un aidant d'un autre sénior ne peut pas annuler", async () => {
    const { rencontre } = await contexte();
    const autreSenior = await createUser("SENIOR");
    const autreAidant = await createUser("REFERENT_SENIOR", { linkedSeniorId: autreSenior.id });
    expect((await (await loginAs(autreAidant)).patch(`/api/interventions/${rencontre.id}/cancel`).send({})).status).toBe(403);
  });

  it("acceptée, elle s'annule encore à plus de 48 h du début", async () => {
    const { senior, rencontre } = await contexte("CONFIRMED", 49);
    expect((await (await loginAs(senior)).patch(`/api/interventions/${rencontre.id}/cancel`).send({})).status).toBe(200);
  });

  it("acceptée, à moins de 48 h : refusé au sénior et à l'aidant, possible pour l'admin", async () => {
    const { senior, aidant, admin, rencontre } = await contexte("CONFIRMED", 47);
    for (const u of [senior, aidant]) {
      const res = await (await loginAs(u)).patch(`/api/interventions/${rencontre.id}/cancel`).send({});
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("CANCEL_TOO_LATE");
    }
    const res = await (await loginAs(admin)).patch(`/api/interventions/${rencontre.id}/cancel`).send({ reason: "Jeune malade" });
    expect(res.status).toBe(200);
    const trace = await prisma.interventionCancellation.findUniqueOrThrow({ where: { interventionId: rencontre.id } });
    expect(trace).toMatchObject({ cancelledById: admin.id, reason: "Jeune malade" });
  });

  it("une demande pas encore acceptée s'annule même à moins de 48 h", async () => {
    const { senior, rencontre } = await contexte("PROPOSED", 2);
    expect((await (await loginAs(senior)).patch(`/api/interventions/${rencontre.id}/cancel`).send({})).status).toBe(200);
  });
});

describe("le jeune accepte", () => {
  it("le sénior et l'aidant sont prévenus", async () => {
    const { junior, senior, aidant, rencontre } = await contexte();
    expect((await (await loginAs(junior)).patch(`/api/interventions/${rencontre.id}/confirm`)).status).toBe(200);
    for (const u of [senior, aidant]) {
      expect((await notifsDe(u.id)).map((n) => n.type)).toContain("INTERVENTION_CONFIRMED");
    }
  });
});
