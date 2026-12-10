/**
 * Routes des pièces justificatives des jeunes. Fichier séparé de routes.ts
 * (déjà très long) : toute la fonctionnalité se lit ici et dans
 * server/lib/junior-documents.ts. Enregistrées par registerRoutes().
 *
 *   GET    /api/documents                         jeune : ses pièces et leur état
 *   POST   /api/documents                         jeune : dépôt (multipart : type + file)
 *   PUT    /api/documents/waivers/:type           jeune : « Je n'ai pas cette pièce » (pièce facultative)
 *   GET    /api/admin/documents                   admin : onglet « Pièces »
 *   GET    /api/admin/documents/count             admin : badge de l'onglet (à vérifier + dossiers à effacer)
 *   POST   /api/admin/documents/:id/review        admin : vérifiée / à redéposer
 *   DELETE /api/admin/document-folders/:id        admin : dossier d'un compte supprimé effacé du Drive
 */
import type { Express, Request, Response, NextFunction } from "express";
import multer from "multer";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { requireAuth, requireAdmin } from "./auth";
import { prisma } from "./prisma";
import { PIECE_MAX_BYTES, PIECE_REJECTION_MAX, PIECE_REJECTION_MIN } from "../shared/pieces";
import { isDriveConfigured, DriveError } from "./lib/google-drive";
import {
  adminPieces,
  countPiecesTabPending,
  depositPiece,
  forgetDeletedFolder,
  myPieces,
  reviewPiece,
  setPieceWaiver,
  PieceRejectedError,
} from "./lib/junior-documents";

// En mémoire seulement : le fichier ne touche jamais le disque du serveur.
// Le contrôle du format se fait ensuite sur le contenu (junior-documents.ts).
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: PIECE_MAX_BYTES, files: 1, fields: 5 },
});

function uploadOnePiece(req: Request, res: Response, next: NextFunction) {
  upload.single("file")(req, res, (err: unknown) => {
    if (!err) return next();
    if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
      return res.status(400).json({ message: `Fichier trop lourd (maximum ${PIECE_MAX_BYTES / 1024 / 1024} Mo).` });
    }
    return res.status(400).json({ message: "Fichier invalide." });
  });
}

// Un jeune dépose quelques pièces, parfois en redéposant : 20 envois par
// quart d'heure suffisent largement et bornent l'usage du Drive. Compté par
// compte (pas par adresse IP : une classe entière peut partager celle du
// lycée). Relâché hors production, comme les autres limites.
const depositLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: process.env.NODE_ENV !== "production" ? 1000 : 20,
  keyGenerator: (req) => req.user!.id,
  message: { message: "Trop de dépôts à la suite. Patientez quelques minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});

const depositSchema = z.object({ type: z.string().min(1).max(50) });
const waiverSchema = z.object({ waived: z.boolean() });

const reviewSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("VERIFIED") }),
  z.object({
    status: z.literal("REJECTED"),
    reason: z
      .string()
      .trim()
      .min(PIECE_REJECTION_MIN, `Indiquez au jeune ce qui ne va pas (au moins ${PIECE_REJECTION_MIN} caractères).`)
      .max(PIECE_REJECTION_MAX),
  }),
]);

function requireJunior(req: Request, res: Response, next: NextFunction) {
  if (!req.isAuthenticated()) return res.status(401).json({ message: "Non authentifié" });
  if (req.user?.role !== "JUNIOR") return res.status(403).json({ message: "Réservé aux jeunes" });
  next();
}

// Avant la lecture du fichier : inutile de recevoir 10 Mo pour répondre 503.
function requireDrive(_req: Request, res: Response, next: NextFunction) {
  if (!isDriveConfigured()) {
    return res.status(503).json({ message: "Le dépôt des pièces n'est pas encore ouvert. Réessayez plus tard." });
  }
  next();
}

function param(req: Request, name: string): string {
  const v = req.params[name];
  return (Array.isArray(v) ? v[0] : v) ?? "";
}

export function registerDocumentRoutes(app: Express): void {
  app.get("/api/documents", requireAuth, requireJunior, async (req, res) => {
    try {
      const user = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { id: true, birthDate: true } });
      if (!user) return res.status(404).json({ message: "Utilisateur non trouvé" });
      res.json(await myPieces(user));
    } catch (err) {
      console.error("[PIECES] Liste:", err);
      res.status(500).json({ message: "Erreur lors du chargement de vos pièces" });
    }
  });

  app.post("/api/documents", requireAuth, requireJunior, requireDrive, depositLimiter, uploadOnePiece, async (req, res) => {
    try {
      const parsed = depositSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Choisissez la pièce à déposer." });
      if (!req.file) return res.status(400).json({ message: "Aucun fichier reçu." });

      const user = await prisma.user.findUnique({
        where: { id: req.user!.id },
        select: { id: true, firstName: true, lastName: true, birthDate: true },
      });
      if (!user) return res.status(404).json({ message: "Utilisateur non trouvé" });

      await depositPiece(user, parsed.data.type, req.file.buffer);
      res.status(201).json(await myPieces(user));
    } catch (err) {
      if (err instanceof PieceRejectedError) return res.status(400).json({ message: err.message });
      if (err instanceof DriveError) {
        console.error("[PIECES] Dépôt, erreur Google Drive:", err.message);
        return res.status(503).json({ message: "Le dépôt n'a pas abouti. Réessayez dans quelques minutes." });
      }
      console.error("[PIECES] Dépôt:", err);
      res.status(500).json({ message: "Le dépôt n'a pas abouti. Réessayez dans quelques minutes." });
    }
  });

  // « Je n'ai pas cette pièce » (waived: true) ou retour en arrière (false).
  // Pas besoin du Drive : rien n'y est envoyé.
  app.put("/api/documents/waivers/:type", requireAuth, requireJunior, async (req, res) => {
    try {
      const parsed = waiverSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Données invalides" });
      const user = await prisma.user.findUnique({
        where: { id: req.user!.id },
        select: { id: true, firstName: true, lastName: true, birthDate: true },
      });
      if (!user) return res.status(404).json({ message: "Utilisateur non trouvé" });
      await setPieceWaiver(user, param(req, "type"), parsed.data.waived);
      res.json(await myPieces(user));
    } catch (err) {
      if (err instanceof PieceRejectedError) return res.status(400).json({ message: err.message });
      console.error("[PIECES] Pièce absente:", err);
      res.status(500).json({ message: "Erreur lors de l'enregistrement" });
    }
  });

  app.get("/api/admin/documents", requireAdmin, async (_req, res) => {
    try {
      res.json(await adminPieces());
    } catch (err) {
      console.error("[PIECES] Liste admin:", err);
      res.status(500).json({ message: "Erreur lors du chargement des pièces" });
    }
  });

  app.get("/api/admin/documents/count", requireAdmin, async (_req, res) => {
    try {
      res.json({ count: await countPiecesTabPending() });
    } catch (err) {
      console.error("[PIECES] Compteur:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.post("/api/admin/documents/:id/review", requireAdmin, async (req, res) => {
    try {
      const parsed = reviewSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.issues[0]?.message ?? "Données invalides" });
      }
      const result = await reviewPiece(param(req, "id"), req.user!.id, parsed.data);
      if (result === "not_found") return res.status(404).json({ message: "Pièce introuvable" });
      if (result === "superseded") {
        return res.status(409).json({ message: "Le jeune a déposé une version plus récente : rechargez la page." });
      }
      res.json({ ok: true });
    } catch (err) {
      console.error("[PIECES] Vérification:", err);
      res.status(500).json({ message: "Erreur lors de l'enregistrement" });
    }
  });

  app.delete("/api/admin/document-folders/:id", requireAdmin, async (req, res) => {
    try {
      if (!(await forgetDeletedFolder(param(req, "id")))) {
        return res.status(404).json({ message: "Dossier introuvable, ou encore lié à un compte." });
      }
      res.status(204).end();
    } catch (err) {
      console.error("[PIECES] Dossier effacé:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });
}
