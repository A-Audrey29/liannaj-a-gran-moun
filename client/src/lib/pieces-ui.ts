import type { PieceStatus } from "@shared/pieces";

/** Couleurs des statuts de pièce, communes à l'espace du jeune et à l'admin. */
export const PIECE_STATUS_CLASSES: Record<PieceStatus, string> = {
  RECEIVED: "bg-amber-100 text-amber-800",
  VERIFIED: "bg-green-100 text-green-800",
  REJECTED: "bg-red-100 text-red-800",
};

/** Date administrative (pas une heure de rencontre) : toLocale* est permis ici. */
export const fmtPieceDate = (iso: string) => new Date(iso).toLocaleDateString("fr-FR");
