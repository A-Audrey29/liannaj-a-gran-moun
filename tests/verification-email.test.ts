/**
 * E-mails envoyés à la personne qui s'inscrit, et confirmation de son adresse
 * (2026-11-30, non bloquante).
 *
 *  - à l'inscription, le sénior / jeune reçoit son propre e-mail (inscription
 *    reçue + lien « Confirmer mon adresse »), en plus de celui du valideur ;
 *  - à la validation (aidant, prof, admin), il reçoit « Votre compte est ouvert » ;
 *  - le lien est signé : falsifié, expiré ou visant une ancienne adresse, il
 *    ne confirme rien ;
 *  - aidant et prof créés depuis le lien de validation : adresse déjà prouvée ;
 *  - un compte non confirmé peut toujours se connecter.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import crypto from "node:crypto";

vi.mock("../server/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue(null),
}));

import { resetDatabase, createUser, anonymousAgent, loginAs, MOT_DE_PASSE_TEST } from "./helpers";
import { prisma } from "../server/prisma";
import { sendEmail } from "../server/lib/email";
import {
  createEmailVerificationToken,
  readEmailVerificationToken,
  EMAIL_VERIFICATION_TTL_MS,
} from "../server/lib/email-verification";

const envois = () => vi.mocked(sendEmail).mock.calls.map((c) => c[0]);

/** Token in the link of the confirmation e-mail sent to `to`. */
function tokenDuMail(to: string): string {
  const mail = envois().find((m) => m.to === to && m.htmlContent.includes("/confirmer-email?token="));
  if (!mail) throw new Error(`Aucun e-mail de confirmation pour ${to}`);
  const match = mail.htmlContent.match(/\/confirmer-email\?token=([^"&]+)/);
  return decodeURIComponent(match![1]);
}

beforeEach(async () => {
  await resetDatabase();
  vi.mocked(sendEmail).mockReset().mockResolvedValue(null);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterAll(async () => {
  vi.restoreAllMocks();
  await prisma.$disconnect();
});

describe("jeton signé", () => {
  it("se relit tel quel", () => {
    const check = readEmailVerificationToken(createEmailVerificationToken("u1", " Lucienne@Test.local "));
    expect(check).toEqual({ ok: true, userId: "u1", email: "lucienne@test.local" });
  });

  it("refuse un jeton modifié, tronqué ou expiré", () => {
    const token = createEmailVerificationToken("u1", "a@test.local");
    const [payload, sig] = token.split(".");
    const autre = Buffer.from(JSON.stringify({ u: "u2", e: "a@test.local", x: Date.now() + 1e9 })).toString("base64url");
    expect(readEmailVerificationToken(`${autre}.${sig}`)).toEqual({ ok: false, reason: "invalid" });
    expect(readEmailVerificationToken(payload)).toEqual({ ok: false, reason: "invalid" });
    expect(readEmailVerificationToken(`${token}.x`)).toEqual({ ok: false, reason: "invalid" });
    expect(readEmailVerificationToken("")).toEqual({ ok: false, reason: "invalid" });
    const vieux = createEmailVerificationToken("u1", "a@test.local", Date.now() - EMAIL_VERIFICATION_TTL_MS - 1000);
    expect(readEmailVerificationToken(vieux)).toEqual({ ok: false, reason: "expired" });
  });
});

describe("POST /api/auth/register : e-mail à la personne inscrite", () => {
  const inscription = {
    email: "lucienne@test.local",
    password: "secret123",
    firstName: "Lucienne",
    lastName: "Test",
    role: "SENIOR",
    trustedPersonName: "Marie Proche",
    trustedPersonEmail: "marie@test.local",
    validatorEmail: "marie@test.local",
    acceptTerms: true,
  };

  it("envoie un e-mail au valideur ET au sénior, avec un lien de confirmation", async () => {
    const res = await (await anonymousAgent()).post("/api/auth/register").send(inscription);
    expect(res.status).toBe(201);
    expect(envois().map((m) => m.to).sort()).toEqual(["lucienne@test.local", "marie@test.local"]);
    const token = tokenDuMail("lucienne@test.local");
    const user = await prisma.user.findUniqueOrThrow({ where: { email: "lucienne@test.local" } });
    expect(readEmailVerificationToken(token)).toMatchObject({ ok: true, userId: user.id });
    expect(user.emailVerifiedAt).toBeNull();
  });

  it("l'inscription reste réussie si l'e-mail au sénior échoue", async () => {
    vi.mocked(sendEmail).mockImplementation(async ({ to }) => {
      if (to === "lucienne@test.local") throw new Error("Brevo error (500)");
      return null;
    });
    const res = await (await anonymousAgent()).post("/api/auth/register").send(inscription);
    expect(res.status).toBe(201);
    expect(res.body.emailSent).toBe(true);
  });
});

describe("POST /api/auth/verify-email", () => {
  it("confirme l'adresse, même compte encore en attente, et reste idempotent", async () => {
    const senior = await createUser("SENIOR", { status: "PENDING_VALIDATION" });
    const token = createEmailVerificationToken(senior.id, senior.email);
    const agent = await anonymousAgent();

    const res = await agent.post("/api/auth/verify-email").send({ token });
    expect(res.status).toBe(200);
    expect(res.body.accountActive).toBe(false);
    const premiere = (await prisma.user.findUniqueOrThrow({ where: { id: senior.id } })).emailVerifiedAt;
    expect(premiere).toBeInstanceOf(Date);

    expect((await agent.post("/api/auth/verify-email").send({ token })).status).toBe(200);
    const seconde = (await prisma.user.findUniqueOrThrow({ where: { id: senior.id } })).emailVerifiedAt;
    expect(seconde).toEqual(premiere);
  });

  it("refuse un lien qui vise une autre adresse que celle du compte", async () => {
    const senior = await createUser("SENIOR");
    const token = createEmailVerificationToken(senior.id, "ancienne@test.local");
    const res = await (await anonymousAgent()).post("/api/auth/verify-email").send({ token });
    expect(res.status).toBe(400);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: senior.id } })).emailVerifiedAt).toBeNull();
  });

  it("refuse un lien falsifié, expiré ou absent", async () => {
    const senior = await createUser("SENIOR");
    const agent = await anonymousAgent();
    const bon = createEmailVerificationToken(senior.id, senior.email);
    expect((await agent.post("/api/auth/verify-email").send({ token: bon.slice(0, -2) + "xx" })).status).toBe(400);
    const vieux = createEmailVerificationToken(senior.id, senior.email, Date.now() - EMAIL_VERIFICATION_TTL_MS - 1000);
    const expire = await agent.post("/api/auth/verify-email").send({ token: vieux });
    expect(expire.status).toBe(400);
    expect(expire.body.reason).toBe("expired");
    expect((await agent.post("/api/auth/verify-email").send({})).status).toBe(400);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: senior.id } })).emailVerifiedAt).toBeNull();
  });
});

describe("POST /api/auth/verify-email/resend et connexion", () => {
  it("un compte non confirmé se connecte quand même (non bloquant) et voit son état", async () => {
    const junior = await createUser("JUNIOR");
    const agent = await loginAs(junior);
    const me = await agent.get("/api/auth/me");
    expect(me.body.user.emailVerifiedAt).toBeNull();
  });

  it("envoie un nouveau lien à l'adresse du compte connecté", async () => {
    const junior = await createUser("JUNIOR");
    const agent = await loginAs(junior);
    const res = await agent.post("/api/auth/verify-email/resend");
    expect(res.status).toBe(200);
    expect(envois().map((m) => m.to)).toEqual([junior.email]);
    expect(readEmailVerificationToken(tokenDuMail(junior.email))).toMatchObject({ ok: true, userId: junior.id });
  });

  it("n'envoie rien si l'adresse est déjà confirmée, ni sans connexion", async () => {
    const junior = await createUser("JUNIOR", { emailVerifiedAt: new Date() });
    const res = await (await loginAs(junior)).post("/api/auth/verify-email/resend");
    expect(res.body.alreadyVerified).toBe(true);
    expect((await (await anonymousAgent()).post("/api/auth/verify-email/resend")).status).toBe(401);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("signale un envoi raté au lieu de dire « envoyé »", async () => {
    const junior = await createUser("JUNIOR");
    vi.mocked(sendEmail).mockRejectedValue(new Error("Brevo error (401)"));
    const res = await (await loginAs(junior)).post("/api/auth/verify-email/resend");
    expect(res.status).toBe(502);
  });
});

describe("« Votre compte est ouvert » à la validation", () => {
  async function enAttente(role: "SENIOR" | "JUNIOR", validatorEmail: string) {
    const token = crypto.randomUUID();
    const user = await createUser(role, {
      status: "PENDING_VALIDATION",
      validationToken: token,
      validationExpiry: new Date(Date.now() + 60 * 60 * 1000),
      validatorEmail,
    });
    return { user, token };
  }
  const ouvert = (to: string) => envois().filter((m) => m.to === to && m.subject.includes("Votre compte est ouvert"));

  it("sénior validé par son aidant, qui crée son espace : adresse de l'aidant déjà prouvée", async () => {
    const { user, token } = await enAttente("SENIOR", "aidant@test.local");
    const res = await (await anonymousAgent())
      .post("/api/validate")
      .send({ token, aidant: { firstName: "Marie", lastName: "Proche", password: MOT_DE_PASSE_TEST } });
    expect(res.status).toBe(200);
    expect(ouvert(user.email)).toHaveLength(1);
    const aidant = await prisma.user.findUniqueOrThrow({ where: { email: "aidant@test.local" } });
    expect(aidant.emailVerifiedAt).toBeInstanceOf(Date);
  });

  it("sénior validé sans espace aidant", async () => {
    const { user, token } = await enAttente("SENIOR", "aidant@test.local");
    expect((await (await anonymousAgent()).post("/api/validate").send({ token })).status).toBe(200);
    expect(ouvert(user.email)).toHaveLength(1);
  });

  it("jeune validé par un prof qui crée son espace : adresse du prof déjà prouvée", async () => {
    const { user, token } = await enAttente("JUNIOR", "prof@ecole.test");
    const res = await (await anonymousAgent())
      .post("/api/validate")
      .send({ token, teacher: { firstName: "Paul", lastName: "Martin", password: MOT_DE_PASSE_TEST } });
    expect(res.status).toBe(200);
    expect(ouvert(user.email)).toHaveLength(1);
    const prof = await prisma.user.findUniqueOrThrow({ where: { email: "prof@ecole.test" } });
    expect(prof.emailVerifiedAt).toBeInstanceOf(Date);
  });

  it("validé par l'admin", async () => {
    const admin = await createUser("ADMIN");
    const { user } = await enAttente("JUNIOR", "prof@ecole.test");
    const res = await (await loginAs(admin)).patch(`/api/admin/users/${user.id}/validate`);
    expect(res.status).toBe(200);
    expect(ouvert(user.email)).toHaveLength(1);
  });

  it("aucun e-mail « ouvert » quand le lien est refusé", async () => {
    const { user, token } = await enAttente("JUNIOR", "prof@ecole.test");
    await (await anonymousAgent()).post("/api/validate/refuse").send({ token });
    expect(ouvert(user.email)).toHaveLength(0);
  });
});

describe("visibilité", () => {
  it("l'admin voit l'état de confirmation dans la liste des comptes", async () => {
    const admin = await createUser("ADMIN");
    const junior = await createUser("JUNIOR");
    const res = await (await loginAs(admin)).get("/api/admin/users");
    const ligne = res.body.find((u: any) => u.id === junior.id);
    expect(ligne).toHaveProperty("emailVerifiedAt", null);
  });
});
