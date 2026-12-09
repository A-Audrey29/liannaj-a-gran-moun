/**
 * Pièces justificatives des jeunes : dépôt, dossier Drive par jeune,
 * vérification par un admin (la RH), dossiers à effacer après suppression
 * d'un compte, surveillance quotidienne de l'accès au Drive.
 *
 * Règle centrale : le fichier ne fait que traverser le serveur (en mémoire),
 * il n'est jamais écrit en base ni sur disque. Seule sa trace reste ici.
 * Décision et alternatives écartées : docs/decisions.md.
 */
import { fileTypeFromBuffer } from "file-type";
import sharp from "sharp";
import { prisma } from "../prisma";
import { storage } from "../storage";
import type { JuniorDocumentStatus } from "../../generated/prisma/enums.ts";
import { sendEmail } from "./email";
import { getMeetingNoticeEmailHtml } from "./email-templates";
import { getBaseUrl } from "../env";
import { PLATFORM_NAME, ORGANIZATION_NAME } from "../../shared/branding";
import { gpDayISO } from "../../shared/dates";
import { estMineur } from "../../shared/mineurs";
import {
  piecesFor,
  dossierComplete,
  pieceById,
  type AdminPiecesResponse,
  type MyPiecesResponse,
  type PieceStatus,
} from "../../shared/pieces";
import {
  createDriveFolder,
  uploadDriveFile,
  checkDriveAccess,
  driveFolderUrl,
  driveFolderUsable,
  isDriveConfigured,
  DriveError,
} from "./google-drive";

// Le type partagé avec l'interface doit rester l'enum de la base : si l'un
// change sans l'autre, la compilation échoue ici (plus de conversion forcée).
type SameKeys<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const PIECE_STATUS_MATCHES_DB: SameKeys<PieceStatus, JuniorDocumentStatus> = true;
void PIECE_STATUS_MATCHES_DB;

/** Refus destiné au jeune (message affiché tel quel). */
export class PieceRejectedError extends Error {}

/** Côté le plus long d'une photo de pièce : assez pour lire un numéro de carte. */
const IMAGE_MAX_PX = 2400;
/**
 * Pixels au plus à décoder (50 Mpx couvre les photos de téléphone en 48 Mpx).
 * Sans cette borne, un PNG de quelques Mo d'une seule couleur peut décrire
 * 16 000 × 16 000 pixels, soit ~1 Go de mémoire au décodage : le serveur tombe.
 */
const IMAGE_MAX_INPUT_PIXELS = 50_000_000;

/**
 * Vérifie le contenu (pas le nom) et normalise.
 * - Photo : ré-encodée en JPEG, ce qui retire les métadonnées (dont la
 *   position GPS que les téléphones ajoutent) et tout contenu caché.
 * - PDF : transmis tel quel (pas de ré-encodage fiable côté serveur). La RH
 *   l'ouvre dans l'aperçu du Drive, sans le télécharger.
 */
async function normalizeFile(buffer: Buffer): Promise<{ data: Buffer; mimeType: string; ext: string }> {
  const type = await fileTypeFromBuffer(buffer);
  if (type?.mime === "application/pdf") return { data: buffer, mimeType: "application/pdf", ext: "pdf" };
  if (type?.mime !== "image/jpeg" && type?.mime !== "image/png") {
    throw new PieceRejectedError("Format non accepté : envoyez un PDF ou une photo (JPG, PNG).");
  }
  try {
    const data = await sharp(buffer, { limitInputPixels: IMAGE_MAX_INPUT_PIXELS })
      .rotate()
      .resize(IMAGE_MAX_PX, IMAGE_MAX_PX, { fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 85 })
      .toBuffer();
    return { data, mimeType: "image/jpeg", ext: "jpg" };
  } catch {
    throw new PieceRejectedError("Image illisible ou abîmée. Reprenez la photo.");
  }
}

/** « DUPONT Léa — a1b2c3 » : lisible pour la RH, unique même entre homonymes. */
function folderNameFor(user: { id: string; firstName: string; lastName: string }): string {
  return `${user.lastName.toUpperCase()} ${user.firstName} — ${user.id.slice(-6)}`.slice(0, 120);
}

/**
 * File d'attente par jeune, en mémoire : deux dépôts simultanés du même jeune
 * (double clic, deux onglets) passent l'un après l'autre et ne créent pas
 * deux dossiers. En mémoire plutôt qu'un verrou Postgres : un verrou de base
 * garderait une connexion du pool pendant tout l'appel à Google (jusqu'à
 * plusieurs dizaines de secondes), et une classe entière qui dépose en même
 * temps bloquerait l'application. Une seule instance Render ; si un jour il y
 * en a plusieurs, la contrainte unique sur userId reste le filet de sécurité.
 */
const folderQueues = new Map<string, Promise<unknown>>();

function oneAtATimePerUser<T>(userId: string, task: () => Promise<T>): Promise<T> {
  const previous = folderQueues.get(userId) ?? Promise.resolve();
  const run = previous.catch(() => {}).then(task);
  const tail = run.catch(() => {});
  folderQueues.set(userId, tail);
  tail.then(() => {
    if (folderQueues.get(userId) === tail) folderQueues.delete(userId);
  });
  return run;
}

/** Dossier Drive du jeune, créé au premier dépôt. */
async function getOrCreateFolder(user: { id: string; firstName: string; lastName: string }): Promise<string> {
  return oneAtATimePerUser(user.id, async () => {
    const existing = await prisma.juniorDocumentFolder.findUnique({ where: { userId: user.id } });
    if (existing) {
      if (await driveFolderUsable(existing.driveFolderId)) return existing.driveFolderId;
      // Effacé, déplacé ou à la corbeille dans le Drive (souvent par erreur) :
      // sans ceci, le jeune ne pourrait plus jamais déposer. On repart d'un
      // nouveau dossier et la RH est prévenue (les pièces de l'ancien dossier
      // sont peut-être encore dans la corbeille du Drive).
      await prisma.juniorDocumentFolder.delete({ where: { id: existing.id } });
      console.warn(`[PIECES] Dossier Drive ${existing.driveFolderId} (« ${existing.folderName} ») introuvable : recréé.`);
      void notifyAdmins(
        "Dossier de pièces recréé",
        `Le dossier « ${existing.folderName} » n'était plus dans le Drive : un nouveau dossier a été créé pour ${user.firstName} ${user.lastName}.`,
        ADMIN_TAB_LINK,
        [
          `Le dossier de pièces « ${existing.folderName} » n'était plus utilisable dans le Drive (effacé, déplacé ou mis à la corbeille).`,
          `Un nouveau dossier a été créé pour que ${user.firstName} ${user.lastName} puisse continuer à déposer. Si l'ancien est dans la corbeille du Drive, vérifiez s'il contient des pièces à garder.`,
        ],
        "Ouvrir l'onglet Pièces"
      ).catch((err) => console.error("[PIECES] Avis de dossier recréé non créé:", err));
    }

    const folderName = folderNameFor(user);
    const driveFolderId = await createDriveFolder(folderName);
    try {
      await prisma.juniorDocumentFolder.create({ data: { userId: user.id, driveFolderId, folderName } });
      return driveFolderId;
    } catch (err) {
      // Dossier créé dans Drive mais pas enregistré : il porte le nom d'un
      // jeune et n'apparaîtrait nulle part. On le journalise pour que la RH
      // puisse l'effacer. Si un autre serveur a enregistré le sien entre-temps
      // (contrainte unique), on utilise celui-là.
      console.error(
        `[PIECES] Dossier Drive ${driveFolderId} (« ${folderName} ») créé mais non enregistré : à effacer à la main.`,
        err
      );
      const winner = await prisma.juniorDocumentFolder.findUnique({ where: { userId: user.id } });
      if (winner) return winner.driveFolderId;
      throw err;
    }
  });
}

/** Notification + e-mail à chaque admin actif (la RH a un compte admin). */
async function notifyAdmins(title: string, message: string, link: string, emailParagraphs: string[], button: string) {
  const admins = await storage.getAdmins();
  await prisma.notification.createMany({
    data: admins.map((admin) => ({ userId: admin.id, type: "SYSTEM" as const, title, message, link })),
  });
  for (const admin of admins) {
    sendEmail({
      to: admin.email,
      subject: `${PLATFORM_NAME} - ${title}`,
      htmlContent: getMeetingNoticeEmailHtml(
        `${admin.firstName} ${admin.lastName}`,
        title,
        emailParagraphs,
        button,
        `${getBaseUrl()}${link}`
      ),
    }).catch((err) => console.error("[PIECES] E-mail admin non envoyé:", err));
  }
}

const ADMIN_TAB_LINK = "/admin?tab=pieces";
/** Onglet « Mes pièces » du jeune (liens des e-mails et notifications). */
export const JUNIOR_PIECES_LINK = "/mon-espace?tab=pieces";
const JUNIOR_TAB_LINK = JUNIOR_PIECES_LINK;

/** En mémoire : une alerte par panne, puis un avis quand ça remarche. */
let driveOutageReported = false;

/**
 * Panne d'accès au Drive : prévient les admins une seule fois par panne.
 * Appelée par la vérification quotidienne, et tout de suite quand un dépôt
 * échoue parce que le jeton a été révoqué (sans attendre la vérification).
 */
async function reportDriveOutage(err: unknown): Promise<void> {
  if (driveOutageReported) return;
  driveOutageReported = true;
  const revoked = err instanceof DriveError && err.authRevoked;
  await notifyAdmins(
    "Dépôt des pièces en panne",
    revoked
      ? "Le jeton Google Drive ne fonctionne plus : les jeunes ne peuvent plus déposer leurs pièces."
      : `${PLATFORM_NAME} n'arrive plus à joindre le Drive des pièces : les jeunes ne peuvent plus déposer.`,
    ADMIN_TAB_LINK,
    [
      `${PLATFORM_NAME} n'arrive plus à déposer dans le Drive des pièces. Les jeunes voient un message « réessayez plus tard ». Aucune pièce n'est perdue : rien n'est reçu tant que la panne dure.`,
      revoked
        ? `Prévenez le pôle informatique de ${ORGANIZATION_NAME} : le jeton Google doit être renouvelé.`
        : `Prévenez le pôle informatique de ${ORGANIZATION_NAME} : le compte de dépôt doit être remis membre « Contributeur » du Drive des pièces.`,
    ],
    "Ouvrir l'administration"
  );
}

/** Fin de panne : un avis, pour que personne ne reste sur l'alerte. */
async function reportDriveRecovered(): Promise<void> {
  if (!driveOutageReported) return;
  driveOutageReported = false;
  console.log("[PIECES] Accès Google Drive rétabli.");
  await notifyAdmins(
    "Dépôt des pièces rétabli",
    "Le Drive des pièces répond de nouveau : les jeunes peuvent déposer.",
    ADMIN_TAB_LINK,
    ["Le Drive des pièces répond de nouveau : les jeunes peuvent à nouveau déposer leurs pièces."],
    "Ouvrir l'onglet Pièces"
  );
}

/** Ce que le jeune voit : chaque pièce demandée et l'état de son dernier dépôt. */
export async function myPieces(user: { id: string; birthDate: Date | null }): Promise<MyPiecesResponse> {
  const [docs, waivers] = await Promise.all([
    prisma.juniorDocument.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
      select: { type: true, status: true, createdAt: true, rejectionReason: true },
    }),
    prisma.juniorPieceWaiver.findMany({ where: { userId: user.id }, select: { type: true, createdAt: true } }),
  ]);
  return {
    available: isDriveConfigured(),
    items: piecesFor(estMineur(user.birthDate, new Date())).map((p) => {
      const latest = docs.find((d) => d.type === p.id);
      const waiver = p.optional ? waivers.find((w) => w.type === p.id) : undefined;
      return {
        type: p.id,
        label: p.label,
        hint: p.hint,
        optional: !!p.optional,
        templateUrl: p.templateUrl ?? null,
        latest: latest
          ? {
              status: latest.status,
              uploadedAt: latest.createdAt.toISOString(),
              rejectionReason: latest.status === "REJECTED" ? latest.rejectionReason : null,
            }
          : null,
        waivedAt: waiver ? waiver.createdAt.toISOString() : null,
      };
    }),
  };
}

/**
 * « Je n'ai pas cette pièce » (waived = true) ou retour en arrière (false).
 * Seulement pour une pièce facultative demandée à ce jeune, et pas quand un
 * dépôt attend ou est vérifié : la RH a déjà le document.
 * Lève PieceRejectedError (400).
 */
export async function setPieceWaiver(
  user: { id: string; firstName: string; lastName: string; birthDate: Date | null },
  type: string,
  waived: boolean
): Promise<void> {
  const piece = piecesFor(estMineur(user.birthDate, new Date())).find((p) => p.id === type);
  if (!piece?.optional) throw new PieceRejectedError("Cette pièce ne peut pas être déclarée absente.");

  if (!waived) {
    await prisma.juniorPieceWaiver.deleteMany({ where: { userId: user.id, type } });
    return;
  }
  const latest = await prisma.juniorDocument.findFirst({
    where: { userId: user.id, type },
    orderBy: { createdAt: "desc" },
    select: { status: true },
  });
  if (latest && latest.status !== "REJECTED") {
    throw new PieceRejectedError("Vous avez déjà déposé cette pièce.");
  }
  // createMany + skipDuplicates : un double clic ne crée pas deux lignes
  // (contrainte unique), et l'avis ne part qu'à la première déclaration.
  const { count } = await prisma.juniorPieceWaiver.createMany({ data: [{ userId: user.id, type }], skipDuplicates: true });
  if (count === 0) return;
  void notifyAdmins(
    "Pièce absente déclarée",
    `${user.firstName} ${user.lastName} n'a pas : ${piece.label}.`,
    ADMIN_TAB_LINK,
    [
      `${user.firstName} ${user.lastName} déclare ne pas avoir cette pièce : ${piece.label}.`,
      "Le dossier peut avancer sans elle. Si elle vous est indispensable, contactez le jeune.",
    ],
    "Ouvrir l'onglet Pièces"
  ).catch((err) => console.error("[PIECES] Avis admin non créé:", err));
  // La pièce absente était peut-être la dernière qui manquait.
  void notifyIfDossierComplete(user.id).catch((err) => console.error("[PIECES] Avis de dossier complet non envoyé:", err));
}

/**
 * Dépôt d'une pièce : contrôle, dossier du jeune, envoi dans Drive, trace en
 * base, avis aux admins. Lève PieceRejectedError (400) ou DriveError (503).
 */
export async function depositPiece(
  user: { id: string; firstName: string; lastName: string; birthDate: Date | null },
  type: string,
  buffer: Buffer
): Promise<void> {
  const piece = pieceById(type);
  const allowed = piecesFor(estMineur(user.birthDate, new Date()));
  if (!piece || !allowed.some((p) => p.id === type)) {
    throw new PieceRejectedError("Cette pièce n'est pas demandée.");
  }
  // Une pièce vérifiée ne se remplace pas : seule la RH peut la redemander
  // (« À redéposer »). L'écran cache déjà le bouton ; le serveur le garantit.
  const latest = await prisma.juniorDocument.findFirst({
    where: { userId: user.id, type },
    orderBy: { createdAt: "desc" },
    select: { status: true },
  });
  if (latest?.status === "VERIFIED") {
    throw new PieceRejectedError(
      `Cette pièce est déjà vérifiée. Si elle doit être changée, l'équipe ${ORGANIZATION_NAME} vous la redemandera.`
    );
  }
  const file = await normalizeFile(buffer);

  let driveFileId: string;
  try {
    const folderId = await getOrCreateFolder(user);
    const name = `${piece.label} — ${gpDayISO(new Date())}.${file.ext}`;
    driveFileId = await uploadDriveFile({ folderId, name, mimeType: file.mimeType, data: file.data });
  } catch (err) {
    // Jeton révoqué : panne certaine, inutile d'attendre la vérification du jour.
    if (err instanceof DriveError && err.authRevoked) {
      void reportDriveOutage(err).catch((e) => console.error("[PIECES] Avis de panne non envoyé:", e));
    }
    throw err;
  }
  void reportDriveRecovered().catch((e) => console.error("[PIECES] Avis de reprise non envoyé:", e));

  try {
    // Le jeune a finalement la pièce : sa déclaration « je n'ai pas » tombe.
    await prisma.$transaction([
      prisma.juniorDocument.create({
        data: { userId: user.id, type, driveFileId, mimeType: file.mimeType, byteSize: file.data.length },
      }),
      prisma.juniorPieceWaiver.deleteMany({ where: { userId: user.id, type } }),
    ]);
  } catch (err) {
    // Le fichier est dans le Drive mais la base a échoué. Lyannaj ne peut pas
    // le retirer (rôle Contributeur, voulu) : il reste dans le dossier du
    // jeune, sans risque, et le jeune verra qu'il doit redéposer.
    console.error(`[PIECES] Fichier Drive ${driveFileId} déposé mais non enregistré en base:`, err);
    throw err;
  }

  // Sans attendre : le dépôt est fait, le jeune n'a pas à patienter pour les avis.
  void notifyAdmins(
    "Nouvelle pièce déposée",
    `${user.firstName} ${user.lastName} a déposé : ${piece.label}.`,
    ADMIN_TAB_LINK,
    [
      `${user.firstName} ${user.lastName} a déposé une pièce : ${piece.label}.`,
      "Ouvrez l'onglet « Pièces » de l'administration, puis « Ouvrir le dossier » pour la voir dans le Drive, et marquez-la vérifiée ou à redéposer.",
    ],
    "Ouvrir l'onglet Pièces"
  ).catch((err) => console.error("[PIECES] Avis admin non créé:", err));
}

/** Onglet admin « Pièces » : jeunes ayant déposé ou déclaré une pièce absente, et dossiers à effacer. */
export async function adminPieces(): Promise<AdminPiecesResponse> {
  const juniorSelect = { id: true, firstName: true, lastName: true, birthPlace: true } as const;
  const [folders, docs, waivers] = await Promise.all([
    prisma.juniorDocumentFolder.findMany({ orderBy: { createdAt: "desc" } }),
    prisma.juniorDocument.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        user: { select: juniorSelect },
        reviewedBy: { select: { firstName: true, lastName: true } },
      },
    }),
    prisma.juniorPieceWaiver.findMany({ orderBy: { createdAt: "desc" }, include: { user: { select: juniorSelect } } }),
  ]);

  const folderByUser = new Map(folders.filter((f) => f.userId).map((f) => [f.userId!, f.driveFolderId]));
  const juniors = new Map<string, AdminPiecesResponse["juniors"][number]>();
  const entryFor = (u: { id: string; firstName: string; lastName: string; birthPlace: string | null }) => {
    let j = juniors.get(u.id);
    if (!j) {
      const folderId = folderByUser.get(u.id);
      j = {
        userId: u.id,
        firstName: u.firstName,
        lastName: u.lastName,
        birthPlace: u.birthPlace,
        folderUrl: folderId ? driveFolderUrl(folderId) : null,
        documents: [],
        waived: [],
      };
      juniors.set(u.id, j);
    }
    return j;
  };
  // Dépôts d'abord : un jeune qui a déposé récemment reste en haut de la liste.
  for (const d of docs) {
    entryFor(d.user).documents.push({
      id: d.id,
      type: d.type,
      // Pièce retirée de la liste depuis le dépôt : on montre son identifiant.
      label: pieceById(d.type)?.label ?? d.type,
      status: d.status,
      uploadedAt: d.createdAt.toISOString(),
      reviewedAt: d.reviewedAt?.toISOString() ?? null,
      reviewedByName: d.reviewedBy ? `${d.reviewedBy.firstName} ${d.reviewedBy.lastName}` : null,
      rejectionReason: d.rejectionReason,
    });
  }
  for (const w of waivers) {
    entryFor(w.user).waived.push({
      type: w.type,
      label: pieceById(w.type)?.label ?? w.type,
      declaredAt: w.createdAt.toISOString(),
    });
  }

  return {
    juniors: [...juniors.values()],
    foldersToDelete: folders
      .filter((f) => f.userId === null)
      .map((f) => ({
        id: f.id,
        folderName: f.folderName,
        folderUrl: driveFolderUrl(f.driveFolderId),
        createdAt: f.createdAt.toISOString(),
      })),
  };
}

/**
 * Badge de l'onglet « Pièces » : pièces à vérifier + dossiers de comptes
 * supprimés à effacer du Drive. Seul le dernier dépôt de chaque pièce compte :
 * un dépôt remplacé par un plus récent n'attend plus rien.
 */
export async function countPiecesTabPending(): Promise<number> {
  const [rows, folders] = await Promise.all([
    prisma.$queryRaw<{ count: bigint }[]>`
      SELECT COUNT(*) AS count FROM (
        SELECT DISTINCT ON ("userId", "type") "status"
        FROM "JuniorDocument"
        ORDER BY "userId", "type", "createdAt" DESC
      ) latest
      WHERE latest."status" = 'RECEIVED'`,
    prisma.juniorDocumentFolder.count({ where: { userId: null } }),
  ]);
  return Number(rows[0]?.count ?? 0) + folders;
}

/**
 * Vérifiée, ou à redéposer avec un motif que le jeune lira. Seul le dernier
 * dépôt d'une pièce peut être tranché : un onglet admin resté ouvert ne doit
 * pas « vérifier » une ancienne carte alors qu'une nouvelle attend.
 */
export async function reviewPiece(
  id: string,
  adminId: string,
  decision: { status: "VERIFIED" } | { status: "REJECTED"; reason: string }
): Promise<"ok" | "not_found" | "superseded"> {
  const doc = await prisma.juniorDocument.findUnique({
    where: { id },
    select: { userId: true, type: true, createdAt: true },
  });
  if (!doc) return "not_found";
  const newer = await prisma.juniorDocument.count({
    where: { userId: doc.userId, type: doc.type, createdAt: { gt: doc.createdAt } },
  });
  if (newer > 0) return "superseded";
  await prisma.juniorDocument.update({
    where: { id },
    data: {
      status: decision.status,
      reviewedAt: new Date(),
      reviewedById: adminId,
      rejectionReason: decision.status === "REJECTED" ? decision.reason : null,
    },
  });
  if (decision.status === "REJECTED") {
    void notifyJuniorToRedeposit(doc.userId, doc.type, decision.reason).catch((err) =>
      console.error("[PIECES] Avis au jeune non envoyé:", err)
    );
  } else {
    void notifyIfDossierComplete(doc.userId).catch((err) => console.error("[PIECES] Avis de dossier complet non envoyé:", err));
  }
  return "ok";
}

/**
 * Compte du jeune tout juste validé : notification « Déposez vos pièces » s'il
 * n'a encore rien déposé ni déclaré (l'e-mail « compte ouvert » porte déjà le
 * bouton). Rien pour un compte réactivé dont le dossier est déjà commencé.
 */
export async function notifyJuniorPiecesToDeposit(userId: string): Promise<void> {
  const [docs, waivers] = await Promise.all([
    prisma.juniorDocument.count({ where: { userId } }),
    prisma.juniorPieceWaiver.count({ where: { userId } }),
  ]);
  if (docs + waivers > 0) return;
  await prisma.notification.create({
    data: {
      userId,
      type: "SYSTEM",
      title: "Déposez vos pièces",
      message: `L'association ${ORGANIZATION_NAME} a besoin de quelques documents pour votre contrat.`,
      link: JUNIOR_TAB_LINK,
    },
  });
}

/**
 * Dernière pièce vérifiée (ou déclarée absente) : le jeune apprend que son
 * dossier est complet, la RH qu'elle peut préparer le contrat. Appelée après
 * chaque vérification et chaque « Je n'ai pas cette pièce ».
 */
async function notifyIfDossierComplete(userId: string): Promise<void> {
  const junior = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, firstName: true, lastName: true, birthDate: true },
  });
  if (!junior) return;
  if (!dossierComplete((await myPieces(junior)).items)) return;

  const name = `${junior.firstName} ${junior.lastName}`;
  const title = "Dossier complet";
  await prisma.notification.create({
    data: { userId: junior.id, type: "SYSTEM", title, message: "Toutes vos pièces sont reçues et vérifiées. Merci !", link: JUNIOR_TAB_LINK },
  });
  sendEmail({
    to: junior.email,
    subject: `${PLATFORM_NAME} - ${title}`,
    htmlContent: getMeetingNoticeEmailHtml(
      name,
      "Votre dossier est complet",
      [
        `L'équipe ${ORGANIZATION_NAME} a vérifié toutes vos pièces. Vous n'avez plus rien à déposer.`,
        `${ORGANIZATION_NAME} revient vers vous pour votre contrat.`,
      ],
      "Voir mes pièces",
      `${getBaseUrl()}${JUNIOR_TAB_LINK}`
    ),
  }).catch((err) => console.error("[PIECES] E-mail au jeune non envoyé:", err));
  await notifyAdmins(
    "Dossier complet",
    `Toutes les pièces de ${name} sont vérifiées : le contrat peut être préparé.`,
    ADMIN_TAB_LINK,
    [
      `Toutes les pièces de ${name} sont vérifiées (ou déclarées absentes quand elles sont facultatives).`,
      "Le contrat peut être préparé. Pensez à effacer du Drive les pièces dont vous n'avez plus besoin.",
    ],
    "Ouvrir l'onglet Pièces"
  );
}

/** Le jeune apprend qu'une pièce est à redéposer, et pourquoi (notification + e-mail). */
async function notifyJuniorToRedeposit(userId: string, type: string, reason: string): Promise<void> {
  const junior = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, firstName: true, lastName: true },
  });
  if (!junior) return;
  const label = pieceById(type)?.label ?? type;
  const title = "Pièce à déposer à nouveau";
  await prisma.notification.create({
    data: { userId: junior.id, type: "SYSTEM", title, message: `${label} : ${reason}`, link: JUNIOR_TAB_LINK },
  });
  sendEmail({
    to: junior.email,
    subject: `${PLATFORM_NAME} - ${title}`,
    htmlContent: getMeetingNoticeEmailHtml(
      `${junior.firstName} ${junior.lastName}`,
      title,
      [`L'équipe ${ORGANIZATION_NAME} vous demande de déposer à nouveau : ${label}.`, `Motif : ${reason}`],
      "Déposer la pièce",
      `${getBaseUrl()}${JUNIOR_TAB_LINK}`
    ),
  }).catch((err) => console.error("[PIECES] E-mail au jeune non envoyé:", err));
}

/**
 * La RH a effacé le dossier d'un compte supprimé dans le Drive : on retire la
 * ligne. Refusé (false) si le dossier appartient encore à un compte.
 */
export async function forgetDeletedFolder(id: string): Promise<boolean> {
  const { count } = await prisma.juniorDocumentFolder.deleteMany({ where: { id, userId: null } });
  return count === 1;
}

/**
 * Suppression d'un compte : son dossier Drive survit (userId → NULL) et
 * apparaît dans l'onglet « Pièces » ; les admins sont prévenus de l'effacer à
 * la main. Lyannaj ne supprime jamais dans Drive.
 *
 * En deux temps : le nom du dossier se lit AVANT la suppression (après, le
 * lien avec le compte n'existe plus), l'avis part APRÈS, une fois la
 * suppression réussie. Sinon un échec de suppression ferait effacer à la RH
 * les pièces d'un jeune toujours inscrit.
 */
export async function prepareDeletedAccountNotice(userId: string): Promise<(() => Promise<void>) | null> {
  const folder = await prisma.juniorDocumentFolder.findUnique({ where: { userId } });
  if (!folder) return null;
  return () => notifyAdmins(
    "Dossier de pièces à effacer",
    `Le compte lié au dossier « ${folder.folderName} » a été supprimé. Effacez ce dossier du Drive.`,
    ADMIN_TAB_LINK,
    [
      `Un compte jeune a été supprimé. Son dossier de pièces « ${folder.folderName} » est toujours dans le Drive.`,
      "Effacez-le du Drive, puis cliquez « C'est fait » dans l'onglet « Pièces ».",
    ],
    "Ouvrir l'onglet Pièces"
  );
}

// ---------------------------------------------------------------------------
// Surveillance quotidienne de l'accès au Drive
// ---------------------------------------------------------------------------

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_RUN_DELAY_MS = 3 * 60 * 1000;

/**
 * Vérifie l'accès ; à la première panne, prévient les admins. Lecture seule
 * et sans effet en base hors avis : pas besoin de verrou entre instances.
 */
export async function runDriveHealthCheck(): Promise<boolean> {
  if (!isDriveConfigured()) return false;
  try {
    await checkDriveAccess();
    await reportDriveRecovered().catch((e) => console.error("[PIECES] Avis de reprise non envoyé:", e));
    return true;
  } catch (err) {
    console.error("[PIECES] Accès Google Drive en panne (voir docs/GOOGLE-DRIVE-SETUP.md, « Pannes »):", err);
    await reportDriveOutage(err).catch((e) => console.error("[PIECES] Avis de panne non envoyé:", e));
    return false;
  }
}

/** Pour les tests. */
export function resetDriveHealthState(): void {
  driveOutageReported = false;
}

/** Une vérification 3 min après le démarrage, puis toutes les 24 h. Jamais en test. */
export function startDriveHealthScheduler(): void {
  if (process.env.NODE_ENV === "test" || !isDriveConfigured()) return;
  const run = () => {
    runDriveHealthCheck().catch((err) => console.error("[PIECES] Erreur de surveillance:", err));
  };
  setTimeout(run, FIRST_RUN_DELAY_MS).unref();
  setInterval(run, ONE_DAY_MS).unref();
}
