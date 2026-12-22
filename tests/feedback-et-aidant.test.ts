/**
 * Gardes du feedback de fin de rencontre, et demande d'atelier par l'aidant.
 *
 * Feedback : seul un membre de la relation note, une seule fois, avec une
 * note de 1 a 5, et seulement quand la rencontre attend un feedback. Quand
 * les deux ont note, la rencontre passe en COMPLETED.
 *
 * Aidant (REFERENT_SENIOR) : il demande un atelier au nom de SON senior,
 * jamais sur la relation d'un autre senior.
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { resetDatabase, createUser, loginAs, createRelation, crediterSenior, ATELIER_TEST } from "./helpers";
import { prisma } from "../server/prisma";

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function rencontreAttendantFeedback(status: string = "COMPLETED_PENDING_FEEDBACK") {
  const senior = await createUser("SENIOR");
  const junior = await createUser("JUNIOR");
  const relation = await createRelation(senior.id, junior.id, "ACTIVE");
  const intervention = await prisma.intervention.create({
    data: {
      relationId: relation.id,
      scheduledDate: new Date("2026-06-15T14:00:00Z"),
      durationMinutes: 60,
      status: status as any,
      tasks: [ATELIER_TEST],
    },
  });
  return { senior, junior, relation, intervention };
}

describe("POST /api/interventions/:id/feedback", () => {
  it("senior puis jeune : la rencontre passe en COMPLETED apres le second feedback", async () => {
    const { senior, junior, intervention } = await rencontreAttendantFeedback();
    const s = await loginAs(senior);
    const j = await loginAs(junior);

    const r1 = await s.post(`/api/interventions/${intervention.id}/feedback`).send({ rating: 5, comment: "Super" });
    expect(r1.status).toBe(200);
    expect(r1.body.status).toBe("COMPLETED_PENDING_FEEDBACK");

    const r2 = await j.post(`/api/interventions/${intervention.id}/feedback`).send({ rating: 4 });
    expect(r2.status).toBe(200);
    expect(r2.body.status).toBe("COMPLETED");
    // La reponse au jeune ne renvoie pas le commentaire du senior.
    expect(JSON.stringify(r2.body)).not.toContain("Super");

    const enBase = await prisma.intervention.findUniqueOrThrow({ where: { id: intervention.id } });
    expect(enBase.seniorRating).toBe(5);
    expect(enBase.seniorComment).toBe("Super");
    expect(enBase.juniorRating).toBe(4);
    expect(enBase.juniorComment).toBeNull();

    // Chacun est prevenu du feedback de l'autre.
    expect(await prisma.notification.count({ where: { userId: junior.id } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: senior.id } })).toBe(1);
  });

  it("refuse un second feedback du meme membre (la premiere note reste)", async () => {
    const { senior, intervention } = await rencontreAttendantFeedback();
    const s = await loginAs(senior);

    await s.post(`/api/interventions/${intervention.id}/feedback`).send({ rating: 5 });
    const res = await s.post(`/api/interventions/${intervention.id}/feedback`).send({ rating: 1 });

    expect(res.status).toBe(400);
    const enBase = await prisma.intervention.findUniqueOrThrow({ where: { id: intervention.id } });
    expect(enBase.seniorRating).toBe(5);
  });

  it.each(["SENIOR", "JUNIOR", "REFERENT_SENIOR", "TEACHER", "ADMIN"] as const)(
    "un compte %s etranger a la relation ne peut pas noter (403)",
    async (role) => {
      const { intervention } = await rencontreAttendantFeedback();
      const agent = await loginAs(await createUser(role));

      const res = await agent.post(`/api/interventions/${intervention.id}/feedback`).send({ rating: 1 });

      expect(res.status).toBe(403);
      const enBase = await prisma.intervention.findUniqueOrThrow({ where: { id: intervention.id } });
      expect(enBase.seniorRating).toBeNull();
      expect(enBase.juniorRating).toBeNull();
    }
  );

  it.each(["PROPOSED", "CONFIRMED", "COMPLETED", "CANCELLED"])(
    "rencontre %s : feedback pas attendu (400)",
    async (status) => {
      const { senior, intervention } = await rencontreAttendantFeedback(status);
      const s = await loginAs(senior);
      const res = await s.post(`/api/interventions/${intervention.id}/feedback`).send({ rating: 5 });
      expect(res.status).toBe(400);
    }
  );

  it.each([
    ["note 0", { rating: 0 }],
    ["note 6", { rating: 6 }],
    ["note texte", { rating: "5" }],
    ["sans note", { comment: "Bien" }],
    ["commentaire trop long", { rating: 5, comment: "a".repeat(1001) }],
  ])("refuse %s (400)", async (_nom, corps) => {
    const { senior, intervention } = await rencontreAttendantFeedback();
    const s = await loginAs(senior);

    const res = await s.post(`/api/interventions/${intervention.id}/feedback`).send(corps);

    expect(res.status).toBe(400);
    const enBase = await prisma.intervention.findUniqueOrThrow({ where: { id: intervention.id } });
    expect(enBase.seniorRating).toBeNull();
  });

  it("rencontre inexistante : 404", async () => {
    const s = await loginAs(await createUser("SENIOR"));
    expect((await s.post(`/api/interventions/inexistante/feedback`).send({ rating: 5 })).status).toBe(404);
  });

  it("double-clic : 5 envois simultanes du senior, un seul est enregistre", async () => {
    const { senior, intervention } = await rencontreAttendantFeedback();
    const s = await loginAs(senior);

    const notes = [1, 2, 3, 4, 5];
    const reponses = await Promise.all(
      notes.map((rating) => s.post(`/api/interventions/${intervention.id}/feedback`).send({ rating }))
    );

    const acceptees = reponses.filter((r) => r.status === 200);
    expect(acceptees).toHaveLength(1);
    expect(reponses.filter((r) => r.status === 400)).toHaveLength(4);
    const enBase = await prisma.intervention.findUniqueOrThrow({ where: { id: intervention.id } });
    expect(enBase.seniorRating).toBe(acceptees[0].body.seniorRating);
    // Une seule notification envoyee au jeune.
    expect(await prisma.notification.count()).toBe(1);
  });

  it("recordFeedback : la condition « pas encore note » est dans l'ecriture elle-meme", async () => {
    // Appel direct, sans la verification prealable de la route : c'est la
    // seule garde qui tient quand deux requetes la passent en meme temps.
    const { storage } = await import("../server/storage");
    const { intervention } = await rencontreAttendantFeedback();

    const resultats = await Promise.all(
      [1, 2, 3, 4, 5].map((n) => storage.recordFeedback(intervention.id, "senior", n, null))
    );

    expect(resultats.filter((r) => r !== null)).toHaveLength(1);
  });

  it("senior et jeune notent au meme instant : la rencontre finit bien COMPLETED", async () => {
    for (let k = 0; k < 5; k++) {
      await resetDatabase();
      const { senior, junior, intervention } = await rencontreAttendantFeedback();
      const [s, j] = [await loginAs(senior), await loginAs(junior)];

      const [r1, r2] = await Promise.all([
        s.post(`/api/interventions/${intervention.id}/feedback`).send({ rating: 5 }),
        j.post(`/api/interventions/${intervention.id}/feedback`).send({ rating: 4 }),
      ]);

      expect([r1.status, r2.status]).toEqual([200, 200]);
      const enBase = await prisma.intervention.findUniqueOrThrow({ where: { id: intervention.id } });
      expect(enBase.status).toBe("COMPLETED");
    }
  });

  it("refuse une note decimale (3.5) au lieu de l'arrondir en silence", async () => {
    const { senior, intervention } = await rencontreAttendantFeedback();
    const s = await loginAs(senior);

    const res = await s.post(`/api/interventions/${intervention.id}/feedback`).send({ rating: 3.5 });

    expect(res.status).toBe(400);
    const enBase = await prisma.intervention.findUniqueOrThrow({ where: { id: intervention.id } });
    expect(enBase.seniorRating).toBeNull();
  });
});

describe("POST /api/referent/interventions — l'aidant demande un atelier", () => {
  const CRENEAU = new Date("2026-06-15T14:00:00Z");

  async function contexte() {
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR");
    const relation = await createRelation(senior.id, junior.id, "ACTIVE");
    await prisma.availability.create({
      data: {
        userId: junior.id,
        startAt: new Date("2026-06-15T08:00:00Z"),
        endAt: new Date("2026-06-15T20:00:00Z"),
        kind: "AVAILABLE",
      },
    });
    await crediterSenior(senior.id);
    const aidant = await createUser("REFERENT_SENIOR", { linkedSeniorId: senior.id });
    return { senior, junior, relation, aidant };
  }

  it("refuse la relation d'un autre senior (403), aucune rencontre creee", async () => {
    const { aidant } = await contexte();
    const autre = await contexte();
    const agent = await loginAs(aidant);

    const res = await agent
      .post("/api/referent/interventions")
      .send({ relationId: autre.relation.id, scheduledDate: CRENEAU.toISOString(), durationMinutes: 60, tasks: [ATELIER_TEST] });

    expect(res.status).toBe(403);
    expect(await prisma.intervention.count()).toBe(0);
  });

  it("refuse un aidant sans senior rattache (403)", async () => {
    const { relation } = await contexte();
    const orphelin = await createUser("REFERENT_SENIOR");
    const agent = await loginAs(orphelin);

    const res = await agent
      .post("/api/referent/interventions")
      .send({ relationId: relation.id, scheduledDate: CRENEAU.toISOString(), durationMinutes: 60, tasks: [ATELIER_TEST] });

    expect(res.status).toBe(403);
  });

  it.each(["PENDING", "PENDING_FIRST_MEETING", "CLOSED"] as const)(
    "relation %s : refus (400) — la 1re rencontre est organisee par l'admin",
    async (status) => {
      const { relation, aidant } = await contexte();
      await prisma.relation.update({ where: { id: relation.id }, data: { status } });
      const agent = await loginAs(aidant);

      const res = await agent
        .post("/api/referent/interventions")
        .send({ relationId: relation.id, scheduledDate: CRENEAU.toISOString(), durationMinutes: 60, tasks: [ATELIER_TEST] });

      expect(res.status).toBe(400);
      expect(await prisma.intervention.count()).toBe(0);
    }
  );

  it("refuse un creneau ou le jeune n'est pas disponible (400)", async () => {
    const { relation, aidant } = await contexte();
    const agent = await loginAs(aidant);

    const res = await agent
      .post("/api/referent/interventions")
      .send({ relationId: relation.id, scheduledDate: "2026-06-16T14:00:00Z", durationMinutes: 60, tasks: [ATELIER_TEST] });

    expect(res.status).toBe(400);
    expect(await prisma.intervention.count()).toBe(0);
  });

  it("refuse sans credit (402)", async () => {
    const { relation, aidant, senior } = await contexte();
    await prisma.creditLedger.deleteMany({ where: { seniorId: senior.id } });
    const agent = await loginAs(aidant);

    const res = await agent
      .post("/api/referent/interventions")
      .send({ relationId: relation.id, scheduledDate: CRENEAU.toISOString(), durationMinutes: 60, tasks: [ATELIER_TEST] });

    expect(res.status).toBe(402);
  });

  it("relation inexistante : 404 ; corps invalide : 400", async () => {
    const { aidant } = await contexte();
    const agent = await loginAs(aidant);

    expect(
      (await agent
        .post("/api/referent/interventions")
        .send({ relationId: "inexistante", scheduledDate: CRENEAU.toISOString(), durationMinutes: 60, tasks: [ATELIER_TEST] })).status
    ).toBe(404);
    expect((await agent.post("/api/referent/interventions").send({})).status).toBe(400);
  });

  it("le senior lui-meme ne passe pas par la route de l'aidant (403)", async () => {
    const { senior, relation } = await contexte();
    const agent = await loginAs(senior);

    const res = await agent
      .post("/api/referent/interventions")
      .send({ relationId: relation.id, scheduledDate: CRENEAU.toISOString(), durationMinutes: 60, tasks: [ATELIER_TEST] });

    expect(res.status).toBe(403);
  });
});
