/**
 * Dépôt des pièces des jeunes dans Google Drive.
 *
 * fetch est remplacé par un faux Google en mémoire (jeton OAuth, création de
 * dossier, envoi avec reprise, vérification d'accès) : toute la chaîne est
 * exercée, sans réseau ni vrai compte. Les variables GOOGLE_DRIVE_* factices
 * sont posées dans tests/setup.ts.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import sharp from "sharp";

vi.mock("../server/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue(null),
}));

import { sendEmail } from "../server/lib/email";
import { prisma } from "../server/prisma";
import { storage } from "../server/storage";
import { env } from "../server/env";
import { resetDriveTokenCache } from "../server/lib/google-drive";
import { runDriveHealthCheck, resetDriveHealthState } from "../server/lib/junior-documents";
import { resetDatabase, createUser, loginAs, anonymousAgent } from "./helpers";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";

type FakeFile = { id: string; name: string; parent: string; mimeType: string; data: Buffer };

const google = {
  folders: [] as { id: string; name: string; parent: string; trashed?: boolean }[],
  files: [] as FakeFile[],
  pendingUploads: new Map<string, { name: string; parent: string }>(),
  tokenCalls: 0,
  revoked: false,
  down: false,
  canAddChildren: true,
  /** Adresse d'envoi renvoyée par Google (pour tester qu'on la vérifie). */
  sessionHost: UPLOAD,
  counter: 0,
  unauthenticatedApiCalls: 0,
  /** Lenteur de Google à créer un dossier : élargit la fenêtre de course. */
  folderDelayMs: 0,
  /** Jetons d'accès que Google refuse (401), ou tous. */
  rejectedTokens: new Set<string>(),
  rejectAllTokens: false,
  /** Le prochain envoi du fichier (PUT) échoue. */
  failNextPut: false,
  /** Réponse de jeton sans expires_in. */
  badTokenResponse: false,
};

function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", ...headers } });
}

const fakeFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  const method = init?.method ?? "GET";
  const headers = (init?.headers ?? {}) as Record<string, string>;

  if (url === TOKEN_URL) {
    google.tokenCalls++;
    if (google.revoked) return json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, 400);
    if (google.badTokenResponse) return json({ access_token: "sans-duree" });
    return json({ access_token: `jeton-acces-${google.tokenCalls}`, expires_in: 3599, token_type: "Bearer" });
  }

  if (google.down) return json({ error: { code: 500, message: "Backend Error" } }, 500);

  // L'adresse d'envoi porte sa propre autorisation : pas de jeton attendu.
  if (method === "PUT" && url.startsWith(`${UPLOAD}/files?uploadType=resumable&upload_id=`)) {
    const uploadId = new URL(url).searchParams.get("upload_id")!;
    const pending = google.pendingUploads.get(uploadId);
    if (!pending) return json({ error: "unknown upload" }, 404);
    if (google.failNextPut) {
      google.failNextPut = false;
      return json({ error: { code: 503, message: "Service Unavailable" } }, 503);
    }
    const id = `fichier-${++google.counter}`;
    google.files.push({ id, ...pending, mimeType: headers["Content-Type"], data: Buffer.from(init!.body as Uint8Array) });
    return json({ id }, 200);
  }

  const token = headers.Authorization?.replace(/^Bearer /, "") ?? "";
  if (!token.startsWith("jeton-acces-") || google.rejectAllTokens || google.rejectedTokens.has(token)) {
    google.unauthenticatedApiCalls++;
    return json({ error: { code: 401 } }, 401);
  }

  if (method === "POST" && url.startsWith(`${API}/files?`)) {
    const body = JSON.parse(String(init!.body));
    expect(url).toContain("supportsAllDrives=true");
    expect(body.mimeType).toBe("application/vnd.google-apps.folder");
    if (google.folderDelayMs) await new Promise((r) => setTimeout(r, google.folderDelayMs));
    const id = `dossier-${++google.counter}`;
    google.folders.push({ id, name: body.name, parent: body.parents[0] });
    return json({ id });
  }

  if (method === "POST" && url.startsWith(`${UPLOAD}/files?uploadType=resumable`)) {
    expect(url).toContain("supportsAllDrives=true");
    const body = JSON.parse(String(init!.body));
    const uploadId = `envoi-${++google.counter}`;
    google.pendingUploads.set(uploadId, { name: body.name, parent: body.parents[0] });
    const location = `${google.sessionHost}/files?uploadType=resumable&upload_id=${uploadId}`;
    return new Response(null, { status: 200, headers: { Location: location } });
  }

  // État d'un dossier de jeune (existe ? à la corbeille ?).
  if (method === "GET" && url.startsWith(`${API}/files/dossier-`)) {
    const id = url.slice(`${API}/files/`.length).split("?")[0];
    const folder = google.folders.find((f) => f.id === id);
    if (!folder) return json({ error: { code: 404, message: `File not found: ${id}` } }, 404);
    return json({ id, trashed: folder.trashed === true, capabilities: { canAddChildren: folder.trashed !== true } });
  }

  if (method === "GET" && url.startsWith(`${API}/files/racine-test?`)) {
    return json({ id: "racine-test", capabilities: { canAddChildren: google.canAddChildren } });
  }

  throw new Error(`fetch inattendu dans les tests : ${method} ${url}`);
});

const YEAR_MS = 365.25 * 24 * 60 * 60 * 1000;
const mineur = () => ({ birthDate: new Date(Date.now() - 16 * YEAR_MS) });
const majeur = () => ({ birthDate: new Date(Date.now() - 20 * YEAR_MS) });

let png: Buffer;
const PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n");

async function deposer(agent: Awaited<ReturnType<typeof loginAs>>, type: string, data: Buffer, filename: string) {
  return agent.post("/api/documents").field("type", type).attach("file", data, filename);
}

beforeEach(async () => {
  await resetDatabase();
  Object.assign(google, {
    folders: [],
    files: [],
    pendingUploads: new Map(),
    tokenCalls: 0,
    revoked: false,
    down: false,
    canAddChildren: true,
    sessionHost: UPLOAD,
    counter: 0,
    unauthenticatedApiCalls: 0,
    folderDelayMs: 0,
    rejectedTokens: new Set<string>(),
    rejectAllTokens: false,
    failNextPut: false,
    badTokenResponse: false,
  });
  resetDriveTokenCache();
  resetDriveHealthState();
  fakeFetch.mockClear();
  vi.stubGlobal("fetch", fakeFetch);
  vi.mocked(sendEmail).mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
  png ??= await sharp({ create: { width: 40, height: 30, channels: 3, background: "#ffffff" } })
    .withMetadata({ exif: { IFD0: { Copyright: "secret-exif" } } })
    .png()
    .toBuffer();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Les avis aux admins partent sans retarder la réponse : on les attend. */
const notificationsOf = (userId: string) => prisma.notification.findMany({ where: { userId } });

describe("liste des pièces du jeune", () => {
  it("un mineur doit fournir l'autorisation parentale, un majeur non", async () => {
    const jeune = await createUser("JUNIOR", mineur());
    const res = await (await loginAs(jeune)).get("/api/documents");
    expect(res.status).toBe(200);
    expect(res.body.available).toBe(true);
    expect(res.body.items.map((i: any) => i.type)).toContain("AUTORISATION_PARENTALE");
    expect(res.body.items.every((i: any) => i.latest === null)).toBe(true);

    const adulte = await createUser("JUNIOR", majeur());
    const res2 = await (await loginAs(adulte)).get("/api/documents");
    expect(res2.body.items.map((i: any) => i.type)).not.toContain("AUTORISATION_PARENTALE");
  });

  it("réservé aux jeunes connectés", async () => {
    expect((await (await anonymousAgent()).get("/api/documents")).status).toBe(401);
    const senior = await createUser("SENIOR");
    const agent = await loginAs(senior);
    expect((await agent.get("/api/documents")).status).toBe(403);
    expect((await deposer(agent, "IDENTITE", png, "id.png")).status).toBe(403);
    expect(google.files).toHaveLength(0);
  });
});

describe("dépôt d'une pièce", () => {
  it("crée le dossier du jeune au premier dépôt, ré-encode la photo et prévient les admins", async () => {
    const admin = await createUser("ADMIN");
    const jeune = await createUser("JUNIOR", { firstName: "Léa", lastName: "Dupont", ...majeur() });
    const agent = await loginAs(jeune);

    const res = await deposer(agent, "IDENTITE", png, "IMG_4032.png");
    expect(res.status).toBe(201);
    const item = res.body.items.find((i: any) => i.type === "IDENTITE");
    expect(item.latest.status).toBe("RECEIVED");

    // Un dossier au nom du jeune, dans le Drive des pièces.
    expect(google.folders).toHaveLength(1);
    expect(google.folders[0].parent).toBe("racine-test");
    expect(google.folders[0].name).toBe(`DUPONT Léa — ${jeune.id.slice(-6)}`);

    // Le fichier : dans ce dossier, renommé, ré-encodé en JPEG sans métadonnées.
    expect(google.files).toHaveLength(1);
    const f = google.files[0];
    expect(f.parent).toBe(google.folders[0].id);
    expect(f.name).toMatch(/^Pièce d'identité — \d{4}-\d{2}-\d{2}\.jpg$/);
    expect(f.mimeType).toBe("image/jpeg");
    expect((await sharp(f.data).metadata()).format).toBe("jpeg");
    expect(f.data.includes(Buffer.from("secret-exif"))).toBe(false);

    // La trace en base, sans le fichier.
    const doc = await prisma.juniorDocument.findFirstOrThrow({ where: { userId: jeune.id } });
    expect(doc.driveFileId).toBe(f.id);
    expect(doc.status).toBe("RECEIVED");

    // Les admins (dont la RH) sont prévenus, par notification et e-mail.
    await vi.waitFor(async () => expect(await notificationsOf(admin.id)).toHaveLength(1));
    const [notif] = await notificationsOf(admin.id);
    expect(notif.message).toContain("Léa Dupont");
    expect(notif.link).toBe("/admin?tab=pieces");
    expect(vi.mocked(sendEmail).mock.calls.map((c) => c[0].to)).toEqual([admin.email]);
  });

  it("le jeune ne reçoit jamais les identifiants Drive", async () => {
    const jeune = await createUser("JUNIOR", majeur());
    const agent = await loginAs(jeune);
    const res = await deposer(agent, "IDENTITE", png, "id.png");
    const liste = await agent.get("/api/documents");
    for (const body of [res.body, liste.body]) {
      const text = JSON.stringify(body);
      expect(text).not.toContain("fichier-");
      expect(text).not.toContain("dossier-");
      expect(text).not.toContain("drive.google.com");
    }
  });

  it("transmet un PDF tel quel et réutilise le dossier existant", async () => {
    const jeune = await createUser("JUNIOR", majeur());
    const agent = await loginAs(jeune);
    expect((await deposer(agent, "IDENTITE", png, "id.png")).status).toBe(201);
    expect((await deposer(agent, "ASSURANCE_RC", PDF, "assurance.pdf")).status).toBe(201);

    expect(google.folders).toHaveLength(1);
    expect(google.files).toHaveLength(2);
    const pdf = google.files[1];
    expect(pdf.parent).toBe(google.folders[0].id);
    expect(pdf.mimeType).toBe("application/pdf");
    expect(pdf.data.equals(PDF)).toBe(true);
    // Un seul jeton d'accès pour les deux dépôts (gardé en mémoire 1 h).
    expect(google.tokenCalls).toBe(1);
  });

  it("deux dépôts simultanés ne créent qu'un dossier", async () => {
    const jeune = await createUser("JUNIOR", majeur());
    const agent = await loginAs(jeune);
    google.folderDelayMs = 300;
    const [a, b] = await Promise.all([
      deposer(agent, "IDENTITE", png, "a.png"),
      deposer(agent, "CERTIFICAT_SCOLARITE", png, "b.png"),
    ]);
    expect([a.status, b.status]).toEqual([201, 201]);
    expect(google.folders).toHaveLength(1);
    expect(await prisma.juniorDocumentFolder.count()).toBe(1);
  });

  it("refuse un faux fichier, sur son contenu et pas sur son nom", async () => {
    const jeune = await createUser("JUNIOR", majeur());
    const agent = await loginAs(jeune);
    const res = await deposer(agent, "IDENTITE", Buffer.from("<html><script>alert(1)</script></html>"), "carte.pdf");
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/Format non accepté/);
    expect(google.folders).toHaveLength(0);
    expect(google.files).toHaveLength(0);
  });

  it("refuse une pièce non demandée (autorisation parentale d'un majeur, type inconnu)", async () => {
    const jeune = await createUser("JUNIOR", majeur());
    const agent = await loginAs(jeune);
    expect((await deposer(agent, "AUTORISATION_PARENTALE", PDF, "a.pdf")).status).toBe(400);
    expect((await deposer(agent, "INCONNU", PDF, "a.pdf")).status).toBe(400);
    expect((await agent.post("/api/documents").field("type", "IDENTITE")).status).toBe(400);
    expect(google.files).toHaveLength(0);
  });

  it("refuse un fichier de plus de 10 Mo", async () => {
    const jeune = await createUser("JUNIOR", majeur());
    const agent = await loginAs(jeune);
    const gros = Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024)]);
    const res = await deposer(agent, "IDENTITE", gros, "gros.pdf");
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/trop lourd/);
    expect(google.files).toHaveLength(0);
  });

  it("Drive en panne : 503, rien en base, aucune copie gardée", async () => {
    const jeune = await createUser("JUNIOR", majeur());
    const agent = await loginAs(jeune);
    google.down = true;
    const res = await deposer(agent, "IDENTITE", png, "id.png");
    expect(res.status).toBe(503);
    expect(res.body.message).toMatch(/Réessayez/);
    expect(await prisma.juniorDocument.count()).toBe(0);
    expect(await prisma.juniorDocumentFolder.count()).toBe(0);
  });

  it("n'envoie pas la pièce si Google renvoie une adresse d'envoi hors de Google", async () => {
    const jeune = await createUser("JUNIOR", majeur());
    const agent = await loginAs(jeune);
    google.sessionHost = "https://attaquant.example/upload/drive/v3";
    const res = await deposer(agent, "IDENTITE", png, "id.png");
    expect(res.status).toBe(503);
    expect(fakeFetch.mock.calls.some(([u]) => String(u).startsWith("https://attaquant.example"))).toBe(false);
    expect(await prisma.juniorDocument.count()).toBe(0);
  });

  it("dépôt fermé tant que Google Drive n'est pas configuré", async () => {
    const jeune = await createUser("JUNIOR", majeur());
    const agent = await loginAs(jeune);
    const saved = env.GOOGLE_DRIVE_REFRESH_TOKEN;
    env.GOOGLE_DRIVE_REFRESH_TOKEN = undefined;
    try {
      expect((await agent.get("/api/documents")).body.available).toBe(false);
      expect((await deposer(agent, "IDENTITE", png, "id.png")).status).toBe(503);
    } finally {
      env.GOOGLE_DRIVE_REFRESH_TOKEN = saved;
    }
    expect(fakeFetch).not.toHaveBeenCalled();
  });
});

describe("vérification par un admin", () => {
  async function jeuneAvecPiece() {
    const admin = await createUser("ADMIN");
    const jeune = await createUser("JUNIOR", { firstName: "Kévin", lastName: "Martin", ...majeur() });
    const agentJeune = await loginAs(jeune);
    await deposer(agentJeune, "IDENTITE", png, "id.png");
    const doc = await prisma.juniorDocument.findFirstOrThrow({ where: { userId: jeune.id } });
    return { admin, jeune, agentJeune, agentAdmin: await loginAs(admin), doc };
  }

  it("l'onglet admin liste le jeune, sa pièce et le lien vers son dossier", async () => {
    const { agentAdmin, jeune } = await jeuneAvecPiece();
    const res = await agentAdmin.get("/api/admin/documents");
    expect(res.status).toBe(200);
    expect(res.body.juniors).toHaveLength(1);
    const j = res.body.juniors[0];
    expect(j.userId).toBe(jeune.id);
    expect(j.folderUrl).toBe(`https://drive.google.com/drive/folders/${google.folders[0].id}`);
    expect(j.documents[0]).toMatchObject({ type: "IDENTITE", label: "Pièce d'identité", status: "RECEIVED" });
    expect(JSON.stringify(res.body)).not.toContain("driveFileId");
    expect((await agentAdmin.get("/api/admin/documents/count")).body.count).toBe(1);
  });

  it("vérifiée : le jeune le voit, le compteur tombe à 0", async () => {
    const { agentAdmin, agentJeune, doc, admin } = await jeuneAvecPiece();
    const res = await agentAdmin.post(`/api/admin/documents/${doc.id}/review`).send({ status: "VERIFIED" });
    expect(res.status).toBe(200);
    const saved = await prisma.juniorDocument.findUniqueOrThrow({ where: { id: doc.id } });
    expect(saved).toMatchObject({ status: "VERIFIED", reviewedById: admin.id });
    const mine = (await agentJeune.get("/api/documents")).body.items.find((i: any) => i.type === "IDENTITE");
    expect(mine.latest.status).toBe("VERIFIED");
    expect((await agentAdmin.get("/api/admin/documents/count")).body.count).toBe(0);
  });

  it("à redéposer : motif obligatoire, montré au jeune", async () => {
    const { agentAdmin, agentJeune, doc } = await jeuneAvecPiece();
    expect((await agentAdmin.post(`/api/admin/documents/${doc.id}/review`).send({ status: "REJECTED" })).status).toBe(400);
    expect(
      (await agentAdmin.post(`/api/admin/documents/${doc.id}/review`).send({ status: "REJECTED", reason: " " })).status
    ).toBe(400);
    const ok = await agentAdmin
      .post(`/api/admin/documents/${doc.id}/review`)
      .send({ status: "REJECTED", reason: "Photo floue, le numéro est illisible." });
    expect(ok.status).toBe(200);
    const mine = (await agentJeune.get("/api/documents")).body.items.find((i: any) => i.type === "IDENTITE");
    expect(mine.latest).toMatchObject({ status: "REJECTED", rejectionReason: "Photo floue, le numéro est illisible." });

    // Le nouveau dépôt redevient la pièce affichée.
    await deposer(agentJeune, "IDENTITE", png, "id2.png");
    const after = (await agentJeune.get("/api/documents")).body.items.find((i: any) => i.type === "IDENTITE");
    expect(after.latest).toMatchObject({ status: "RECEIVED", rejectionReason: null });
  });

  it("routes admin interdites aux jeunes ; pièce inconnue : 404", async () => {
    const { agentJeune, agentAdmin, doc } = await jeuneAvecPiece();
    expect((await agentJeune.get("/api/admin/documents")).status).toBe(403);
    expect((await agentJeune.post(`/api/admin/documents/${doc.id}/review`).send({ status: "VERIFIED" })).status).toBe(403);
    expect((await agentAdmin.post(`/api/admin/documents/inconnu/review`).send({ status: "VERIFIED" })).status).toBe(404);
  });
});

describe("suppression du compte d'un jeune", () => {
  it("le dossier Drive reste, les admins doivent l'effacer à la main", async () => {
    const admin = await createUser("ADMIN");
    const jeune = await createUser("JUNIOR", { firstName: "Léa", lastName: "Dupont", ...majeur() });
    await deposer(await loginAs(jeune), "IDENTITE", png, "id.png");
    const agentAdmin = await loginAs(admin);

    expect((await agentAdmin.delete(`/api/admin/users/${jeune.id}`)).status).toBe(200);

    // Les traces de dépôt partent avec le compte ; le dossier reste, détaché.
    expect(await prisma.juniorDocument.count()).toBe(0);
    const folder = await prisma.juniorDocumentFolder.findFirstOrThrow();
    expect(folder.userId).toBeNull();

    const notif = await prisma.notification.findFirstOrThrow({
      where: { userId: admin.id, title: "Dossier de pièces à effacer" },
    });
    expect(notif.message).toContain(folder.folderName);

    const res = await agentAdmin.get("/api/admin/documents");
    expect(res.body.juniors).toHaveLength(0);
    expect(res.body.foldersToDelete).toEqual([
      expect.objectContaining({ id: folder.id, folderName: folder.folderName }),
    ]);

    // « C'est fait » : la ligne disparaît. Lyannaj n'a rien supprimé dans Drive.
    expect((await agentAdmin.delete(`/api/admin/document-folders/${folder.id}`)).status).toBe(204);
    expect(await prisma.juniorDocumentFolder.count()).toBe(0);
    expect(fakeFetch.mock.calls.some(([, init]) => init?.method === "DELETE" || init?.method === "PATCH")).toBe(false);
  });

  it("refuse d'oublier le dossier d'un compte encore actif", async () => {
    const admin = await createUser("ADMIN");
    const jeune = await createUser("JUNIOR", majeur());
    await deposer(await loginAs(jeune), "IDENTITE", png, "id.png");
    const folder = await prisma.juniorDocumentFolder.findFirstOrThrow();
    const res = await (await loginAs(admin)).delete(`/api/admin/document-folders/${folder.id}`);
    expect(res.status).toBe(404);
    expect(await prisma.juniorDocumentFolder.count()).toBe(1);
  });
});

describe("surveillance quotidienne de l'accès au Drive", () => {
  it("accès bon : rien à signaler", async () => {
    await createUser("ADMIN");
    expect(await runDriveHealthCheck()).toBe(true);
    expect(await prisma.notification.count()).toBe(0);
  });

  it("jeton révoqué : les admins sont prévenus une seule fois par panne", async () => {
    const admin = await createUser("ADMIN");
    google.revoked = true;
    expect(await runDriveHealthCheck()).toBe(false);
    expect(await runDriveHealthCheck()).toBe(false);
    const notifs = await prisma.notification.findMany({ where: { userId: admin.id } });
    expect(notifs).toHaveLength(1);
    expect(notifs[0].title).toBe("Dépôt des pièces en panne");
    expect(notifs[0].message).toMatch(/jeton/);

    // Rétabli : avis de reprise ; puis de nouveau en panne : nouvelle alerte.
    google.revoked = false;
    expect(await runDriveHealthCheck()).toBe(true);
    google.down = true;
    expect(await runDriveHealthCheck()).toBe(false);
    const titres = (await prisma.notification.findMany({ where: { userId: admin.id }, orderBy: { createdAt: "asc" } })).map(
      (n) => n.title
    );
    expect(titres).toEqual(["Dépôt des pièces en panne", "Dépôt des pièces rétabli", "Dépôt des pièces en panne"]);
  });

  it("compte retiré du Drive (plus le droit d'ajouter) : panne signalée", async () => {
    await createUser("ADMIN");
    google.canAddChildren = false;
    expect(await runDriveHealthCheck()).toBe(false);
    expect(await prisma.notification.count()).toBe(1);
  });
});

describe("robustesse face à Google et à la base", () => {
  it("jeton d'accès refusé (401) : renouvelé et rejoué une seule fois", async () => {
    const agent = await loginAs(await createUser("JUNIOR", majeur()));
    expect((await deposer(agent, "IDENTITE", PDF, "a.pdf")).status).toBe(201);
    google.rejectedTokens.add("jeton-acces-1");
    expect((await deposer(agent, "ASSURANCE_RC", PDF, "b.pdf")).status).toBe(201);
    expect(google.tokenCalls).toBe(2);

    // Refus persistant : 503 après un seul rejeu, pas de boucle.
    google.rejectAllTokens = true;
    const before = fakeFetch.mock.calls.length;
    expect((await deposer(agent, "CERTIFICAT_SCOLARITE", PDF, "c.pdf")).status).toBe(503);
    expect(fakeFetch.mock.calls.length - before).toBeLessThanOrEqual(4);
  });

  it("jeton d'accès expiré après une heure : redemandé", async () => {
    const agent = await loginAs(await createUser("JUNIOR", majeur()));
    vi.useFakeTimers({ toFake: ["Date"] });
    expect((await deposer(agent, "IDENTITE", PDF, "a.pdf")).status).toBe(201);
    vi.setSystemTime(Date.now() + 60 * 60 * 1000);
    expect((await deposer(agent, "ASSURANCE_RC", PDF, "b.pdf")).status).toBe(201);
    expect(google.tokenCalls).toBe(2);
  });

  it("réponse de jeton inattendue : 503, rien enregistré", async () => {
    const agent = await loginAs(await createUser("JUNIOR", majeur()));
    google.badTokenResponse = true;
    expect((await deposer(agent, "IDENTITE", PDF, "a.pdf")).status).toBe(503);
    expect(await prisma.juniorDocument.count()).toBe(0);
  });

  it("envoi interrompu après la création du dossier : le dossier est réutilisé", async () => {
    const agent = await loginAs(await createUser("JUNIOR", majeur()));
    google.failNextPut = true;
    expect((await deposer(agent, "IDENTITE", PDF, "a.pdf")).status).toBe(503);
    expect(await prisma.juniorDocumentFolder.count()).toBe(1);
    expect((await deposer(agent, "IDENTITE", PDF, "a.pdf")).status).toBe(201);
    expect(google.folders).toHaveLength(1);
  });

  it("base en échec après l'envoi : 500, fichier journalisé, aucun avis", async () => {
    const admin = await createUser("ADMIN");
    const agent = await loginAs(await createUser("JUNIOR", majeur()));
    vi.spyOn(prisma.juniorDocument, "create").mockRejectedValueOnce(new Error("base indisponible"));
    expect((await deposer(agent, "IDENTITE", PDF, "a.pdf")).status).toBe(500);
    expect(google.files).toHaveLength(1);
    expect(await prisma.juniorDocument.count()).toBe(0);
    expect(vi.mocked(console.error).mock.calls.some((c) => String(c[0]).includes(google.files[0].id))).toBe(true);
    expect(await notificationsOf(admin.id)).toHaveLength(0);
  });

  it("dossier créé dans Drive mais pas en base : journalisé pour être effacé", async () => {
    const agent = await loginAs(await createUser("JUNIOR", majeur()));
    vi.spyOn(prisma.juniorDocumentFolder, "create").mockRejectedValueOnce(new Error("base indisponible"));
    expect((await deposer(agent, "IDENTITE", PDF, "a.pdf")).status).toBe(500);
    expect(google.folders).toHaveLength(1);
    const logged = vi.mocked(console.error).mock.calls.map((c) => String(c[0]));
    expect(logged.some((l) => l.includes(google.folders[0].id) && l.includes("à effacer"))).toBe(true);
  });
});

describe("contrôle des fichiers", () => {
  it("photo tronquée : 400 « illisible », rien dans Drive", async () => {
    const agent = await loginAs(await createUser("JUNIOR", majeur()));
    const res = await deposer(agent, "IDENTITE", png.subarray(0, 60), "id.png");
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/illisible/);
    expect(google.files).toHaveLength(0);
  });

  it("accepte une photo JPEG", async () => {
    const agent = await loginAs(await createUser("JUNIOR", majeur()));
    const jpeg = await sharp({ create: { width: 30, height: 20, channels: 3, background: "#336699" } }).jpeg().toBuffer();
    expect((await deposer(agent, "IDENTITE", jpeg, "id.jpg")).status).toBe(201);
    expect(google.files[0].mimeType).toBe("image/jpeg");
  });

  it("image piégée (trop de pixels pour sa taille) : refusée sans être décodée", async () => {
    const agent = await loginAs(await createUser("JUNIOR", majeur()));
    // ~50,4 Mpx d'une seule couleur : quelques centaines de Ko compressés.
    const bombe = await sharp({ create: { width: 7100, height: 7100, channels: 3, background: "#000000" } })
      .png({ compressionLevel: 9 })
      .toBuffer();
    expect(bombe.length).toBeLessThan(10 * 1024 * 1024);
    const res = await deposer(agent, "IDENTITE", bombe, "id.png");
    expect(res.status).toBe(400);
    expect(google.files).toHaveLength(0);
  });

  it("champ de fichier inattendu : 400 « Fichier invalide », pas 500", async () => {
    const agent = await loginAs(await createUser("JUNIOR", majeur()));
    const res = await agent.post("/api/documents").field("type", "IDENTITE").attach("autre", PDF, "a.pdf");
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Fichier invalide.");
  });
});

describe("dépôt remplacé par un plus récent", () => {
  it("le badge ne compte que le dernier dépôt, l'ancien ne peut plus être tranché", async () => {
    const admin = await createUser("ADMIN");
    const agent = await loginAs(await createUser("JUNIOR", majeur()));
    await deposer(agent, "IDENTITE", PDF, "a.pdf");
    await deposer(agent, "IDENTITE", PDF, "b.pdf");
    const [recent, ancien] = await prisma.juniorDocument.findMany({ orderBy: { createdAt: "desc" } });
    const agentAdmin = await loginAs(admin);

    expect((await agentAdmin.get("/api/admin/documents/count")).body.count).toBe(1);
    const refus = await agentAdmin.post(`/api/admin/documents/${ancien.id}/review`).send({ status: "VERIFIED" });
    expect(refus.status).toBe(409);
    expect((await prisma.juniorDocument.findUniqueOrThrow({ where: { id: ancien.id } })).status).toBe("RECEIVED");

    expect((await agentAdmin.post(`/api/admin/documents/${recent.id}/review`).send({ status: "VERIFIED" })).status).toBe(200);
    expect((await agentAdmin.get("/api/admin/documents/count")).body.count).toBe(0);
  });
});

describe("validations et accès (compléments)", () => {
  it("motif trop long refusé ; vérifier après un refus efface le motif", async () => {
    const admin = await createUser("ADMIN");
    const agent = await loginAs(await createUser("JUNIOR", majeur()));
    await deposer(agent, "IDENTITE", PDF, "a.pdf");
    const doc = await prisma.juniorDocument.findFirstOrThrow();
    const agentAdmin = await loginAs(admin);
    const trop = "x".repeat(501);
    expect((await agentAdmin.post(`/api/admin/documents/${doc.id}/review`).send({ status: "REJECTED", reason: trop })).status).toBe(400);
    await agentAdmin.post(`/api/admin/documents/${doc.id}/review`).send({ status: "REJECTED", reason: "Floue." });
    await agentAdmin.post(`/api/admin/documents/${doc.id}/review`).send({ status: "VERIFIED" });
    const saved = await prisma.juniorDocument.findUniqueOrThrow({ where: { id: doc.id } });
    expect(saved).toMatchObject({ status: "VERIFIED", rejectionReason: null });
  });

  it("dossiers à effacer et compteur : interdits aux jeunes et aux anonymes", async () => {
    const jeune = await createUser("JUNIOR", majeur());
    const agentJeune = await loginAs(jeune);
    await deposer(agentJeune, "IDENTITE", PDF, "a.pdf");
    await prisma.juniorDocumentFolder.updateMany({ data: { userId: null } });
    const folder = await prisma.juniorDocumentFolder.findFirstOrThrow();
    const anonyme = await anonymousAgent();

    expect((await agentJeune.delete(`/api/admin/document-folders/${folder.id}`)).status).toBe(403);
    expect((await anonyme.delete(`/api/admin/document-folders/${folder.id}`)).status).toBe(401);
    expect((await agentJeune.get("/api/admin/documents/count")).status).toBe(403);
    expect((await anonyme.get("/api/admin/documents/count")).status).toBe(401);
    expect(await prisma.juniorDocumentFolder.count()).toBe(1);
  });

  it("suppression de compte en échec : aucun avis « dossier à effacer »", async () => {
    const admin = await createUser("ADMIN");
    const jeune = await createUser("JUNIOR", majeur());
    await deposer(await loginAs(jeune), "IDENTITE", PDF, "a.pdf");
    const agentAdmin = await loginAs(admin);
    await vi.waitFor(async () => expect(await notificationsOf(admin.id)).toHaveLength(1));

    vi.spyOn(storage, "deleteUser").mockRejectedValueOnce(new Error("base indisponible"));
    expect((await agentAdmin.delete(`/api/admin/users/${jeune.id}`)).status).toBe(500);
    const titres = (await notificationsOf(admin.id)).map((n) => n.title);
    expect(titres).not.toContain("Dossier de pièces à effacer");
  });
});

describe("corrections de la relecture du 2026-12-03", () => {
  it("pièce à redéposer : le jeune est prévenu (notification + e-mail, avec le motif)", async () => {
    const admin = await createUser("ADMIN");
    const jeune = await createUser("JUNIOR", majeur());
    await deposer(await loginAs(jeune), "IDENTITE", PDF, "a.pdf");
    const doc = await prisma.juniorDocument.findFirstOrThrow();
    vi.mocked(sendEmail).mockClear();

    await (await loginAs(admin))
      .post(`/api/admin/documents/${doc.id}/review`)
      .send({ status: "REJECTED", reason: "Photo floue." });

    await vi.waitFor(async () => expect(await notificationsOf(jeune.id)).toHaveLength(1));
    const [notif] = await notificationsOf(jeune.id);
    expect(notif).toMatchObject({ title: "Pièce à déposer à nouveau", link: "/mon-espace?tab=pieces" });
    expect(notif.message).toContain("Photo floue.");
    await vi.waitFor(() => expect(vi.mocked(sendEmail).mock.calls.map((c) => c[0].to)).toContain(jeune.email));
  });

  it("vérifiée : aucun avis au jeune", async () => {
    const admin = await createUser("ADMIN");
    const jeune = await createUser("JUNIOR", majeur());
    await deposer(await loginAs(jeune), "IDENTITE", PDF, "a.pdf");
    const doc = await prisma.juniorDocument.findFirstOrThrow();
    await (await loginAs(admin)).post(`/api/admin/documents/${doc.id}/review`).send({ status: "VERIFIED" });
    expect(await notificationsOf(jeune.id)).toHaveLength(0);
  });

  it("pièce vérifiée : le jeune ne peut pas la remplacer, la RH peut la redemander", async () => {
    const admin = await createUser("ADMIN");
    const agent = await loginAs(await createUser("JUNIOR", majeur()));
    await deposer(agent, "IDENTITE", PDF, "a.pdf");
    const doc = await prisma.juniorDocument.findFirstOrThrow();
    const agentAdmin = await loginAs(admin);
    await agentAdmin.post(`/api/admin/documents/${doc.id}/review`).send({ status: "VERIFIED" });

    const refus = await deposer(agent, "IDENTITE", PDF, "b.pdf");
    expect(refus.status).toBe(400);
    expect(refus.body.message).toMatch(/déjà vérifiée/);
    expect(google.files).toHaveLength(1);

    await agentAdmin.post(`/api/admin/documents/${doc.id}/review`).send({ status: "REJECTED", reason: "Carte expirée." });
    expect((await deposer(agent, "IDENTITE", PDF, "c.pdf")).status).toBe(201);
  });

  it.each([
    ["mis à la corbeille", (f: { trashed?: boolean }) => { f.trashed = true; }],
    ["effacé", (f: { id: string }) => { google.folders.splice(google.folders.findIndex((o) => o.id === f.id), 1); }],
  ])("dossier %s dans le Drive : recréé, le jeune peut déposer, la RH est prévenue", async (_cas, casser) => {
    const admin = await createUser("ADMIN");
    const agent = await loginAs(await createUser("JUNIOR", { firstName: "Léa", lastName: "Dupont", ...majeur() }));
    await deposer(agent, "IDENTITE", PDF, "a.pdf");
    const ancien = google.folders[0];
    casser(ancien as never);

    expect((await deposer(agent, "ASSURANCE_RC", PDF, "b.pdf")).status).toBe(201);
    const nouveau = google.folders.find((f) => f.id !== ancien.id && !f.trashed)!;
    expect(nouveau).toBeDefined();
    expect(google.files.at(-1)!.parent).toBe(nouveau.id);
    expect((await prisma.juniorDocumentFolder.findFirstOrThrow()).driveFolderId).toBe(nouveau.id);
    await vi.waitFor(async () =>
      expect((await notificationsOf(admin.id)).map((n) => n.title)).toContain("Dossier de pièces recréé")
    );
  });

  it("jeton révoqué pendant un dépôt : alerte immédiate, puis avis de reprise", async () => {
    const admin = await createUser("ADMIN");
    const agent = await loginAs(await createUser("JUNIOR", majeur()));
    google.revoked = true;
    expect((await deposer(agent, "IDENTITE", PDF, "a.pdf")).status).toBe(503);
    await vi.waitFor(async () =>
      expect((await notificationsOf(admin.id)).map((n) => n.title)).toContain("Dépôt des pièces en panne")
    );
    // Deuxième échec : pas de deuxième alerte.
    expect((await deposer(agent, "IDENTITE", PDF, "a.pdf")).status).toBe(503);

    google.revoked = false;
    expect((await deposer(agent, "IDENTITE", PDF, "a.pdf")).status).toBe(201);
    await vi.waitFor(async () =>
      expect((await notificationsOf(admin.id)).map((n) => n.title)).toContain("Dépôt des pièces rétabli")
    );
    const titres = (await notificationsOf(admin.id)).map((n) => n.title);
    expect(titres.filter((t) => t === "Dépôt des pièces en panne")).toHaveLength(1);
  });

  it("photo de profil piégée (trop de pixels) : refusée sans être décodée", async () => {
    const agent = await loginAs(await createUser("JUNIOR", majeur()));
    const bombe = await sharp({ create: { width: 7100, height: 7100, channels: 3, background: "#000000" } })
      .png({ compressionLevel: 9 })
      .toBuffer();
    const res = await agent.post("/api/auth/me/photo").attach("photo", bombe, "moi.png");
    expect(res.status).toBe(400);
  });
});

describe("pièces demandées par la paie (2026-12-09)", () => {
  const waive = (agent: Awaited<ReturnType<typeof loginAs>>, type: string, waived = true) =>
    agent.put(`/api/documents/waivers/${type}`).send({ waived });

  it("mineur : pièce d'identité et autorisation du responsable légal, avec le modèle ; majeur : ni l'une ni l'autre", async () => {
    const res = await (await loginAs(await createUser("JUNIOR", mineur()))).get("/api/documents");
    const types = res.body.items.map((i: any) => i.type);
    expect(types).toEqual(expect.arrayContaining(["IDENTITE", "CARTE_VITALE", "IDENTITE_RESPONSABLE", "AUTORISATION_PARENTALE"]));
    const autorisation = res.body.items.find((i: any) => i.type === "AUTORISATION_PARENTALE");
    expect(autorisation).toMatchObject({ optional: false, templateUrl: "/autorisation-parentale", waivedAt: null });
    expect(res.body.items.find((i: any) => i.type === "CARTE_VITALE").optional).toBe(true);

    const res2 = await (await loginAs(await createUser("JUNIOR", majeur()))).get("/api/documents");
    const types2 = res2.body.items.map((i: any) => i.type);
    expect(types2).not.toContain("IDENTITE_RESPONSABLE");
    expect(types2).not.toContain("AUTORISATION_PARENTALE");
  });

  it("« Je n'ai pas » une pièce facultative : visible du jeune et de la RH, un seul avis même en double clic", async () => {
    const admin = await createUser("ADMIN");
    const jeune = await createUser("JUNIOR", { firstName: "Léa", lastName: "Dupont", birthPlace: "Basse-Terre", ...majeur() });
    const agent = await loginAs(jeune);

    const [r1, r2] = await Promise.all([waive(agent, "CARTE_VITALE"), waive(agent, "CARTE_VITALE")]);
    expect([r1.status, r2.status]).toEqual([200, 200]);
    expect(r2.body.items.find((i: any) => i.type === "CARTE_VITALE").waivedAt).not.toBeNull();
    expect(await prisma.juniorPieceWaiver.count({ where: { userId: jeune.id } })).toBe(1);

    await vi.waitFor(async () => expect(await notificationsOf(admin.id)).toHaveLength(1));
    expect((await notificationsOf(admin.id))[0].message).toContain("Carte Vitale");

    const agentAdmin = await loginAs(admin);
    const adminRes = await agentAdmin.get("/api/admin/documents");
    expect(adminRes.body.juniors).toHaveLength(1);
    expect(adminRes.body.juniors[0]).toMatchObject({ userId: jeune.id, birthPlace: "Basse-Terre", documents: [] });
    expect(adminRes.body.juniors[0].waived).toEqual([
      expect.objectContaining({ type: "CARTE_VITALE", label: "Carte Vitale" }),
    ]);
    // Rien à vérifier pour la RH : le badge ne compte pas une pièce absente.
    expect((await agentAdmin.get("/api/admin/documents/count")).body.count).toBe(0);
  });

  it("le jeune peut décocher ; une pièce obligatoire ou non demandée ne peut pas être déclarée absente", async () => {
    const agent = await loginAs(await createUser("JUNIOR", majeur()));
    await waive(agent, "ASSURANCE_RC");
    const off = await waive(agent, "ASSURANCE_RC", false);
    expect(off.status).toBe(200);
    expect(off.body.items.find((i: any) => i.type === "ASSURANCE_RC").waivedAt).toBeNull();

    expect((await waive(agent, "IDENTITE")).status).toBe(400);
    expect((await waive(agent, "AUTORISATION_PARENTALE")).status).toBe(400); // majeur : pas demandée
    expect((await waive(agent, "INCONNUE")).status).toBe(400);
    expect((await agent.put("/api/documents/waivers/CARTE_VITALE").send({ waived: "oui" })).status).toBe(400);
    expect(await prisma.juniorPieceWaiver.count()).toBe(0);
  });

  it("pièce déjà déposée : impossible de la déclarer absente ; déposer efface la déclaration", async () => {
    const agent = await loginAs(await createUser("JUNIOR", majeur()));
    await waive(agent, "CARTE_VITALE");
    expect((await deposer(agent, "CARTE_VITALE", png, "vitale.png")).status).toBe(201);
    expect(await prisma.juniorPieceWaiver.count()).toBe(0);

    const res = await waive(agent, "CARTE_VITALE");
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/déjà déposé/);
  });

  it("compte d'un jeune validé : e-mail avec le bouton « Déposer mes pièces » + notification ; senior : rien de tout ça", async () => {
    const admin = await loginAs(await createUser("ADMIN"));
    const jeune = await createUser("JUNIOR", { status: "PENDING_VALIDATION", ...majeur() });
    const senior = await createUser("SENIOR", { status: "PENDING_VALIDATION" });
    expect((await admin.patch(`/api/admin/users/${jeune.id}/validate`)).status).toBe(200);
    expect((await admin.patch(`/api/admin/users/${senior.id}/validate`)).status).toBe(200);

    const mails = vi.mocked(sendEmail).mock.calls.map(([m]) => m as { to: string; htmlContent: string });
    const auJeune = mails.find((m) => m.to === jeune.email)!;
    expect(auJeune.htmlContent).toContain("/mon-espace?tab=pieces");
    expect(auJeune.htmlContent).toContain("D&eacute;poser mes pi&egrave;ces");
    expect(mails.find((m) => m.to === senior.email)!.htmlContent).not.toContain("tab=pieces");

    await vi.waitFor(async () =>
      expect((await notificationsOf(jeune.id)).map((n) => n.title)).toContain("Déposez vos pièces")
    );
    expect((await notificationsOf(senior.id)).map((n) => n.title)).not.toContain("Déposez vos pièces");
  });

  it("dernière pièce vérifiée : « dossier complet » au jeune (notification + e-mail) et à la RH, pas avant", async () => {
    const admin = await createUser("ADMIN");
    const agentAdmin = await loginAs(admin);
    const jeune = await createUser("JUNIOR", majeur());
    const agent = await loginAs(jeune);
    await waive(agent, "CERTIFICAT_SCOLARITE");
    await waive(agent, "ASSURANCE_RC");
    await deposer(agent, "IDENTITE", png, "id.png");
    await deposer(agent, "CARTE_VITALE", png, "vitale.png");
    const [d1, d2] = await prisma.juniorDocument.findMany({ where: { userId: jeune.id }, orderBy: { createdAt: "asc" } });

    await agentAdmin.post(`/api/admin/documents/${d1.id}/review`).send({ status: "VERIFIED" });
    await new Promise((r) => setTimeout(r, 100));
    expect((await notificationsOf(jeune.id)).map((n) => n.title)).not.toContain("Dossier complet");

    await agentAdmin.post(`/api/admin/documents/${d2.id}/review`).send({ status: "VERIFIED" });
    await vi.waitFor(async () => expect((await notificationsOf(jeune.id)).map((n) => n.title)).toContain("Dossier complet"));
    await vi.waitFor(async () => expect((await notificationsOf(admin.id)).map((n) => n.title)).toContain("Dossier complet"));
    expect(vi.mocked(sendEmail).mock.calls.some(([m]: any) => m.to === jeune.email && m.subject.includes("Dossier complet"))).toBe(true);

    const res = await agent.get("/api/documents");
    expect(res.body.items.every((i: any) => i.latest?.status === "VERIFIED" || i.waivedAt)).toBe(true);
  });

  it("réservé aux jeunes connectés", async () => {
    expect((await (await anonymousAgent()).put("/api/documents/waivers/CARTE_VITALE").send({ waived: true })).status).toBe(401);
    const senior = await loginAs(await createUser("SENIOR"));
    expect((await senior.put("/api/documents/waivers/CARTE_VITALE").send({ waived: true })).status).toBe(403);
  });
});
