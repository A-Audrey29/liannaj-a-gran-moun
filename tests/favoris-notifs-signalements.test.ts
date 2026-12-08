/**
 * Petites routes du quotidien jamais couvertes jusque-la : favoris,
 * notifications, signalements, creation d'un compte admin, recommandations
 * de l'admin, et consultation des disponibilites d'un jeune.
 *
 * Point commun : chacune touche aux donnees d'un AUTRE compte (marquer lue
 * la notification d'autrui, voir les creneaux d'un jeune sans relation,
 * signaler une relation dont on n'est pas membre...). Les tests verifient
 * que ce cloisonnement tient.
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import bcrypt from "bcryptjs";
import { resetDatabase, createUser, loginAs, createRelation, anonymousAgent } from "./helpers";
import { prisma } from "../server/prisma";

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function notifier(userId: string, title = "Titre") {
  return prisma.notification.create({
    data: { userId, type: "SYSTEM", title, message: "Message" },
  });
}

describe("Favoris", () => {
  it("un senior ajoute, liste et retire un jeune en favori ; l'ajout est idempotent", async () => {
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR");
    const agent = await loginAs(senior);

    expect((await agent.post(`/api/favorites/${junior.id}`)).status).toBe(201);
    expect((await agent.post(`/api/favorites/${junior.id}`)).status).toBe(201);
    expect(await prisma.favorite.count()).toBe(1);

    const liste = await agent.get("/api/favorites");
    expect(liste.status).toBe(200);
    expect(liste.body).toEqual([junior.id]);

    expect((await agent.delete(`/api/favorites/${junior.id}`)).status).toBe(200);
    expect((await agent.get("/api/favorites")).body).toEqual([]);
  });

  it("les favoris d'un senior ne sont pas ceux d'un autre", async () => {
    const senior = await createUser("SENIOR");
    const autre = await createUser("SENIOR");
    const junior = await createUser("JUNIOR");
    await prisma.favorite.create({ data: { seniorId: autre.id, juniorId: junior.id } });
    const agent = await loginAs(senior);

    expect((await agent.get("/api/favorites")).body).toEqual([]);
    // Retirer « son » favori ne touche pas celui de l'autre senior.
    await agent.delete(`/api/favorites/${junior.id}`);
    expect(await prisma.favorite.count()).toBe(1);
  });

  it("refuse de mettre en favori un compte qui n'est pas un jeune (404)", async () => {
    const senior = await createUser("SENIOR");
    const autreSenior = await createUser("SENIOR");
    const agent = await loginAs(senior);

    expect((await agent.post(`/api/favorites/${autreSenior.id}`)).status).toBe(404);
    expect((await agent.post(`/api/favorites/inexistant`)).status).toBe(404);
    expect(await prisma.favorite.count()).toBe(0);
  });

  it.each(["JUNIOR", "REFERENT_SENIOR", "TEACHER", "ADMIN"] as const)(
    "un compte %s n'a pas de favoris (403)",
    async (role) => {
      const junior = await createUser("JUNIOR");
      const agent = await loginAs(await createUser(role));
      expect((await agent.get("/api/favorites")).status).toBe(403);
      expect((await agent.post(`/api/favorites/${junior.id}`)).status).toBe(403);
      expect((await agent.delete(`/api/favorites/${junior.id}`)).status).toBe(403);
    }
  );
});

describe("Notifications", () => {
  it("liste, compte et marque lues seulement ses propres notifications", async () => {
    const moi = await createUser("SENIOR");
    const autre = await createUser("JUNIOR");
    const n1 = await notifier(moi.id, "A");
    await notifier(moi.id, "B");
    const nAutre = await notifier(autre.id, "AUTRUI");
    const agent = await loginAs(moi);

    const liste = await agent.get("/api/notifications");
    expect(liste.status).toBe(200);
    expect(liste.body).toHaveLength(2);
    expect(JSON.stringify(liste.body)).not.toContain("AUTRUI");
    expect((await agent.get("/api/notifications/count")).body.count).toBe(2);

    expect((await agent.patch(`/api/notifications/${n1.id}/read`)).status).toBe(200);
    expect((await agent.get("/api/notifications/count")).body.count).toBe(1);

    expect((await agent.patch("/api/notifications/read-all")).status).toBe(200);
    expect((await agent.get("/api/notifications/count")).body.count).toBe(0);

    // read-all n'a pas touche les notifications de l'autre compte.
    const intacte = await prisma.notification.findUniqueOrThrow({ where: { id: nAutre.id } });
    expect(intacte.isRead).toBe(false);
  });

  it("refuse de marquer lue la notification d'un autre compte (403)", async () => {
    const moi = await createUser("SENIOR");
    const autre = await createUser("JUNIOR");
    const nAutre = await notifier(autre.id);
    const agent = await loginAs(moi);

    const res = await agent.patch(`/api/notifications/${nAutre.id}/read`);

    expect(res.status).toBe(403);
    const intacte = await prisma.notification.findUniqueOrThrow({ where: { id: nAutre.id } });
    expect(intacte.isRead).toBe(false);
  });

  it("anonyme : 401", async () => {
    const anon = await anonymousAgent();
    expect((await anon.get("/api/notifications")).status).toBe(401);
    expect((await anon.get("/api/notifications/count")).status).toBe(401);
    expect((await anon.patch("/api/notifications/read-all")).status).toBe(401);
  });

  it("le journal admin des notifications ne transporte pas le mot de passe", async () => {
    const senior = await createUser("SENIOR");
    await notifier(senior.id);
    const admin = await loginAs(await createUser("ADMIN"));

    const res = await admin.get("/api/admin/notifications");

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].user.id).toBe(senior.id);
    expect(res.body[0].user.password).toBeUndefined();
  });
});

describe("Signalements", () => {
  it("signaler la personne d'une relation : la cible est l'autre membre", async () => {
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR");
    const relation = await createRelation(senior.id, junior.id, "ACTIVE");
    const agent = await loginAs(junior);

    const res = await agent
      .post("/api/reports")
      .send({ reason: "PERSON", relationId: relation.id, message: "Comportement deplace" });

    expect(res.status).toBe(201);
    expect(res.body.reporterId).toBe(junior.id);
    expect(res.body.targetId).toBe(senior.id);
    expect(res.body.status).toBe("OPEN");
  });

  it("refuse de signaler une personne via une relation dont on n'est pas membre", async () => {
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR");
    const relation = await createRelation(senior.id, junior.id, "ACTIVE");
    const intrus = await loginAs(await createUser("SENIOR"));

    const res = await intrus.post("/api/reports").send({ reason: "PERSON", relationId: relation.id });

    expect(res.status).toBe(400);
    expect(await prisma.report.count()).toBe(0);
  });

  it("une question sans relation est acceptee, sans cible", async () => {
    const agent = await loginAs(await createUser("SENIOR"));
    const res = await agent.post("/api/reports").send({ reason: "QUESTION", message: "Comment ca marche ?" });
    expect(res.status).toBe(201);
    expect(res.body.targetId).toBeNull();
  });

  it.each([
    ["motif inconnu", { reason: "SPAM" }],
    ["sans motif", {}],
    ["message trop long", { reason: "OTHER", message: "a".repeat(2001) }],
  ])("refuse un signalement %s (400)", async (_nom, corps) => {
    const agent = await loginAs(await createUser("SENIOR"));
    expect((await agent.post("/api/reports").send(corps)).status).toBe(400);
  });

  it("l'admin voit le signalement, le compte ouvert, puis le traite avec un commentaire obligatoire", async () => {
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR");
    const relation = await createRelation(senior.id, junior.id, "ACTIVE");
    const jeune = await loginAs(junior);
    const cree = await jeune.post("/api/reports").send({ reason: "PERSON", relationId: relation.id });
    const admin = await loginAs(await createUser("ADMIN"));

    const liste = await admin.get("/api/admin/reports");
    expect(liste.status).toBe(200);
    expect(liste.body).toHaveLength(1);
    expect(liste.body[0].reporter.password).toBeUndefined();
    expect(liste.body[0].target.password).toBeUndefined();
    expect((await admin.get("/api/admin/reports/count")).body.count).toBe(1);

    const sansNote = await admin.patch(`/api/admin/reports/${cree.body.id}/handle`).send({ handledNote: "   " });
    expect(sansNote.status).toBe(400);

    const traite = await admin
      .patch(`/api/admin/reports/${cree.body.id}/handle`)
      .send({ handledNote: "Appel au senior, rappel des regles" });
    expect(traite.status).toBe(200);
    expect(traite.body.status).toBe("HANDLED");
    expect(traite.body.handledAt).not.toBeNull();
    expect((await admin.get("/api/admin/reports/count")).body.count).toBe(0);
  });

  it("traiter un signalement inexistant : 404 (et non une erreur serveur)", async () => {
    const admin = await loginAs(await createUser("ADMIN"));
    const res = await admin.patch(`/api/admin/reports/inexistant/handle`).send({ handledNote: "ok" });
    expect(res.status).toBe(404);
  });

  it("un utilisateur ne peut pas traiter un signalement (route admin)", async () => {
    const agent = await loginAs(await createUser("SENIOR"));
    const cree = await agent.post("/api/reports").send({ reason: "QUESTION" });
    const res = await agent.patch(`/api/admin/reports/${cree.body.id}/handle`).send({ handledNote: "auto-clos" });
    expect(res.status).toBe(403);
  });
});

describe("POST /api/admin/create-admin", () => {
  it("cree un admin dont le mot de passe est hache et jamais renvoye", async () => {
    const admin = await loginAs(await createUser("ADMIN"));

    const res = await admin.post("/api/admin/create-admin").send({
      email: "Nouvel.Admin@Test.Local",
      password: "MotDePasseDeTest123!",
      firstName: "Ana",
      lastName: "Admin",
    });

    expect(res.status).toBe(201);
    expect(res.body.role).toBe("ADMIN");
    expect(res.body.status).toBe("ACTIVE");
    expect(res.body.password).toBeUndefined();
    const enBase = await prisma.user.findUniqueOrThrow({ where: { email: "nouvel.admin@test.local" } });
    expect(enBase.password).not.toBe("MotDePasseDeTest123!");
    expect(await bcrypt.compare("MotDePasseDeTest123!", enBase.password)).toBe(true);
  });

  it("refuse un e-mail deja utilise, quelle que soit la casse (409)", async () => {
    const existant = await createUser("JUNIOR");
    const admin = await loginAs(await createUser("ADMIN"));

    const res = await admin.post("/api/admin/create-admin").send({
      email: existant.email.toUpperCase(),
      password: "MotDePasseDeTest123!",
      firstName: "A",
      lastName: "B",
    });

    expect(res.status).toBe(409);
    const inchange = await prisma.user.findUniqueOrThrow({ where: { id: existant.id } });
    expect(inchange.role).toBe("JUNIOR");
  });

  it.each([
    ["e-mail invalide", { email: "pas-un-email", password: "MotDePasse1!", firstName: "A", lastName: "B" }],
    ["mot de passe trop court", { email: "a@test.local", password: "123", firstName: "A", lastName: "B" }],
    ["prenom vide", { email: "a@test.local", password: "MotDePasse1!", firstName: " ", lastName: "B" }],
  ])("refuse %s (400)", async (_nom, corps) => {
    const admin = await loginAs(await createUser("ADMIN"));
    expect((await admin.post("/api/admin/create-admin").send(corps)).status).toBe(400);
    expect(await prisma.user.count({ where: { role: "ADMIN" } })).toBe(1);
  });
});

describe("Recommandations de l'admin", () => {
  it("cree une recommandation, refuse le doublon (409), puis la supprime", async () => {
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR");
    const admin = await loginAs(await createUser("ADMIN"));

    const cree = await admin
      .post("/api/admin/recommendations")
      .send({ seniorId: senior.id, juniorId: junior.id, note: "Habitent pres" });
    expect(cree.status).toBe(201);
    expect(cree.body.note).toBe("Habitent pres");

    const doublon = await admin.post("/api/admin/recommendations").send({ seniorId: senior.id, juniorId: junior.id });
    expect(doublon.status).toBe(409);

    const suppr = await admin.delete(`/api/admin/recommendations/${cree.body.id}`);
    expect(suppr.status).toBe(200);
    expect(await prisma.adminRecommendation.count()).toBe(0);
  });

  it("refuse senior et jeune inverses, ou un compte inexistant (400)", async () => {
    const senior = await createUser("SENIOR");
    const junior = await createUser("JUNIOR");
    const admin = await loginAs(await createUser("ADMIN"));

    const inverse = await admin.post("/api/admin/recommendations").send({ seniorId: junior.id, juniorId: senior.id });
    const fantome = await admin.post("/api/admin/recommendations").send({ seniorId: senior.id, juniorId: "inexistant" });

    expect(inverse.status).toBe(400);
    expect(fantome.status).toBe(400);
    expect(await prisma.adminRecommendation.count()).toBe(0);
  });

  it("refuse une recommandation incomplete (400)", async () => {
    const admin = await loginAs(await createUser("ADMIN"));
    expect((await admin.post("/api/admin/recommendations").send({ seniorId: "x" })).status).toBe(400);
  });
});

describe("GET /api/users/:juniorId/availabilities — creneaux d'un jeune", () => {
  async function jeuneAvecCreneau() {
    const junior = await createUser("JUNIOR");
    await prisma.availability.create({
      data: {
        userId: junior.id,
        startAt: new Date("2030-01-10T14:00:00Z"),
        endAt: new Date("2030-01-10T16:00:00Z"),
      },
    });
    return junior;
  }

  it.each(["ACTIVE", "PENDING_FIRST_MEETING"] as const)(
    "le senior en relation %s voit les creneaux",
    async (status) => {
      const senior = await createUser("SENIOR");
      const junior = await jeuneAvecCreneau();
      await createRelation(senior.id, junior.id, status);
      const agent = await loginAs(senior);

      const res = await agent.get(`/api/users/${junior.id}/availabilities`);

      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(1);
    }
  );

  it.each(["PENDING", "CLOSED"] as const)(
    "le senior en relation %s ne voit pas les creneaux (403)",
    async (status) => {
      const senior = await createUser("SENIOR");
      const junior = await jeuneAvecCreneau();
      await createRelation(senior.id, junior.id, status);
      const agent = await loginAs(senior);

      expect((await agent.get(`/api/users/${junior.id}/availabilities`)).status).toBe(403);
    }
  );

  it("un senior sans relation ne voit pas les creneaux (403)", async () => {
    const junior = await jeuneAvecCreneau();
    const agent = await loginAs(await createUser("SENIOR"));
    expect((await agent.get(`/api/users/${junior.id}/availabilities`)).status).toBe(403);
  });

  it("l'aidant voit les creneaux au nom de son senior, pas ceux d'un autre jeune", async () => {
    const senior = await createUser("SENIOR");
    const junior = await jeuneAvecCreneau();
    const autreJeune = await jeuneAvecCreneau();
    await createRelation(senior.id, junior.id, "ACTIVE");
    const aidant = await createUser("REFERENT_SENIOR", { linkedSeniorId: senior.id });
    const agent = await loginAs(aidant);

    expect((await agent.get(`/api/users/${junior.id}/availabilities`)).status).toBe(200);
    expect((await agent.get(`/api/users/${autreJeune.id}/availabilities`)).status).toBe(403);
  });

  it("un aidant sans senior rattache est refuse", async () => {
    const junior = await jeuneAvecCreneau();
    const agent = await loginAs(await createUser("REFERENT_SENIOR"));
    expect((await agent.get(`/api/users/${junior.id}/availabilities`)).status).toBe(403);
  });

  it.each(["JUNIOR", "TEACHER"] as const)("un compte %s est refuse", async (role) => {
    const junior = await jeuneAvecCreneau();
    const agent = await loginAs(await createUser(role));
    expect((await agent.get(`/api/users/${junior.id}/availabilities`)).status).toBe(403);
  });

  it("l'admin voit les creneaux de tout jeune", async () => {
    const junior = await jeuneAvecCreneau();
    const agent = await loginAs(await createUser("ADMIN"));
    const res = await agent.get(`/api/users/${junior.id}/availabilities`);
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
  });
});
