/**
 * « Trouver un profil » (suggestions de matching) et deux operations sur les
 * disponibilites d'un jeune qui n'etaient pas couvertes : l'indisponibilite
 * ponctuelle qui coupe un creneau en deux, et la suppression d'un creneau.
 *
 * Matching — regles testees :
 * - un senior voit des jeunes ACTIFS, de sa ville, sans relation existante ;
 * - les recommandations de l'admin passent en tete, puis les ateliers communs ;
 * - aucun e-mail, date de naissance ni nom complet (pas encore de relation).
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { resetDatabase, createUser, loginAs, createRelation } from "./helpers";
import { prisma } from "../server/prisma";
import { gpDateTimeToUtc } from "../shared/dates";

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("GET /api/matching/suggestions", () => {
  it("ne propose que des jeunes actifs, de la meme ville, sans relation existante", async () => {
    const senior = await createUser("SENIOR", { city: "Les Abymes" });
    const ok = await createUser("JUNIOR", { city: "Les Abymes" });
    await createUser("JUNIOR", { city: "Basse-Terre" });
    await createUser("JUNIOR", { city: "Les Abymes", status: "PENDING_VALIDATION" });
    await createUser("JUNIOR", { city: "Les Abymes", status: "SUSPENDED" });
    await createUser("SENIOR", { city: "Les Abymes" });
    const dejaLie = await createUser("JUNIOR", { city: "Les Abymes" });
    await createRelation(senior.id, dejaLie.id, "CLOSED");
    const agent = await loginAs(senior);

    const res = await agent.get("/api/matching/suggestions");

    expect(res.status).toBe(200);
    expect(res.body.map((s: any) => s.user.id)).toEqual([ok.id]);
  });

  it("n'expose ni e-mail, ni date de naissance, ni nom complet", async () => {
    const senior = await createUser("SENIOR", { city: "Le Gosier" });
    await createUser("JUNIOR", {
      city: "Le Gosier",
      lastName: "Deshayes",
      birthDate: new Date("2010-05-01"),
      phone: "0690000000",
    });
    const agent = await loginAs(senior);

    const res = await agent.get("/api/matching/suggestions");

    const u = res.body[0].user;
    expect(u.lastName).toBe("D.");
    expect(u.email).toBeUndefined();
    expect(u.birthDate).toBeUndefined();
    expect(u.phone).toBeUndefined();
    expect(u.password).toBeUndefined();
    expect(u.isMinor).toBe(true);
    expect(JSON.stringify(res.body)).not.toContain("Deshayes");
    expect(JSON.stringify(res.body)).not.toContain("@test.local");
  });

  it("classe : recommandation de l'admin d'abord, puis nombre d'ateliers communs", async () => {
    const [jardin, cuisine, info] = await Promise.all(
      ["Jardinage", "Cuisine", "Informatique"].map((name) => prisma.category.create({ data: { name } }))
    );
    const senior = await createUser("SENIOR", { city: "Sainte-Anne" });
    const deuxCommuns = await createUser("JUNIOR", { city: "Sainte-Anne" });
    const unCommun = await createUser("JUNIOR", { city: "Sainte-Anne" });
    const recommande = await createUser("JUNIOR", { city: "Sainte-Anne" });
    await prisma.userCategory.createMany({
      data: [
        { userId: senior.id, categoryId: jardin.id },
        { userId: senior.id, categoryId: cuisine.id },
        { userId: deuxCommuns.id, categoryId: jardin.id },
        { userId: deuxCommuns.id, categoryId: cuisine.id },
        { userId: unCommun.id, categoryId: cuisine.id },
        { userId: unCommun.id, categoryId: info.id },
      ],
    });
    await prisma.adminRecommendation.create({ data: { seniorId: senior.id, juniorId: recommande.id } });
    await prisma.favorite.create({ data: { seniorId: senior.id, juniorId: unCommun.id } });
    const agent = await loginAs(senior);

    const res = await agent.get("/api/matching/suggestions");

    expect(res.body.map((s: any) => s.user.id)).toEqual([recommande.id, deuxCommuns.id, unCommun.id]);
    expect(res.body[0].isRecommended).toBe(true);
    expect(res.body[1].commonCategories.sort()).toEqual(["Cuisine", "Jardinage"]);
    expect(res.body[2].commonCategories).toEqual(["Cuisine"]);
    expect(res.body[2].isFavorite).toBe(true);
    expect(res.body[1].isFavorite).toBe(false);
  });

  it("l'admin n'a pas de suggestions (400)", async () => {
    const agent = await loginAs(await createUser("ADMIN"));
    expect((await agent.get("/api/matching/suggestions")).status).toBe(400);
  });
});

/** Un jour en Guadeloupe dans 10 jours, format YYYY-MM-DD. */
function jourProche(): string {
  const d = new Date(Date.now() + 10 * 24 * 3600 * 1000 - 4 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}

describe("POST /api/availabilities/exception — indisponibilite ponctuelle", () => {
  it("une indisponibilite 12h-14h coupe le creneau 8h-20h en deux (heures de Guadeloupe)", async () => {
    const jour = jourProche();
    const junior = await createUser("JUNIOR");
    await prisma.availability.create({
      data: {
        userId: junior.id,
        startAt: gpDateTimeToUtc(jour, 8, 0),
        endAt: gpDateTimeToUtc(jour, 20, 0),
        kind: "AVAILABLE",
      },
    });
    const agent = await loginAs(junior);

    const res = await agent
      .post("/api/availabilities/exception")
      .send({ date: jour, kind: "UNAVAILABLE", startTime: "12:00", endTime: "14:00" });

    expect(res.status).toBe(201);
    const actives = await prisma.availability.findMany({
      where: { userId: junior.id, deletedAt: null },
      orderBy: { startAt: "asc" },
    });
    const resume = actives.map((a) => [a.kind, a.startAt.toISOString(), a.endAt.toISOString()]);
    expect(resume).toEqual([
      ["AVAILABLE", gpDateTimeToUtc(jour, 8, 0).toISOString(), gpDateTimeToUtc(jour, 12, 0).toISOString()],
      ["UNAVAILABLE", gpDateTimeToUtc(jour, 12, 0).toISOString(), gpDateTimeToUtc(jour, 14, 0).toISOString()],
      ["AVAILABLE", gpDateTimeToUtc(jour, 14, 0).toISOString(), gpDateTimeToUtc(jour, 20, 0).toISOString()],
    ]);
    // 12h en Guadeloupe = 16h UTC.
    expect(gpDateTimeToUtc(jour, 12, 0).getUTCHours()).toBe(16);
  });

  it("refuse une fin avant le debut, ou une heure de debut sans heure de fin", async () => {
    const agent = await loginAs(await createUser("JUNIOR"));
    const jour = jourProche();
    expect(
      (await agent.post("/api/availabilities/exception").send({ date: jour, kind: "UNAVAILABLE", startTime: "14:00", endTime: "12:00" })).status
    ).toBe(400);
    expect(
      (await agent.post("/api/availabilities/exception").send({ date: jour, kind: "UNAVAILABLE", startTime: "14:00" })).status
    ).toBe(400);
    expect(await prisma.availability.count()).toBe(0);
  });

  it("seul un jeune declare une exception (403 pour un senior)", async () => {
    const agent = await loginAs(await createUser("SENIOR"));
    const res = await agent.post("/api/availabilities/exception").send({ date: jourProche(), kind: "UNAVAILABLE" });
    expect(res.status).toBe(403);
  });
});

describe("DELETE /api/availabilities/:id", () => {
  async function creneau(userId: string) {
    const jour = jourProche();
    return prisma.availability.create({
      data: { userId, startAt: gpDateTimeToUtc(jour, 8, 0), endAt: gpDateTimeToUtc(jour, 12, 0) },
    });
  }

  it("le jeune supprime son creneau (suppression douce), une seconde fois donne 404", async () => {
    const junior = await createUser("JUNIOR");
    const dispo = await creneau(junior.id);
    const agent = await loginAs(junior);

    expect((await agent.delete(`/api/availabilities/${dispo.id}`)).status).toBe(204);
    const apres = await prisma.availability.findUniqueOrThrow({ where: { id: dispo.id } });
    expect(apres.deletedAt).not.toBeNull();
    expect((await agent.delete(`/api/availabilities/${dispo.id}`)).status).toBe(404);
  });

  it("un jeune ne supprime pas le creneau d'un autre jeune (404, creneau intact)", async () => {
    const proprietaire = await createUser("JUNIOR");
    const dispo = await creneau(proprietaire.id);
    const agent = await loginAs(await createUser("JUNIOR"));

    expect((await agent.delete(`/api/availabilities/${dispo.id}`)).status).toBe(404);
    const apres = await prisma.availability.findUniqueOrThrow({ where: { id: dispo.id } });
    expect(apres.deletedAt).toBeNull();
  });

  it("un senior ne supprime pas de creneau (403)", async () => {
    const junior = await createUser("JUNIOR");
    const dispo = await creneau(junior.id);
    const agent = await loginAs(await createUser("SENIOR"));
    expect((await agent.delete(`/api/availabilities/${dispo.id}`)).status).toBe(403);
  });
});
