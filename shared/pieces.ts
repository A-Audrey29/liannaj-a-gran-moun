/**
 * Pièces justificatives déposées par les jeunes : source unique de la liste
 * et des règles, partagée par le serveur et l'interface.
 *
 * LISTE PROVISOIRE (2026-12-03) : FEVES n'a pas encore fixé les pièces
 * demandées. Ajouter, retirer ou renommer une pièce se fait ici seulement.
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
  /** Aide affichée au jeune sous le libellé. */
  hint: string;
  /** Demandée seulement si le jeune est mineur aujourd'hui (shared/mineurs.ts). */
  minorsOnly?: boolean;
}

export const PIECE_TYPES: readonly PieceType[] = [
  {
    id: "IDENTITE",
    label: "Pièce d'identité",
    hint: "Carte d'identité (recto et verso), passeport ou titre de séjour.",
  },
  {
    id: "AUTORISATION_PARENTALE",
    label: "Autorisation parentale",
    hint: "Signée par un parent ou le représentant légal.",
    minorsOnly: true,
  },
  {
    id: "CERTIFICAT_SCOLARITE",
    label: "Certificat de scolarité",
    hint: "De l'année scolaire en cours.",
  },
  {
    id: "ASSURANCE_RC",
    label: "Attestation d'assurance responsabilité civile",
    hint: "Souvent comprise dans l'assurance habitation de la famille.",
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
    /** Dernier dépôt de cette pièce, ou null si rien n'a été déposé. */
    latest: { status: PieceStatus; uploadedAt: string; rejectionReason: string | null } | null;
  }[];
}

/** Réponse de GET /api/admin/documents (onglet « Pièces »). */
export interface AdminPiecesResponse {
  juniors: {
    userId: string;
    firstName: string;
    lastName: string;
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
