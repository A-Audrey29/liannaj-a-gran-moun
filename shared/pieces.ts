/**
 * Pièces justificatives déposées par les jeunes : source unique de la liste
 * et des règles, partagée par le serveur et l'interface.
 *
 * Liste fixée le 2026-12-09 d'après la demande de la gestionnaire de paie de
 * FEVES (jeunes sous contrat, 16 ans et plus). Ajouter, retirer ou renommer
 * une pièce se fait ici seulement.
 * L'identifiant (`id`) est enregistré en base avec chaque dépôt : ne jamais
 * renommer l'identifiant d'une pièce déjà utilisée en production, seulement
 * son libellé.
 *
 * Les fichiers ne sont jamais gardés par Lyannaj : ils partent dans le Drive
 * partagé de FEVES (server/lib/google-drive.ts). Voir docs/decisions.md.
 */

export interface PieceType {
  id: string;
  label: string;
  /** Aide affichée au jeune sous le libellé : pièces acceptées, solutions de secours. */
  hint: string;
  /** Demandée seulement si le jeune est mineur aujourd'hui (shared/mineurs.ts). */
  minorsOnly?: boolean;
  /**
   * Facultative : le jeune peut cocher « Je n'ai pas cette pièce », pour que
   * la RH n'attende pas un document qui ne viendra pas.
   */
  optional?: boolean;
  /** Modèle à télécharger et imprimer (page de l'application). */
  templateUrl?: string;
}

/** Pièces d'identité acceptées (la CNI n'est pas obligatoire en France). */
const IDENTITY_DOCS = "carte d'identité (recto et verso), passeport, permis de conduire ou titre de séjour";

export const PIECE_TYPES: readonly PieceType[] = [
  {
    id: "IDENTITE",
    label: "Pièce d'identité",
    hint: `Au choix : ${IDENTITY_DOCS}. Si vous n'en avez aucune : un certificat de scolarité récent, avec votre photo, signé par votre établissement.`,
  },
  {
    id: "CARTE_VITALE",
    label: "Carte Vitale",
    hint: "Photo ou scan de votre carte Vitale. Pas encore de carte ? Déposez l'attestation de droits (sur ameli.fr) : celle d'un parent si vous êtes mineur, votre numéro y figure.",
    optional: true,
  },
  {
    id: "IDENTITE_RESPONSABLE",
    label: "Pièce d'identité du responsable légal",
    hint: `Le parent ou le tuteur qui signe l'autorisation parentale. Au choix : ${IDENTITY_DOCS}.`,
    minorsOnly: true,
  },
  {
    id: "AUTORISATION_PARENTALE",
    label: "Autorisation parentale",
    hint: "Téléchargez le modèle, imprimez-le, faites-le remplir et signer par votre responsable légal, puis déposez-le ici (photo ou scan).",
    minorsOnly: true,
    templateUrl: "/autorisation-parentale",
  },
  {
    id: "CERTIFICAT_SCOLARITE",
    label: "Certificat de scolarité",
    hint: "De l'année scolaire en cours.",
    optional: true,
  },
  {
    id: "ASSURANCE_RC",
    label: "Attestation d'assurance responsabilité civile",
    hint: "Souvent comprise dans l'assurance habitation de la famille.",
    optional: true,
  },
] as const;

/** Pièces demandées à un jeune, selon qu'il est mineur ou non. */
export function piecesFor(isMinor: boolean): PieceType[] {
  return PIECE_TYPES.filter((p) => !p.minorsOnly || isMinor);
}

export function pieceById(id: string): PieceType | undefined {
  return PIECE_TYPES.find((p) => p.id === id);
}

/** 10 Mo : un PDF scanné en couleur tient dedans ; au-delà, c'est un oubli de compression. */
export const PIECE_MAX_BYTES = 10 * 1024 * 1024;

/** Formats acceptés, vérifiés sur le contenu du fichier (pas sur son nom). */
export const PIECE_ACCEPT = ".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png";

/** Longueurs du motif de refus écrit par l'admin (le jeune le lit). */
export const PIECE_REJECTION_MIN = 3;
export const PIECE_REJECTION_MAX = 500;

/** Doit rester identique à l'enum Prisma JuniorDocumentStatus (vérifié à la compilation dans junior-documents.ts). */
export type PieceStatus = "RECEIVED" | "VERIFIED" | "REJECTED";

export const PIECE_STATUS_LABELS: Record<PieceStatus, string> = {
  RECEIVED: "Reçue, en cours de vérification",
  VERIFIED: "Vérifiée",
  REJECTED: "À déposer à nouveau",
};

/** Réponse de GET /api/documents (espace du jeune). */
export interface MyPiecesResponse {
  /** false : le dépôt n'est pas branché (dev, ou Drive non configuré). */
  available: boolean;
  items: {
    type: string;
    label: string;
    hint: string;
    optional: boolean;
    templateUrl: string | null;
    /** Dernier dépôt de cette pièce, ou null si rien n'a été déposé. */
    latest: { status: PieceStatus; uploadedAt: string; rejectionReason: string | null } | null;
    /** Date (ISO) où le jeune a coché « Je n'ai pas cette pièce », sinon null. */
    waivedAt: string | null;
  }[];
}

type PieceProgress = Pick<MyPiecesResponse["items"][number], "latest" | "waivedAt">;

/**
 * Pièces que le jeune doit encore déposer : jamais déposées (et non déclarées
 * absentes), ou à redéposer. Une pièce reçue attend la RH, pas le jeune.
 */
export function piecesToDeposit(items: readonly PieceProgress[]): number {
  return items.filter((i) => (i.latest === null && !i.waivedAt) || i.latest?.status === "REJECTED").length;
}

/** Dossier complet : chaque pièce est vérifiée, ou déclarée absente (facultative). */
export function dossierComplete(items: readonly PieceProgress[]): boolean {
  return items.length > 0 && items.every((i) => i.latest?.status === "VERIFIED" || (!!i.waivedAt && i.latest?.status !== "RECEIVED"));
}

/** Réponse de GET /api/admin/documents (onglet « Pièces »). */
export interface AdminPiecesResponse {
  juniors: {
    userId: string;
    firstName: string;
    lastName: string;
    /** Pour la déclaration d'embauche (la date de naissance est dans la fiche du compte). */
    birthPlace: string | null;
    folderUrl: string | null;
    documents: {
      id: string;
      type: string;
      label: string;
      status: PieceStatus;
      uploadedAt: string;
      reviewedAt: string | null;
      reviewedByName: string | null;
      rejectionReason: string | null;
    }[];
    /** Pièces facultatives que le jeune déclare ne pas avoir. */
    waived: { type: string; label: string; declaredAt: string }[];
  }[];
  /** Dossiers Drive dont le compte a été supprimé : la RH les efface à la main. */
  foldersToDelete: { id: string; folderName: string; folderUrl: string; createdAt: string }[];
}

/**
 * Lien « Ouvrir le dossier » pour un admin. Quand plusieurs comptes Google
 * sont connectés dans le navigateur, Drive ouvre le premier, souvent un
 * compte perso qui n'a pas accès. Si l'admin se connecte à Lyannaj avec son
 * adresse de l'association, `authuser` fait ouvrir Drive avec ce compte-là.
 * Sinon on ne devine pas : lien inchangé.
 */
export function driveLinkForAdmin(folderUrl: string, adminEmail: string | null | undefined, googleDomain: string): string {
  const email = adminEmail?.trim().toLowerCase();
  if (!email || !email.endsWith(`@${googleDomain.toLowerCase()}`)) return folderUrl;
  const url = new URL(folderUrl);
  url.searchParams.set("authuser", email);
  return url.toString();
}
