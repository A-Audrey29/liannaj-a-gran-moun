/**
 * Espace professeur : fiche eleve, bio, notes du professeur, et gestion des
 * liens prof/eleve par l'admin.
 *
 * Ces routes exposent des donnees de mineurs. Regles testees :
 * - un professeur ne voit que SES eleves (lien TeacherStudent) ;
 * - sur la fiche, le senior apparait sans e-mail ni date de naissance, et
 *   avec l'initiale du nom tant que la relation n'est pas ACTIVE ;
 * - la modification de bio n'accepte que bio/desiredActivity (pas de
 *   changement de role ou d'e-mail en douce) ;
 * - un professeur ne modifie ni ne supprime la note d'un collegue.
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

async function profAvecEleve() {
  const prof = await createUser("TEACHER");
  const eleve = await createUser("JUNIOR", { bio: "Bio initiale", birthPlace: "Les Abymes" });
  await prisma.teacherStudent.create({ data: { teacherId: prof.id, studentId: eleve.id } });
  return { prof, eleve };
}

describe("GET /api/teacher/students et /:id — fiche eleve", () => {
  it("le prof liste ses eleves, sans mot de passe ni coordonnees", async () => {
    const { prof, eleve } = await profAvecEleve();
    await createUser("JUNIOR"); // eleve d'un autre, ou de personne
    const agent = await loginAs(prof);

    const res = await agent.get("/api/teacher/students");

    expect(res.status).toBe(200);
    expect(res.body.map((s: any) => s.id)).toEqual([eleve.id]);
    expect(res.body[0].password).toBeUndefined();
    expect(res.body[0].phone).toBeUndefined();
    expect(res.body[0].address).toBeUndefined();
    expect(res.body[0].birthPlace).toBeUndefined();
    expect(res.body[0].linkedAt).toBeDefined();
  });

  it("la fiche montre relations, rencontres et feedbacks ; le senior sans e-mail ni naissance", async () => {
    const { prof, eleve } = await profAvecEleve();
    const senior = await createUser("SENIOR", {
      lastName: "Bernard",
      birthDate: new Date("1945-03-02"),
    });
    const relation = await createRelation(senior.id, eleve.id, "ACTIVE");
    await prisma.intervention.create({
      data: {
        relationId: relation.id,
        scheduledDate: new Date("2026-06-15T14:00:00Z"),
        durationMinutes: 60,
        status: "COMPLETED",
        tasks: ["Jardinage"],
        seniorRating: 5,
        seniorComment: "Tres bien",
      },
    });
    const agent = await loginAs(prof);

    const res = await agent.get(`/api/teacher/students/${eleve.id}`);

    expect(res.status).toBe(200);
    expect(res.body.student.id).toBe(eleve.id);
    expect(res.body.student.password).toBeUndefined();
    expect(res.body.relations).toHaveLength(1);
    const s = res.body.relations[0].senior;
    expect(s.email).toBeUndefined();
    expect(s.birthDate).toBeUndefined();
    expect(s.password).toBeUndefined();
    expect(s.lastName).toBe("Bernard"); // relation active : nom complet
    expect(res.body.relations[0].interventions[0].seniorComment).toBe("Tres bien");
  });

  it("avant la premiere rencontre, le nom du senior n'apparait qu'en initiale", async () => {
    const { prof, eleve } = await profAvecEleve();
    const senior = await createUser("SENIOR", { lastName: "Bernard" });
    await createRelation(senior.id, eleve.id, "PENDING_FIRST_MEETING");
    const agent = await loginAs(prof);

    const res = await agent.get(`/api/teacher/students/${eleve.id}`);

    expect(res.body.relations[0].senior.lastName).toBe("B.");
    expect(JSON.stringify(res.body)).not.toContain("Bernard");
  });

  it("un prof ne voit pas la fiche d'un eleve qui n'est pas le sien (403)", async () => {
    const { eleve } = await profAvecEleve();
    const autreProf = await createUser("TEACHER");
    const agent = await loginAs(autreProf);

    const res = await agent.get(`/api/teacher/students/${eleve.id}`);

    expect(res.status).toBe(403);
    expect(res.body.student).toBeUndefined();
  });

  it.each(["SENIOR", "JUNIOR", "REFERENT_SENIOR", "ADMIN"] as const)(
    "un compte %s n'accede pas a l'espace professeur",
    async (role) => {
      const { eleve } = await profAvecEleve();
      const agent = await loginAs(await createUser(role));
      expect((await agent.get(`/api/teacher/students/${eleve.id}`)).status).toBe(403);
      expect((await agent.get(`/api/teacher/students`)).status).toBe(403);
    }
  );
});

describe("PATCH /api/teacher/students/:id/bio", () => {
  it("le prof modifie la bio de son eleve", async () => {
    const { prof, eleve } = await profAvecEleve();
    const agent = await loginAs(prof);

    const res = await agent.patch(`/api/teacher/students/${eleve.id}/bio`).send({ bio: "Nouvelle bio" });

    expect(res.status).toBe(200);
    expect(res.body.bio).toBe("Nouvelle bio");
    expect(res.body.password).toBeUndefined();
  });

  it("ignore tout champ hors bio/desiredActivity (role, e-mail, statut)", async () => {
    const { prof, eleve } = await profAvecEleve();
    const agent = await loginAs(prof);

    await agent.patch(`/api/teacher/students/${eleve.id}/bio`).send({
      bio: "ok",
      role: "ADMIN",
      email: "pirate@test.local",
      status: "SUSPENDED",
    });

    const apres = await prisma.user.findUniqueOrThrow({ where: { id: eleve.id } });
    expect(apres.role).toBe("JUNIOR");
    expect(apres.email).toBe(eleve.email);
    expect(apres.status).toBe("ACTIVE");
    expect(apres.bio).toBe("ok");
  });

  it("refuse une bio de plus de 500 caracteres", async () => {
    const { prof, eleve } = await profAvecEleve();
    const agent = await loginAs(prof);

    const res = await agent.patch(`/api/teacher/students/${eleve.id}/bio`).send({ bio: "a".repeat(501) });

    expect(res.status).toBe(400);
    const apres = await prisma.user.findUniqueOrThrow({ where: { id: eleve.id } });
    expect(apres.bio).toBe("Bio initiale");
  });

  it("un prof ne modifie pas la bio d'un eleve qui n'est pas le sien", async () => {
    const { eleve } = await profAvecEleve();
    const agent = await loginAs(await createUser("TEACHER"));

    const res = await agent.patch(`/api/teacher/students/${eleve.id}/bio`).send({ bio: "Pirate" });

    expect(res.status).toBe(403);
    const apres = await prisma.user.findUniqueOrThrow({ where: { id: eleve.id } });
    expect(apres.bio).toBe("Bio initiale");
  });
});

describe("Notes du professeur", () => {
  it("le prof cree, modifie et supprime sa note", async () => {
    const { prof, eleve } = await profAvecEleve();
    const agent = await loginAs(prof);

    const creation = await agent
      .post(`/api/teacher/students/${eleve.id}/comments`)
      .send({ content: "Eleve serieux" });
    expect(creation.status).toBe(201);
    const id = creation.body.id;

    const fiche = await agent.get(`/api/teacher/students/${eleve.id}`);
    expect(fiche.body.comments).toHaveLength(1);
    expect(fiche.body.comments[0].isOwn).toBe(true);

    const modif = await agent
      .patch(`/api/teacher/students/${eleve.id}/comments/${id}`)
      .send({ content: "Eleve tres serieux" });
    expect(modif.status).toBe(200);
    expect(modif.body.content).toBe("Eleve tres serieux");

    const suppr = await agent.delete(`/api/teacher/students/${eleve.id}/comments/${id}`);
    expect(suppr.status).toBe(200);
    expect(await prisma.teacherComment.count()).toBe(0);
  });

  it("un prof ne modifie ni ne supprime la note d'un collegue (404, note intacte)", async () => {
    const { prof, eleve } = await profAvecEleve();
    const collegue = await createUser("TEACHER");
    await prisma.teacherStudent.create({ data: { teacherId: collegue.id, studentId: eleve.id } });
    const note = await prisma.teacherComment.create({
      data: { teacherId: prof.id, studentId: eleve.id, content: "Note originale" },
    });
    const agent = await loginAs(collegue);

    const fiche = await agent.get(`/api/teacher/students/${eleve.id}`);
    expect(fiche.body.comments[0].isOwn).toBe(false);

    const modif = await agent
      .patch(`/api/teacher/students/${eleve.id}/comments/${note.id}`)
      .send({ content: "Modifie par un autre" });
    const suppr = await agent.delete(`/api/teacher/students/${eleve.id}/comments/${note.id}`);

    expect(modif.status).toBe(404);
    expect(suppr.status).toBe(404);
    const apres = await prisma.teacherComment.findUniqueOrThrow({ where: { id: note.id } });
    expect(apres.content).toBe("Note originale");
  });

  it("un prof ne note pas un eleve qui n'est pas le sien", async () => {
    const { eleve } = await profAvecEleve();
    const agent = await loginAs(await createUser("TEACHER"));

    const res = await agent.post(`/api/teacher/students/${eleve.id}/comments`).send({ content: "x" });

    expect(res.status).toBe(403);
    expect(await prisma.teacherComment.count()).toBe(0);
  });

  it.each([
    ["vide", ""],
    ["trop longue", "a".repeat(2001)],
  ])("refuse une note %s", async (_nom, content) => {
    const { prof, eleve } = await profAvecEleve();
    const agent = await loginAs(prof);
    const res = await agent.post(`/api/teacher/students/${eleve.id}/comments`).send({ content });
    expect(res.status).toBe(400);
  });

  it("l'admin voit toutes les notes, sans mot de passe ni coordonnees", async () => {
    const { prof, eleve } = await profAvecEleve();
    await prisma.teacherComment.create({ data: { teacherId: prof.id, studentId: eleve.id, content: "Note" } });
    const admin = await loginAs(await createUser("ADMIN"));

    const res = await admin.get("/api/admin/teacher-comments");

    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].teacher.password).toBeUndefined();
    expect(res.body[0].student.password).toBeUndefined();
    expect(res.body[0].student.phone).toBeUndefined();
  });
});

describe("Admin — professeurs et liens prof/eleve", () => {
  it("l'admin cree un professeur qui peut se connecter", async () => {
    const admin = await loginAs(await createUser("ADMIN"));

    const res = await admin.post("/api/admin/teachers").send({
      email: "Prof.Nouveau@Test.Local",
      password: "MotDePasseDeTest123!",
      firstName: "Paul",
      lastName: "Prof",
    });

    expect(res.status).toBe(201);
    expect(res.body.role).toBe("TEACHER");
    expect(res.body.email).toBe("prof.nouveau@test.local");
    expect(res.body.password).toBeUndefined();
    await loginAs({ email: "prof.nouveau@test.local" });
  });

  it("refuse un e-mail deja pris (409)", async () => {
    const existant = await createUser("SENIOR");
    const admin = await loginAs(await createUser("ADMIN"));

    const res = await admin.post("/api/admin/teachers").send({
      email: existant.email.toUpperCase(),
      password: "MotDePasseDeTest123!",
      firstName: "Paul",
      lastName: "Prof",
    });
    expect(res.status).toBe(409);
  });

  it("lie un eleve, refuse le doublon (409) et un non-jeune (400), puis delie", async () => {
    const prof = await createUser("TEACHER");
    const eleve = await createUser("JUNIOR");
    const senior = await createUser("SENIOR");
    const admin = await loginAs(await createUser("ADMIN"));

    const lien = await admin.post(`/api/admin/teachers/${prof.id}/students`).send({ studentId: eleve.id });
    expect(lien.status).toBe(201);

    const doublon = await admin.post(`/api/admin/teachers/${prof.id}/students`).send({ studentId: eleve.id });
    expect(doublon.status).toBe(409);

    const pasJeune = await admin.post(`/api/admin/teachers/${prof.id}/students`).send({ studentId: senior.id });
    expect(pasJeune.status).toBe(400);

    const sansId = await admin.post(`/api/admin/teachers/${prof.id}/students`).send({});
    expect(sansId.status).toBe(400);

    const liste = await admin.get(`/api/admin/teachers/${prof.id}/students`);
    expect(liste.body.map((s: any) => s.id)).toEqual([eleve.id]);
    expect(liste.body[0].password).toBeUndefined();

    const profs = await admin.get(`/api/admin/teachers`);
    expect(profs.body.map((t: any) => t.id)).toEqual([prof.id]);
    expect(profs.body[0].password).toBeUndefined();

    const delie = await admin.delete(`/api/admin/teachers/${prof.id}/students/${eleve.id}`);
    expect(delie.status).toBe(200);
    expect(await prisma.teacherStudent.count()).toBe(0);

    // Une fois delie, le prof perd l'acces a la fiche.
    const agentProf = await loginAs(prof);
    expect((await agentProf.get(`/api/teacher/students/${eleve.id}`)).status).toBe(403);
  });

  it("un prof ne peut pas se lier lui-meme a un eleve (route admin)", async () => {
    const prof = await createUser("TEACHER");
    const eleve = await createUser("JUNIOR");
    const agent = await loginAs(prof);

    const res = await agent.post(`/api/admin/teachers/${prof.id}/students`).send({ studentId: eleve.id });

    expect(res.status).toBe(403);
    expect(await prisma.teacherStudent.count()).toBe(0);
  });
});
