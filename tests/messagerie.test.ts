/**
 * Messagerie entre senior et jeune, et moderation par l'admin.
 *
 * Regles testees :
 * - seuls les deux membres d'une relation lisent et ecrivent ses messages ;
 * - la messagerie n'ouvre qu'apres la premiere rencontre (relation ACTIVE) :
 *   avant, le contact passe par FEVES (des jeunes sont mineurs) ;
 * - message vide ou > 2000 caracteres refuse ;
 * - « lu » ne marque que les messages recus, jamais les siens ;
 * - un message supprime par l'admin disparait pour les membres mais reste
 *   visible a l'admin (trace de moderation).
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { resetDatabase, createUser, loginAs, createRelation, anonymousAgent } from "./helpers";
import { prisma } from "../server/prisma";

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

async function paireActive() {
  const senior = await createUser("SENIOR");
  const junior = await createUser("JUNIOR");
  const relation = await createRelation(senior.id, junior.id, "ACTIVE");
  return { senior, junior, relation };
}

describe("Envoi et lecture de messages par les membres", () => {
  it("le senior envoie, le jeune lit le message dans la conversation", async () => {
    const { senior, junior, relation } = await paireActive();
    const s = await loginAs(senior);
    const j = await loginAs(junior);

    const envoi = await s
      .post(`/api/messages/conversations/${relation.id}`)
      .send({ content: "  Bonjour Lucas !  " });
    expect(envoi.status).toBe(201);
    expect(envoi.body.content).toBe("Bonjour Lucas !"); // espaces retires

    const lecture = await j.get(`/api/messages/conversations/${relation.id}`);
    expect(lecture.status).toBe(200);
    expect(lecture.body.messages).toHaveLength(1);
    expect(lecture.body.messages[0].content).toBe("Bonjour Lucas !");
    expect(lecture.body.messages[0].sender.id).toBe(senior.id);
    // Le profil de l'expediteur ne transporte ni e-mail ni mot de passe.
    expect(lecture.body.messages[0].sender.email).toBeUndefined();
    expect(lecture.body.messages[0].sender.password).toBeUndefined();
  });

  it("compteur de non-lus et marquage lu : seuls les messages recus comptent", async () => {
    const { senior, junior, relation } = await paireActive();
    const s = await loginAs(senior);
    const j = await loginAs(junior);

    await s.post(`/api/messages/conversations/${relation.id}`).send({ content: "Un" });
    await s.post(`/api/messages/conversations/${relation.id}`).send({ content: "Deux" });
    await j.post(`/api/messages/conversations/${relation.id}`).send({ content: "Reponse" });

    expect((await j.get("/api/messages/unread-count")).body.count).toBe(2);
    expect((await s.get("/api/messages/unread-count")).body.count).toBe(1);

    const lu = await j.patch(`/api/messages/conversations/${relation.id}/read`);
    expect(lu.status).toBe(200);
    expect(lu.body.count).toBe(2);

    expect((await j.get("/api/messages/unread-count")).body.count).toBe(0);
    // Le message du jeune n'a pas ete marque lu par sa propre lecture.
    expect((await s.get("/api/messages/unread-count")).body.count).toBe(1);
  });

  it("la liste des conversations ne contient que les relations ACTIVE du compte", async () => {
    const { senior, relation } = await paireActive();
    const autreJeune = await createUser("JUNIOR");
    await createRelation(senior.id, autreJeune.id, "PENDING_FIRST_MEETING");
    const etranger = await paireActive();

    const s = await loginAs(senior);
    const res = await s.get("/api/messages/conversations");

    expect(res.status).toBe(200);
    const relationIds = res.body.map((c: any) => c.relationId);
    expect(relationIds).toEqual([relation.id]);
    expect(relationIds).not.toContain(etranger.relation.id);
  });

  it("refuse un message vide ou fait d'espaces", async () => {
    const { senior, relation } = await paireActive();
    const s = await loginAs(senior);

    expect((await s.post(`/api/messages/conversations/${relation.id}`).send({ content: "" })).status).toBe(400);
    expect((await s.post(`/api/messages/conversations/${relation.id}`).send({ content: "   " })).status).toBe(400);
    expect((await s.post(`/api/messages/conversations/${relation.id}`).send({})).status).toBe(400);
    expect((await s.post(`/api/messages/conversations/${relation.id}`).send({ content: 42 })).status).toBe(400);
    expect(await prisma.message.count()).toBe(0);
  });

  it("refuse un message de plus de 2000 caracteres, accepte 2000", async () => {
    const { senior, relation } = await paireActive();
    const s = await loginAs(senior);

    const trop = await s.post(`/api/messages/conversations/${relation.id}`).send({ content: "a".repeat(2001) });
    expect(trop.status).toBe(400);
    const pile = await s.post(`/api/messages/conversations/${relation.id}`).send({ content: "a".repeat(2000) });
    expect(pile.status).toBe(201);
  });

  it("le contenu est stocke tel quel (l'echappement HTML est fait a l'affichage par React)", async () => {
    const { senior, junior, relation } = await paireActive();
    const s = await loginAs(senior);
    const contenu = `<img src=x onerror="alert(1)">`;

    await s.post(`/api/messages/conversations/${relation.id}`).send({ content: contenu });
    const j = await loginAs(junior);
    const res = await j.get(`/api/messages/conversations/${relation.id}`);

    expect(res.body.messages[0].content).toBe(contenu);
    expect(res.headers["content-type"]).toMatch(/application\/json/);
  });
});

describe("Cloisonnement de la messagerie", () => {
  it.each(["SENIOR", "JUNIOR", "REFERENT_SENIOR", "TEACHER", "ADMIN"] as const)(
    "un compte %s etranger a la relation ne lit ni n'ecrit (403)",
    async (role) => {
      const { relation, senior } = await paireActive();
      await prisma.message.create({
        data: {
          conversation: { create: { relationId: relation.id } },
          sender: { connect: { id: senior.id } },
          content: "PRIVE",
        },
      });
      const intrus = await createUser(role);
      const agent = await loginAs(intrus);

      const lecture = await agent.get(`/api/messages/conversations/${relation.id}`);
      const ecriture = await agent.post(`/api/messages/conversations/${relation.id}`).send({ content: "intrusion" });
      const marquage = await agent.patch(`/api/messages/conversations/${relation.id}/read`);

      expect(lecture.status).toBe(403);
      expect(JSON.stringify(lecture.body)).not.toContain("PRIVE");
      expect(ecriture.status).toBe(403);
      expect(marquage.status).toBe(403);
      expect(await prisma.message.count()).toBe(1);
    }
  );

  it.each(["PENDING", "PENDING_FIRST_MEETING", "PAUSED", "CLOSED"] as const)(
    "relation %s : messagerie fermee (400), meme pour les membres",
    async (status) => {
      const senior = await createUser("SENIOR");
      const junior = await createUser("JUNIOR");
      const relation = await createRelation(senior.id, junior.id, status);
      const s = await loginAs(senior);

      expect((await s.get(`/api/messages/conversations/${relation.id}`)).status).toBe(400);
      expect((await s.post(`/api/messages/conversations/${relation.id}`).send({ content: "Coucou" })).status).toBe(400);
      expect((await s.patch(`/api/messages/conversations/${relation.id}/read`)).status).toBe(400);
      expect(await prisma.message.count()).toBe(0);
    }
  );

  it("relation inexistante : 404", async () => {
    const senior = await createUser("SENIOR");
    const s = await loginAs(senior);
    expect((await s.get(`/api/messages/conversations/inexistante`)).status).toBe(404);
    expect((await s.post(`/api/messages/conversations/inexistante`).send({ content: "x" })).status).toBe(404);
  });

  it("anonyme : 401 partout", async () => {
    const { relation } = await paireActive();
    const anon = await anonymousAgent();
    expect((await anon.get("/api/messages/conversations")).status).toBe(401);
    expect((await anon.get("/api/messages/unread-count")).status).toBe(401);
    expect((await anon.get(`/api/messages/conversations/${relation.id}`)).status).toBe(401);
    expect((await anon.post(`/api/messages/conversations/${relation.id}`).send({ content: "x" })).status).toBe(401);
  });
});

describe("Moderation par l'admin", () => {
  it("l'admin lit une conversation par son id ou par l'id de la relation", async () => {
    const { senior, junior, relation } = await paireActive();
    const s = await loginAs(senior);
    await s.post(`/api/messages/conversations/${relation.id}`).send({ content: "Bonjour" });
    const conv = await prisma.conversation.findUniqueOrThrow({ where: { relationId: relation.id } });
    const admin = await loginAs(await createUser("ADMIN"));

    const parConv = await admin.get(`/api/admin/messages/conversations/${conv.id}`);
    const parRelation = await admin.get(`/api/admin/messages/conversations/${relation.id}`);

    for (const res of [parConv, parRelation]) {
      expect(res.status).toBe(200);
      expect(res.body.conversation.id).toBe(conv.id);
      expect(res.body.messages).toHaveLength(1);
      expect(res.body.conversation.relation.senior.id).toBe(senior.id);
      expect(res.body.conversation.relation.junior.id).toBe(junior.id);
      expect(res.body.conversation.relation.senior.password).toBeUndefined();
    }

    const liste = await admin.get("/api/admin/messages/conversations");
    expect(liste.status).toBe(200);
    expect(liste.body.map((c: any) => c.id)).toContain(conv.id);
  });

  it("conversation inconnue : 404", async () => {
    const admin = await loginAs(await createUser("ADMIN"));
    const res = await admin.get(`/api/admin/messages/conversations/inexistante`);
    expect(res.status).toBe(404);
  });

  it("un message supprime par l'admin disparait pour les membres et ne compte plus en non-lu", async () => {
    const { senior, junior, relation } = await paireActive();
    const s = await loginAs(senior);
    const envoi = await s
      .post(`/api/messages/conversations/${relation.id}`)
      .send({ content: "Message inapproprie" });
    const admin = await loginAs(await createUser("ADMIN"));

    const suppr = await admin.delete(`/api/admin/messages/${envoi.body.id}`);
    expect(suppr.status).toBe(200);
    expect(suppr.body.isDeleted).toBe(true);
    expect(suppr.body.deletedByAdmin).toBe(true);

    const j = await loginAs(junior);
    const vue = await j.get(`/api/messages/conversations/${relation.id}`);
    expect(vue.body.messages).toHaveLength(0);
    expect((await j.get("/api/messages/unread-count")).body.count).toBe(0);
  });

  it("supprimer un message inexistant : 404 (et non une erreur serveur)", async () => {
    const admin = await loginAs(await createUser("ADMIN"));
    expect((await admin.delete(`/api/admin/messages/inexistant`)).status).toBe(404);
  });

  it("un membre ne peut pas utiliser les routes de moderation", async () => {
    const { senior, relation } = await paireActive();
    const s = await loginAs(senior);
    const envoi = await s.post(`/api/messages/conversations/${relation.id}`).send({ content: "Mien" });

    expect((await s.delete(`/api/admin/messages/${envoi.body.id}`)).status).toBe(403);
    expect((await s.get(`/api/admin/messages/conversations/${relation.id}`)).status).toBe(403);
    const msg = await prisma.message.findUniqueOrThrow({ where: { id: envoi.body.id } });
    expect(msg.isDeleted).toBe(false);
  });
});

describe("Souscription aux notifications push", () => {
  it("enregistre une souscription valide", async () => {
    const senior = await createUser("SENIOR");
    const agent = await loginAs(senior);

    const res = await agent.post("/api/push/subscribe").send({
      endpoint: "https://push.example.test/abc",
      keys: { p256dh: "cle", auth: "secret" },
    });

    expect(res.status).toBe(200);
    const sub = await prisma.pushSubscription.findFirst({ where: { userId: senior.id } });
    expect(sub?.endpoint).toBe("https://push.example.test/abc");
  });

  it.each([
    ["sans endpoint", { keys: { p256dh: "a", auth: "b" } }],
    ["sans cles", { endpoint: "https://push.example.test/x" }],
    ["sans auth", { endpoint: "https://push.example.test/x", keys: { p256dh: "a" } }],
  ])("refuse une souscription %s (400)", async (_nom, corps) => {
    const agent = await loginAs(await createUser("SENIOR"));
    const res = await agent.post("/api/push/subscribe").send(corps);
    expect(res.status).toBe(400);
    expect(await prisma.pushSubscription.count()).toBe(0);
  });

  it("anonyme : 401", async () => {
    const anon = await anonymousAgent();
    const res = await anon.post("/api/push/subscribe").send({
      endpoint: "https://push.example.test/abc",
      keys: { p256dh: "cle", auth: "secret" },
    });
    expect(res.status).toBe(401);
  });

  it("la cle publique VAPID est accessible sans connexion", async () => {
    const anon = await anonymousAgent();
    const res = await anon.get("/api/push/vapid-key");
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty("key");
  });
});
