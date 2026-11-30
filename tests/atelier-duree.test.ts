/**
 * Un atelier dure 1 h au plus (décision 2026-11-30). Pour plus de temps, le
 * senior ou l'aidant demande un autre atelier, qui peut commencer pile à la
 * fin du précédent.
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

async function contexte() {
  const junior = await createUser("JUNIOR", { birthDate: new Date("2000-01-10T12:00:00Z") });
  const senior = await createUser("SENIOR");
  const relation = await createRelation(senior.id, junior.id, "ACTIVE");
  await crediterSenior(senior.id, 5);
  await prisma.availability.create({
    data: {
      userId: junior.id,
      startAt: new Date("2026-06-15T12:00:00Z"),
      endAt: new Date("2026-06-15T20:00:00Z"),
      kind: "AVAILABLE",
    },
  });
  return { junior, senior, relation };
}

const demande = (scheduledDate: string, durationMinutes: number) => ({
  scheduledDate,
  durationMinutes,
  location: "Chez le senior",
  tasks: ["Atelier de cuisine"],
});

describe("durée d'un atelier", () => {
  it("le senior ne peut pas demander plus d'1 h", async () => {
    const { senior, relation } = await contexte();
    const agent = await loginAs(senior);
    const url = `/api/relations/${relation.id}/interventions`;

    expect((await agent.post(url).send(demande("2026-06-15T14:00:00Z", 61))).status).toBe(400);
    expect((await agent.post(url).send(demande("2026-06-15T14:00:00Z", 60))).status).toBe(201);
  });

  it("l'aidant ne peut pas demander plus d'1 h non plus", async () => {
    const { senior, relation } = await contexte();
    const aidant = await createUser("REFERENT_SENIOR", { linkedSeniorId: senior.id });
    const agent = await loginAs(aidant);

    const trop = await agent
      .post("/api/referent/interventions")
      .send({ relationId: relation.id, ...demande("2026-06-15T14:00:00Z", 180) });
    expect(trop.status).toBe(400);
    expect(await prisma.intervention.count()).toBe(0);
  });

  it("trois ateliers à la suite sont acceptés (14 h, 15 h, 16 h)", async () => {
    const { senior, relation } = await contexte();
    const agent = await loginAs(senior);
    const url = `/api/relations/${relation.id}/interventions`;

    for (const heure of ["14", "15", "16"]) {
      const res = await agent.post(url).send(demande(`2026-06-15T${heure}:00:00Z`, 60));
      expect(res.status, heure).toBe(201);
    }
    expect(await prisma.intervention.count()).toBe(3);
    // Un chevauchement reste refusé.
    expect((await agent.post(url).send(demande("2026-06-15T16:30:00Z", 60))).status).toBe(400);
  });
});
