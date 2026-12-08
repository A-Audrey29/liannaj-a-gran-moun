/**
 * Cycle de vie d'une relation senior/jeune : demande, acceptation, refus,
 * avance par l'admin, fermeture.
 *
 * Ces routes decident qui peut entrer en contact avec un jeune (parfois
 * mineur). Les regles testees ici :
 * - seul un senior ouvre une demande, et seulement vers un jeune ACTIF ;
 * - une seule relation par paire senior/jeune ;
 * - seul le jeune concerne accepte ou refuse, et seulement une demande PENDING ;
 * - avant la premiere rencontre, le nom de famille n'apparait qu'en initiale
 *   dans les notifications (decision du 2026-12-01) ;
 * - un tiers ne peut pas fermer la relation des autres.
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { resetDatabase, createUser, loginAs, createRelation } from "./helpers";
import { prisma } from "../server/prisma";

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("POST /api/relations — demande de relation", () => {
  it("un senior cree une demande PENDING et le jeune est notifie avec l'initiale du nom", async () => {
    const senior = await createUser("SENIOR", { firstName: "Marie", lastName: "Bernard" });
    const junior = await createUser("JUNIOR");
    const agent = await loginAs(senior);

    const res = await agent.post("/api/relations").send({ juniorId: junior.id });

    expect(res.status).toBe(201);
    expect(res.body.status).toBe("PENDING");
    expect(res.body.seniorId).toBe(senior.id);
    expect(res.body.juniorId).toBe(junior.id);

    const notifs = await prisma.notification.findMany({ where: { userId: junior.id } });
    expect(notifs).toHaveLength(1);
    expect(notifs[0].type).toBe("RELATION_REQUEST");
    expect(notifs[0].message).toContain("Marie B.");
    expect(notifs[0].message).not.toContain("Bernard");
  });

  it.each(["JUNIOR", "REFERENT_SENIOR", "TEACHER", "ADMIN"] as const)(
    "un compte %s ne peut pas ouvrir de demande (403)",
    async (role) => {
      const user = await createUser(role);
      const junior = await createUser("JUNIOR");
      const agent = await loginAs(user);

      const res = await agent.post("/api/relations").send({ juniorId: junior.id });

      expect(res.status).toBe(403);
      expect(await prisma.relation.count()).toBe(0);
    }
  );

  it("refuse une demande vers un jeune non valide (PENDING_VALIDATION)", async () => {
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR", { status: "PENDING_VALIDATION" });
    const agent = await loginAs(senior);

    const res = await agent.post("/api/relations").send({ juniorId: junior.id });

    expect(res.status).toBe(400);
    expect(await prisma.relation.count()).toBe(0);
  });

  it("refuse une demande vers un jeune suspendu", async () => {
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR", { status: "SUSPENDED" });
    const agent = await loginAs(senior);

    const res = await agent.post("/api/relations").send({ juniorId: junior.id });
    expect(res.status).toBe(400);
  });

  it("refuse une demande vers un compte qui n'est pas un jeune", async () => {
    const senior = await createUser("SENIOR");
    const autreSenior = await createUser("SENIOR");
    const agent = await loginAs(senior);

    const res = await agent.post("/api/relations").send({ juniorId: autreSenior.id });
    expect(res.status).toBe(400);
  });

  it("refuse un corps sans juniorId (400)", async () => {
    const senior = await createUser("SENIOR");
    const agent = await loginAs(senior);

    const res = await agent.post("/api/relations").send({});
    expect(res.status).toBe(400);
  });

  it("refuse une deuxieme relation avec le meme jeune (409)", async () => {
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR");
    const agent = await loginAs(senior);

    expect((await agent.post("/api/relations").send({ juniorId: junior.id })).status).toBe(201);
    const res = await agent.post("/api/relations").send({ juniorId: junior.id });

    expect(res.status).toBe(409);
    expect(await prisma.relation.count()).toBe(1);
  });

  it("refuse un anonyme (401)", async () => {
    const { anonymousAgent } = await import("./helpers");
    const agent = await anonymousAgent();
    const res = await agent.post("/api/relations").send({ juniorId: "x" });
    expect(res.status).toBe(401);
  });
});

describe("PATCH /api/relations/:id/accept et /reject — reponse du jeune", () => {
  it("le jeune accepte : la relation passe en PENDING_FIRST_MEETING et le senior est notifie", async () => {
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR", { firstName: "Lucas", lastName: "Deshayes" });
    const relation = await createRelation(senior.id, junior.id, "PENDING");
    const agent = await loginAs(junior);

    const res = await agent.patch(`/api/relations/${relation.id}/accept`);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("PENDING_FIRST_MEETING");
    const notif = await prisma.notification.findFirst({ where: { userId: senior.id } });
    expect(notif?.message).toContain("Lucas D.");
    expect(notif?.message).not.toContain("Deshayes");
  });

  it("le jeune refuse : la relation est fermee et le senior est notifie", async () => {
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR");
    const relation = await createRelation(senior.id, junior.id, "PENDING");
    const agent = await loginAs(junior);

    const res = await agent.patch(`/api/relations/${relation.id}/reject`);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("CLOSED");
    expect(await prisma.notification.count({ where: { userId: senior.id } })).toBe(1);
  });

  it.each(["accept", "reject"])(
    "le senior ne peut pas %s sa propre demande a la place du jeune",
    async (action) => {
      const senior = await createUser("SENIOR");
      const junior = await createUser("JUNIOR");
      const relation = await createRelation(senior.id, junior.id, "PENDING");
      const agent = await loginAs(senior);

      const res = await agent.patch(`/api/relations/${relation.id}/${action}`);

      expect(res.status).toBe(403);
      const apres = await prisma.relation.findUnique({ where: { id: relation.id } });
      expect(apres?.status).toBe("PENDING");
    }
  );

  it.each(["accept", "reject"])(
    "un autre jeune ne peut pas %s une demande qui ne le concerne pas",
    async (action) => {
      const senior = await createUser("SENIOR");
      const junior = await createUser("JUNIOR");
      const intrus = await createUser("JUNIOR");
      const relation = await createRelation(senior.id, junior.id, "PENDING");
      const agent = await loginAs(intrus);

      const res = await agent.patch(`/api/relations/${relation.id}/${action}`);
      expect(res.status).toBe(403);
    }
  );

  it.each(["accept", "reject"])(
    "%s sur une relation deja ACTIVE est refuse (400)",
    async (action) => {
      const senior = await createUser("SENIOR");
      const junior = await createUser("JUNIOR");
      const relation = await createRelation(senior.id, junior.id, "ACTIVE");
      const agent = await loginAs(junior);

      const res = await agent.patch(`/api/relations/${relation.id}/${action}`);

      expect(res.status).toBe(400);
      const apres = await prisma.relation.findUnique({ where: { id: relation.id } });
      expect(apres?.status).toBe("ACTIVE");
    }
  );

  it("relation inexistante : 404", async () => {
    const junior = await createUser("JUNIOR");
    const agent = await loginAs(junior);
    const res = await agent.patch(`/api/relations/inexistante/accept`);
    expect(res.status).toBe(404);
  });
});

describe("PATCH /api/admin/relations/:id/advance — l'admin confirme a la place du jeune", () => {
  it("passe une demande PENDING en PENDING_FIRST_MEETING et notifie les deux", async () => {
    const admin = await createUser("ADMIN");
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR");
    const relation = await createRelation(senior.id, junior.id, "PENDING");
    const agent = await loginAs(admin);

    const res = await agent.patch(`/api/admin/relations/${relation.id}/advance`);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("PENDING_FIRST_MEETING");
    expect(await prisma.notification.count({ where: { userId: senior.id } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: junior.id } })).toBe(1);
  });

  it("refuse d'avancer une relation qui n'est pas PENDING", async () => {
    const admin = await createUser("ADMIN");
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR");
    const relation = await createRelation(senior.id, junior.id, "CLOSED");
    const agent = await loginAs(admin);

    const res = await agent.patch(`/api/admin/relations/${relation.id}/advance`);
    expect(res.status).toBe(400);
  });

  it("refuse un non-admin (le senior ne peut pas forcer l'accord du jeune)", async () => {
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR");
    const relation = await createRelation(senior.id, junior.id, "PENDING");
    const agent = await loginAs(senior);

    const res = await agent.patch(`/api/admin/relations/${relation.id}/advance`);

    expect(res.status).toBe(403);
    const apres = await prisma.relation.findUnique({ where: { id: relation.id } });
    expect(apres?.status).toBe("PENDING");
  });

  it("relation inexistante : 404", async () => {
    const admin = await createUser("ADMIN");
    const agent = await loginAs(admin);
    const res = await agent.patch(`/api/admin/relations/inexistante/advance`);
    expect(res.status).toBe(404);
  });
});

describe("PATCH /api/relations/:id/close — fermeture", () => {
  it("un tiers (autre senior) ne peut pas fermer la relation (403)", async () => {
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR");
    const intrus = await createUser("SENIOR");
    const relation = await createRelation(senior.id, junior.id, "ACTIVE");
    const agent = await loginAs(intrus);

    const res = await agent.patch(`/api/relations/${relation.id}/close`);

    expect(res.status).toBe(403);
    const apres = await prisma.relation.findUnique({ where: { id: relation.id } });
    expect(apres?.status).toBe("ACTIVE");
  });

  it("le jeune ferme : le senior est notifie, pas le jeune", async () => {
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR");
    const relation = await createRelation(senior.id, junior.id, "ACTIVE");
    const agent = await loginAs(junior);

    const res = await agent.patch(`/api/relations/${relation.id}/close`);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("CLOSED");
    expect(await prisma.notification.count({ where: { userId: senior.id } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: junior.id } })).toBe(0);
  });

  it("l'admin ferme : les deux sont notifies", async () => {
    const admin = await createUser("ADMIN");
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR");
    const relation = await createRelation(senior.id, junior.id, "ACTIVE");
    const agent = await loginAs(admin);

    const res = await agent.patch(`/api/relations/${relation.id}/close`);

    expect(res.status).toBe(200);
    expect(await prisma.notification.count({ where: { userId: senior.id } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: junior.id } })).toBe(1);
  });

  it("fermer deux fois est refuse (400)", async () => {
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR");
    const relation = await createRelation(senior.id, junior.id, "CLOSED");
    const agent = await loginAs(senior);

    const res = await agent.patch(`/api/relations/${relation.id}/close`);
    expect(res.status).toBe(400);
  });
});
