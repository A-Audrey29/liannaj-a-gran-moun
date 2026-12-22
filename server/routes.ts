import type { Express, Request, Response, NextFunction } from "express";
import { createServer, type Server } from "http";
import passport from "passport";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import multer from "multer";
import path from "path";
import fs from "fs";
import rateLimit from "express-rate-limit";
import { fileTypeFromBuffer } from "file-type";
import sharp from "sharp";
import { requireAuth, requireAdmin, mapUserToSession } from "./auth";
import { checkInactiveAccounts, listInactiveAccounts } from "./lib/inactivity";
import { registerDocumentRoutes } from "./documents-routes";
import { prepareDeletedAccountNotice, notifyJuniorPiecesToDeposit, JUNIOR_PIECES_LINK } from "./lib/junior-documents";
import { pool } from "./db";
import { storage } from "./storage";
import { sendEmail } from "./lib/email";
import {
  getValidationEmailHtml,
  getRegistrationRefusedEmailHtml,
  getEmailConfirmationHtml,
  getAccountActivatedEmailHtml,
  getRelationAcceptedEmailHtml,
  getInterventionProposedEmailHtml,
  getInterventionConfirmedEmailHtml,
  getMeetingNoticeEmailHtml,
  getNewReportEmailHtml,
  getNewAdminNotificationEmailHtml,
  getCreditPurchaseConfirmedEmailHtml,
  getWithdrawalReceiptEmailHtml,
  getNegativeCreditBalanceEmailHtml,
  getPasswordResetEmailHtml,
  escapeHtml,
} from "./lib/email-templates";
import { cancelInterventionSchema, declineInterventionSchema } from "../shared/schema";
import { canHouseholdCancel, canJuniorDecline, HOUSEHOLD_CANCEL_DEADLINE_HOURS } from "../shared/meeting-check";
import { accountDeletionRequestSchema, insertUserSchema, createRelationSchema, insertInterventionSchema, feedbackSchema, createPaymentSchema, checkoutSchema, changePasswordSchema, forgotPasswordSchema, resetPasswordSchema, verifyEmailSchema, createAdminSchema, insertReportSchema, createAvailabilitySchema, createRecurringAvailabilitiesSchema, extendAvailabilitiesSchema, createDateExceptionSchema, updateUserCategoriesSchema, meetingHistoryQuerySchema, npsSchema, npsQuerySchema, creditsQuerySchema, creditAdjustmentSchema, checkoutStatusQuerySchema, validateRegistrationSchema, refuseRegistrationSchema, withdrawalRequestSchema, createRecommendationSchema, COMPLETED_STATUSES } from "../shared/schema";
import { creditOwnerId, creditAdjustmentReason, WORKSHOP_DURATION_MESSAGE } from "../shared/credits";
import type { AdminCreditLedgerEntry, CreditBalanceResponse, CreditHistoryEntry, CreditPurchaser, CheckoutStatusResponse } from "../shared/credits";
import type { MeetingHistoryEntry, MeetingHistoryResponse, MeetingHistorySummary, Role } from "../shared/schema";
import { buildNpsReport, npsCategory } from "../shared/nps";
import type { NpsEligibilityResponse, NpsReport, NpsResponseEntry, NpsSegment } from "../shared/nps";
import type { LedgerPayment, MeetingHistoryScope, NpsIneligibleReason } from "./storage";
import type { User } from "../generated/prisma/client.ts";
import { createRecurringAvailabilities, extendRecurringAvailabilities, parseAvailabilityTemplate, lastAvailableEnd, createDateException, deleteAvailability, isWithinAvailability, hasInterventionConflict } from "./lib/availability";
import { addSSEClient, sendSSEEvent, isUserConnected } from "./lib/sse";
import { fmtDayNumeric, fmtTime, fmtDayLongMonthYear, gpDateTimeToUtc, addDaysISO, gpDayISO, startOfWeekISO } from "../shared/dates";
import { computeWithdrawal, withdrawalDeadline } from "../shared/withdrawal";
import type { WithdrawablePurchaseResponse, WithdrawalResponse } from "../shared/withdrawal";
import { estMineur, verifierRencontreMineur } from "../shared/mineurs";
import { PLATFORM_NAME, CONTACT_EMAIL } from "../shared/branding";
import { TEST_ACCOUNTS, TEST_ACCOUNT_PASSWORD } from "../shared/test-accounts";
import { sendPushNotification, getVapidPublicKey } from "./lib/push";
import { paymentProvider, type ProviderPayment } from "./lib/payment-provider";
import { findCreditOffer } from "../shared/credit-offers";
import { env, getBaseUrl as getPublicBaseUrl } from "./env";
import { createPasswordResetToken, resetPasswordWithToken } from "./lib/password-reset";
import { createEmailVerificationToken, readEmailVerificationToken } from "./lib/email-verification";
import { closeMeeting } from "./lib/meeting-completion";
import { isMeetingEnded } from "../shared/meeting-check";
import { gpMonthRange, groupPayrollByJunior, payrollQuerySchema } from "../shared/paie";
import type { PayrollReport } from "../shared/paie";
import { destroyUserSessions } from "./lib/sessions";

const TAILLE_MAX_PHOTO = 5 * 1024 * 1024;

// Les photos sont gardées en mémoire puis écrites en base : le système de
// fichiers de l'hébergeur est éphémère (tout uploads/ disparaît à chaque
// redéploiement). Effet de bord utile : plus de fichier temporaire orphelin
// quand la validation échoue.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: TAILLE_MAX_PHOTO },
  fileFilter: (_req, file, cb) => {
    const allowed = [".jpg", ".jpeg", ".png", ".webp"];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error("Format non supporté. Utilisez JPG, PNG ou WebP."));
    }
  },
});

/**
 * `upload.single()` dont les refus deviennent des réponses 400.
 *
 * multer signale un rejet (extension interdite, fichier trop lourd) en passant
 * une Error à next(). Sans cette enveloppe, elle atteint le gestionnaire
 * d'erreur global qui répond 500 : l'utilisateur voit « erreur serveur » alors
 * que son fichier a simplement été refusé, et le message expliquant les
 * formats acceptés est perdu.
 *
 * Enveloppe plutôt que middleware d'erreur séparé : un 4e handler dans la
 * chaîne fait perdre à Express l'inférence de types sur req/res.
 */
function uploadSinglePhoto(champ: string) {
  const middleware = upload.single(champ);

  return (req: Request, res: Response, next: NextFunction) => {
    middleware(req, res, (err: any) => {
      if (!err) return next();

      if (err instanceof multer.MulterError) {
        if (err.code === "LIMIT_FILE_SIZE") {
          return res.status(400).json({
            message: `Fichier trop volumineux (maximum ${TAILLE_MAX_PHOTO / 1024 / 1024} Mo).`,
          });
        }
        return res.status(400).json({ message: "Fichier invalide." });
      }

      // Erreur de notre fileFilter : le message est destiné à l'utilisateur.
      if (err instanceof Error && err.message.startsWith("Format non supporté")) {
        return res.status(400).json({ message: err.message });
      }

      return next(err);
    });
  };
}

function sanitizeUser(user: any) {
  // availability*: internal to the availability feature (own route for the
  // junior), not part of a profile sent to other users.
  const { password, validationToken, validationExpiry, availabilityTemplate, availabilityReminderSentAt, ...safe } = user;
  return safe;
}

/**
 * Lit un paramètre de route en le garantissant scalaire.
 *
 * Express 5 type req.params en `string | string[]` : une route à joker
 * (`/files/*path`) peut produire un tableau. Aucune route de cette API n'en
 * utilise — les paramètres y sont donc toujours des chaînes — mais le
 * typage ne peut pas le savoir.
 *
 * Plutôt que de forcer le type par un `as string` répété (qui masquerait un
 * vrai tableau si une route à joker était ajoutée un jour), on normalise :
 * un tableau inattendu donne sa première valeur, et l'absence donne "" —
 * ce qui échoue proprement à la validation en aval au lieu de propager
 * `undefined` dans une requête SQL.
 */
function getParam(req: Request, name: string): string {
  const value = req.params[name];
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

function sanitizeUserPublic(user: any) {
  const {
    password,
    validationToken,
    validationExpiry,
    emailVerifiedAt,
    availabilityTemplate,
    availabilityReminderSentAt,
    phone,
    birthPlace,
    address,
    postalCode,
    trustedPersonName,
    trustedPersonEmail,
    referentEmail,
    referentTitle,
    referentFirstName,
    referentLastName,
    validatorEmail,
    ...safe
  } = user;
  return safe;
}

/** "Bernard" -> "B." : the last name a senior and a junior see before the relation is active. */
function lastNameInitial(lastName: string): string {
  const first = lastName.trim().charAt(0);
  return first ? `${first.toUpperCase()}.` : "";
}

/**
 * What a senior (or their aidant) and a junior see of each other: an
 * allowlist, never the e-mail, the date of birth, the school nor account
 * dates. Full last name only once the relation is active; before, "Marie M."
 * (decision of 2026-12-01: minors are on the platform, and contact goes
 * through FEVES until the first meeting). `isMinor` (today) lets the slot
 * picker hide the hours a minor may not work, without the date of birth.
 */
function counterpartProfile(user: any, opts: { fullName: boolean }) {
  return {
    id: user.id,
    role: user.role,
    status: user.status,
    firstName: user.firstName,
    lastName: opts.fullName ? user.lastName : lastNameInitial(user.lastName),
    city: user.city ?? null,
    bio: user.bio ?? null,
    desiredActivity: user.desiredActivity ?? null,
    profilePhoto: user.profilePhoto ?? null,
    isMinor: user.role === "JUNIOR" ? estMineur(user.birthDate ?? null, new Date()) : false,
    ...(user.categories ? { categories: user.categories } : {}),
  };
}

/** Display name for a counterpart in a notification or e-mail sent before the relation is active. */
function counterpartName(user: { firstName: string; lastName: string }): string {
  return `${user.firstName} ${lastNameInitial(user.lastName)}`.trim();
}

/**
 * The two sides of a relation as seen by `viewer`: their own side (or, for an
 * aidant, their senior's side) and an admin get the full public profile; the
 * other side gets the counterpart profile.
 */
function relationSidesFor(
  viewer: Express.User,
  relation: { seniorId: string; juniorId: string; status: string; senior: any; junior: any },
) {
  const isAdmin = viewer.role === "ADMIN";
  const linkedSeniorId = viewer.role === "REFERENT_SENIOR" ? (viewer as any).linkedSeniorId : null;
  const seesSeniorAsOwn = isAdmin || viewer.id === relation.seniorId || linkedSeniorId === relation.seniorId;
  const seesJuniorAsOwn = isAdmin || viewer.id === relation.juniorId;
  const fullName = relation.status === "ACTIVE";
  return {
    senior: seesSeniorAsOwn ? sanitizeUserPublic(relation.senior) : counterpartProfile(relation.senior, { fullName }),
    junior: seesJuniorAsOwn ? sanitizeUserPublic(relation.junior) : counterpartProfile(relation.junior, { fullName }),
  };
}

function toMeetingHistoryEntry(i: any): MeetingHistoryEntry {
  return {
    id: i.id,
    relationId: i.relationId,
    scheduledDate: i.scheduledDate.toISOString(),
    durationMinutes: i.durationMinutes,
    location: i.location,
    tasks: i.tasks || [],
    status: i.status,
    seniorId: i.relation.seniorId,
    juniorId: i.relation.juniorId,
    seniorName: `${i.relation.senior.firstName} ${i.relation.senior.lastName}`,
    juniorName: `${i.relation.junior.firstName} ${i.relation.junior.lastName}`,
    seniorRating: i.seniorRating,
    seniorComment: i.seniorComment,
    juniorRating: i.juniorRating,
    juniorComment: i.juniorComment,
    closure: meetingClosure(i),
    cancellation: meetingCancellation(i),
  };
}

/** Who cancelled the meeting and why (reason stripped by scopeFeedback). */
function meetingCancellation(i: any): MeetingHistoryEntry["cancellation"] {
  const c = i.cancellation;
  if (!c) return null;
  const at = c.createdAt.toISOString();
  const who = c.cancelledBy;
  if (!who) return { at, by: "UNKNOWN", name: null, reason: c.reason };
  const by =
    who.role === "JUNIOR" ? "JUNIOR"
    : who.role === "SENIOR" ? "SENIOR"
    : who.role === "REFERENT_SENIOR" ? "AIDANT"
    : "ADMIN";
  return { at, by, name: `${who.firstName} ${who.lastName}`, reason: c.reason };
}

/** Who closed the meeting, for the admin's after-the-fact control. */
function meetingClosure(i: any): MeetingHistoryEntry["closure"] {
  if (!i.completedAt) return null;
  const at = i.completedAt.toISOString();
  if (i.completedAutomatically) return { at, by: "AUTO", name: null };
  const closer = i.completedBy;
  if (!closer) return { at, by: "UNKNOWN", name: null }; // closer account deleted since
  const name = `${closer.firstName} ${closer.lastName}`;
  const by = closer.role === "SENIOR" ? "SENIOR" : closer.role === "REFERENT_SENIOR" ? "AIDANT" : "ADMIN";
  return { at, by, name };
}

/**
 * Réduit les feedbacks au strict nécessaire selon le rôle du lecteur.
 *
 * - ADMIN / TEACHER : encadrement, les deux feedbacks.
 * - REFERENT_SENIOR : encadre le sénior, voit son feedback, pas celui du jeune.
 * - SENIOR / JUNIOR : uniquement le sien. Ne pas leur renvoyer l'appréciation
 *   que l'autre a portée sur eux.
 *
 * Filtrage serveur et non affichage conditionnel côté client : la donnée
 * masquée ne doit pas partir sur le réseau.
 */
function scopeFeedback(entry: MeetingHistoryEntry, viewerRole: Role, viewerId: string): MeetingHistoryEntry {
  if (viewerRole === "ADMIN" || viewerRole === "TEACHER") return entry;
  // Le motif d'annulation (celui du jeune surtout) : admin et professeur seulement.
  if (entry.cancellation) entry = { ...entry, cancellation: { ...entry.cancellation, reason: null } };
  if (viewerRole === "REFERENT_SENIOR") {
    return { ...entry, juniorRating: null, juniorComment: null };
  }
  return entry.seniorId === viewerId
    ? { ...entry, juniorRating: null, juniorComment: null }
    : { ...entry, seniorRating: null, seniorComment: null };
}

/**
 * Même règle de visibilité que scopeFeedback, appliquée à une intervention
 * brute (routes /api/relations et /api/relations/:id).
 *
 * Ces routes servent les mêmes feedbacks que l'historique : sans ce filtre, la
 * restriction serait contournable en ouvrant la fiche relation.
 */
function scopeInterventionFeedback<T extends {
  seniorRating: number | null;
  seniorComment: string | null;
  juniorRating: number | null;
  juniorComment: string | null;
}>(intervention: T, viewerRole: Role, viewerId: string, seniorId: string): T {
  if (viewerRole === "ADMIN" || viewerRole === "TEACHER") return intervention;
  if (viewerRole === "REFERENT_SENIOR") {
    return { ...intervention, juniorRating: null, juniorComment: null };
  }
  return seniorId === viewerId
    ? { ...intervention, juniorRating: null, juniorComment: null }
    : { ...intervention, seniorRating: null, seniorComment: null };
}

/**
 * Récap : uniquement les rencontres réellement tenues. Une rencontre annulée ou
 * encore proposée ne représente aucune heure passée.
 *
 * Depuis le 2026-12-14 une rencontre porte un seul atelier, mais les anciennes
 * peuvent en avoir plusieurs : elle compte alors sa durée entière pour chacun,
 * et la somme de byService peut dépasser totalMinutes (heures par service, pas
 * une partition).
 */
function buildMeetingSummary(entries: MeetingHistoryEntry[]): MeetingHistorySummary {
  const done = entries.filter((e) => COMPLETED_STATUSES.includes(e.status));
  const byService = new Map<string, { count: number; minutes: number }>();

  for (const entry of done) {
    for (const service of entry.tasks) {
      const acc = byService.get(service) || { count: 0, minutes: 0 };
      acc.count += 1;
      acc.minutes += entry.durationMinutes;
      byService.set(service, acc);
    }
  }

  return {
    totalMeetings: done.length,
    totalMinutes: done.reduce((sum, e) => sum + e.durationMinutes, 0),
    byService: [...byService.entries()]
      .map(([service, v]) => ({ service, ...v }))
      .sort((a, b) => b.minutes - a.minutes),
  };
}

const isDev = process.env.NODE_ENV !== "production";

/** `Report.reason` of an account-deletion request (shown in the admin "Signalements" tab). */
const ACCOUNT_DELETION_REASON = "ACCOUNT_DELETION";
const PAYMENT_NOT_CREDITED_REASON = "PAYMENT_NOT_CREDITED";

// Durée de validité du lien de validation d'inscription (7 jours).
const VALIDATION_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: isDev ? 1000 : 10,
  message: { message: "Trop de tentatives de connexion. Réessayez dans 15 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: isDev ? 1000 : 5,
  message: { message: "Trop d'inscriptions depuis cette adresse. Réessayez dans une heure." },
  standardHeaders: true,
  legacyHeaders: false,
});

// Mot de passe oublié : limite par IP, la réponse ne dit jamais si le compte
// existe, mais chaque appel peut déclencher un e-mail.
const forgotPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: isDev ? 1000 : 5,
  message: { message: "Trop de demandes. Réessayez dans 15 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});

const resetPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: isDev ? 1000 : 10,
  message: { message: "Trop de tentatives. Réessayez dans 15 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});

// Chaque passe peut envoyer jusqu'à 100 e-mails : quelques clics suffisent.
const inactivityRunLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: isDev ? 1000 : 5,
  message: { message: "Vérification déjà lancée plusieurs fois. Réessayez dans 15 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});

// Public and unsigned: each call costs a Mollie API call. Wide enough for
// Mollie's own calls (one per status change), low enough to stop a flood
// that would get our API key throttled.
const paymentWebhookLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: isDev ? 1000 : 120,
  standardHeaders: true,
  legacyHeaders: false,
});

// The success page polls every 2 s for 40 s, each call may reach Mollie.
const checkoutStatusLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: isDev ? 1000 : 60,
  keyGenerator: (req) => req.user!.id,
  message: { message: "Trop de vérifications. Patientez une minute." },
  standardHeaders: true,
  legacyHeaders: false,
});

const checkoutLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  limit: isDev ? 1000 : 10,
  message: { message: "Trop de tentatives d'achat. Réessayez dans 10 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});

// Every call can send an e-mail to the validator: without a limit, anyone
// knowing a pending address could flood that inbox and burn the Brevo quota.
const resendValidationLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: isDev ? 1000 : 5,
  message: { message: "Trop de demandes. Réessayez dans 15 minutes." },
  standardHeaders: true,
  legacyHeaders: false,
});

// "Renvoyer le lien de confirmation": per account, mounted after requireAuth.
const verifyEmailResendLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: isDev ? 1000 : 3,
  keyGenerator: (req) => req.user!.id,
  message: { message: "Trop de demandes. Réessayez dans une heure." },
  standardHeaders: true,
  legacyHeaders: false,
});

// Routes that e-mail every admin (reports, referent contact). Counted per
// account, mounted after requireAuth/requireReferent so req.user is set.
const adminEmailLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: isDev ? 1000 : 10,
  keyGenerator: (req) => req.user!.id,
  message: { message: "Trop de messages envoyés à l'équipe. Réessayez dans une heure." },
  standardHeaders: true,
  legacyHeaders: false,
});

// Chat messages, per account: generous for a real conversation, stops a script.
const messageLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: isDev ? 1000 : 30,
  keyGenerator: (req) => req.user!.id,
  message: { message: "Trop de messages envoyés. Patientez une minute." },
  standardHeaders: true,
  legacyHeaders: false,
});

/** Côté le plus long d'une photo de profil après redimensionnement. */
const PHOTO_TAILLE_MAX_PX = 800;
/**
 * Pixels au plus à décoder (50 Mpx couvre les téléphones en 48 Mpx). Sans
 * borne, un PNG de quelques Mo d'une seule couleur décrit ~1 Go de pixels au
 * décodage et fait tomber le serveur (même borne que les pièces des jeunes).
 */
const PHOTO_MAX_INPUT_PIXELS = 50_000_000;

/**
 * Valide et normalise une photo reçue.
 *
 * L'extension d'un fichier ne prouve rien : la vérification porte sur les
 * octets de tête (magic bytes), pas sur le nom.
 *
 * L'image est ensuite redimensionnée et convertie en WebP. Deux bénéfices :
 * une photo de 5 Mo tombe à ~150 Ko (elle est stockée en base, donc sa taille
 * compte), et le ré-encodage supprime toutes les métadonnées EXIF — dont la
 * géolocalisation, que les téléphones inscrivent par défaut. Sur une
 * plateforme utilisée par des mineurs, publier la position du domicile
 * dans un fichier serait un vrai problème.
 */
async function validateAndProcessImage(
  buffer: Buffer
): Promise<{ data: Buffer; mimeType: string; filename: string }> {
  const type = await fileTypeFromBuffer(buffer);
  const allowedMimes = ["image/jpeg", "image/png", "image/webp"];
  if (!type || !allowedMimes.includes(type.mime)) {
    throw new Error("Fichier invalide : seuls les formats JPG, PNG et WebP sont acceptés.");
  }

  let data: Buffer;
  try {
    data = await sharp(buffer, { limitInputPixels: PHOTO_MAX_INPUT_PIXELS })
      .rotate() // applique l'orientation EXIF avant de la supprimer
      .resize(PHOTO_TAILLE_MAX_PX, PHOTO_TAILLE_MAX_PX, {
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: 82 })
      .toBuffer();
  } catch {
    // Magic bytes corrects mais contenu illisible : fichier tronqué ou forgé.
    throw new Error("Image illisible ou corrompue.");
  }

  return {
    data,
    mimeType: "image/webp",
    filename: `${crypto.randomUUID()}.webp`,
  };
}

// Links in e-mails always use BASE_URL (getPublicBaseUrl), never the request's
// Host / X-Forwarded-Host headers: the sender of a request controls those, and
// could make the e-mail the *other* person receives point to a phishing site.

/**
 * Blocage dur d'un créneau de rencontre. Retourne un message d'erreur FR, ou
 * null si le créneau est valide.
 *
 * Partagé par les trois chemins de création (Senior, Admin pour la 1ère
 * rencontre, Référent au nom du Senior) : un seul d'entre eux non contrôlé
 * suffirait à contourner la contrainte.
 */
async function validateSlot(
  juniorId: string,
  scheduledDate: Date,
  durationMinutes: number,
): Promise<string | null> {
  if (!(await isWithinAvailability(juniorId, scheduledDate, durationMinutes))) {
    return "Ce créneau ne fait pas partie des disponibilités déclarées par le jeune.";
  }
  if (await hasInterventionConflict(juniorId, scheduledDate, durationMinutes)) {
    return "Une autre rencontre est déjà prévue sur ce créneau.";
  }
  return minorSlotError(juniorId, scheduledDate, durationMinutes);
}

/**
 * Règles du travail des mineurs (shared/mineurs.ts) : null si le jeune est
 * majeur ou si la rencontre les respecte. Compte les rencontres déjà prévues
 * ou tenues de la semaine (lundi-dimanche, heure de Guadeloupe).
 */
async function minorSlotError(
  juniorId: string,
  scheduledDate: Date,
  durationMinutes: number,
): Promise<string | null> {
  const junior = await storage.getUser(juniorId);
  if (!junior || !estMineur(junior.birthDate, scheduledDate)) return null;
  const lundi = startOfWeekISO(gpDayISO(scheduledDate));
  const existantes = await storage.getNonCancelledInterventionsForJunior(
    juniorId,
    gpDateTimeToUtc(lundi, 0, 0),
    gpDateTimeToUtc(addDaysISO(lundi, 7), 0, 0),
  );
  return verifierRencontreMineur(scheduledDate, durationMinutes, existantes);
}

const SLOT_CONFLICT_MESSAGE = "Une autre rencontre est déjà prévue sur ce créneau.";
const LOCK_CONTENTION_MESSAGE = "Une autre action est en cours sur ce créneau, veuillez réessayer dans un instant.";
const NO_CREDITS_MESSAGE = "Tous les ateliers achetés sont déjà réservés pour des rencontres prévues. Achetez un pack pour demander un nouvel atelier.";
/**
 * Crée la rencontre via createInterventionSafe (verrou + re-check du conflit
 * dans la transaction), pour fermer la fenêtre de course entre validateSlot()
 * et l'insertion : deux requêtes concurrentes sur le même jeune ne peuvent
 * plus toutes les deux passer la vérification.
 *
 * Vérifie aussi, dans la même transaction et sous verrou par senior, qu'il
 * reste un crédit disponible (solde moins ateliers payants déjà prévus), sauf
 * pour la rencontre gratuite (cf isFreeMeeting dans storage.ts). Seul point de
 * création d'une rencontre.
 */
async function createInterventionOrConflict(
  juniorId: string,
  seniorId: string,
  data: { relationId: string; scheduledDate: Date; durationMinutes: number; location?: string; tasks?: string[] }
) {
  return storage.createInterventionSafe(
    juniorId,
    data,
    (tx) => hasInterventionConflict(juniorId, data.scheduledDate, data.durationMinutes, tx),
    seniorId
  );
}

/** Suppression définitive d'un compte (geste humain d'un admin, jamais automatique). */
async function deleteUserAccount(user: { id: string; profilePhoto: string | null }): Promise<void> {
  // La photo en base part avec l'utilisateur (ProfilePhoto est en cascade).
  // Ce nettoyage ne concerne que les photos d'avant la bascule, encore
  // présentes sur le disque.
  if (user.profilePhoto) {
    const photoPath = path.join(process.cwd(), user.profilePhoto.replace(/^\//, ""));
    if (fs.existsSync(photoPath)) fs.unlinkSync(photoPath);
  }
  // Son dossier de pièces reste dans le Drive : les admins seront prévenus de
  // l'effacer à la main (onglet « Pièces »), une fois la suppression réussie.
  // Un échec de l'avis ne bloque rien : le dossier apparaît dans l'onglet.
  const folderNotice = await prepareDeletedAccountNotice(user.id).catch((err) => {
    console.error("[PIECES] Dossier du compte supprimé non lu:", err);
    return null;
  });
  await storage.deleteUser(user.id);
  await folderNotice?.().catch((err) => console.error("[PIECES] Avis de dossier à effacer non créé:", err));
  // Its open sessions go too (deserializeUser would refuse them anyway).
  await destroyUserSessions(user.id);
}

/**
 * Who paid for a purchase line, for the history. Only purchases have one, and
 * the name frozen at purchase time when the payer's account was deleted. The
 * payer's id never leaves the server: `isMe` is computed here.
 */
function purchasedByOf(
  entry: { type: string; paymentRecord: LedgerPayment | null },
  viewerId: string,
): CreditPurchaser | null {
  if (entry.type !== "PURCHASE" || !entry.paymentRecord) return null;
  const payer = entry.paymentRecord.user;
  if (!payer) {
    const name = entry.paymentRecord.buyerName;
    return name ? { name, isMe: false } : null;
  }
  return { name: `${payer.firstName} ${payer.lastName}`, isMe: payer.id === viewerId };
}

/**
 * Credits a purchase read from the payment provider, once. Called by the
 * webhook and by the success page, possibly at the same time: the unique
 * payment id in base makes the second one a no-op ("already"), and only the
 * one that credits sends the confirmation e-mails.
 *
 * Throws only on a passing error (database down): the caller answers 500.
 */
async function recordPaidPurchase(
  payment: ProviderPayment,
): Promise<"credited" | "already" | "not_paid" | "ignored"> {
  if (payment.status !== "paid") return "not_paid";
  if (!payment.metadata) {
    // Not created by our checkout (e.g. a payment made by hand in Mollie).
    console.error(`[PAYMENT] Paiement ${payment.externalId} sans métadonnées Lyannaj : ignoré.`);
    return "ignored";
  }
  if (await storage.getPaymentByExternalId(payment.externalId)) return "already";
  if (payment.refunded) {
    // Refunded before we could credit it (e.g. webhook failed, then refund).
    console.error(`[PAYMENT] Paiement ${payment.externalId} remboursé avant crédit : non crédité.`);
    return "ignored";
  }

  const { seniorId, offerId, purchasedByUserId, earlyStartRequested } = payment.metadata;
  const offer = findCreditOffer(offerId);
  if (!offer) {
    await alertPaymentNotCredited(payment, `offre inconnue « ${offerId} »`);
    return "ignored";
  }
  // The amount is set by our server at checkout; a mismatch means the offer
  // price changed in between or something is wrong: a human checks.
  if (Math.abs(payment.amountPaidEuros - offer.priceEuros) > 0.001) {
    await alertPaymentNotCredited(
      payment,
      `montant inattendu : ${payment.amountPaidEuros} € payés, ${offer.priceEuros} € attendus pour « ${offer.label} »`,
    );
    return "ignored";
  }

  try {
    await storage.createPayment({
      userId: purchasedByUserId,
      amount: payment.amountPaidEuros,
      label: `Achat en ligne — ${offer.label}`,
      credits: offer.credits,
      creditSeniorId: seniorId,
      triggeredById: purchasedByUserId,
      externalPaymentId: payment.externalId,
      // The buyer ticked the box before paying (L221-25): proof of the
      // express request, recorded when the contract is concluded.
      earlyStartRequestedAt: earlyStartRequested ? new Date() : null,
    });
  } catch (err: any) {
    // The webhook and the success page arrived together: the other one credited.
    if (err?.code === "P2002") return "already";
    // Payer or senior deleted between payment and crediting: retrying will not
    // help, an admin must refund by hand.
    if (err?.code === "P2003" || err?.code === "P2025") {
      await alertPaymentNotCredited(payment, "compte du senior ou du payeur supprimé entre-temps");
      return "ignored";
    }
    throw err;
  }

  try {
    const balance = await storage.getCreditBalance(seniorId);
    // Confirmation on a durable medium with the withdrawal terms (L221-13).
    const withdrawalInfo = {
      deadlineLabel: fmtDayLongMonthYear(withdrawalDeadline(new Date())),
      withdrawUrl: `${getPublicBaseUrl()}/mes-ateliers`,
      earlyStartRequested,
    };
    const recipients = purchasedByUserId === seniorId ? [seniorId] : [seniorId, purchasedByUserId];
    for (const id of recipients) {
      const person = await storage.getUser(id);
      if (!person) continue;
      await sendEmail({
        to: person.email,
        subject: `Confirmation de votre achat — ${PLATFORM_NAME}`,
        htmlContent: getCreditPurchaseConfirmedEmailHtml(`${person.firstName} ${person.lastName}`, offer.label, balance, withdrawalInfo),
      });
    }
  } catch (emailErr) {
    console.error("[PAYMENT] Échec envoi email:", emailErr);
  }
  return "credited";
}

/**
 * Money received but no credits given: tell the team (Signalements tab), once
 * per payment, so someone credits or refunds by hand. A log alone would go
 * unnoticed, and the provider will not call again (we answered 200).
 */
async function alertPaymentNotCredited(payment: ProviderPayment, why: string): Promise<void> {
  const message =
    `Paiement ${payment.externalId} encaissé (${payment.amountPaidEuros} €) mais non crédité : ${why}. ` +
    `Remboursement manuel nécessaire (ou crédit manuel si c'est justifié). ` +
    `Senior ${payment.metadata?.seniorId ?? "?"}, payeur ${payment.metadata?.purchasedByUserId ?? "?"}.`;
  console.error(`[PAYMENT] ${message}`);
  try {
    // A report needs an existing author: the payer, or an admin if the payer is gone.
    const payer = payment.metadata ? await storage.getUser(payment.metadata.purchasedByUserId) : undefined;
    const reporterId = payer?.id ?? (await storage.getAdmins())[0]?.id;
    if (!reporterId) return;
    await storage.createReportOnceForKey(payment.externalId, {
      reporterId,
      reason: PAYMENT_NOT_CREDITED_REASON,
      message,
    });
  } catch (err) {
    console.error("[PAYMENT] Signalement à l'équipe impossible:", err);
  }
}

/** False for a local address Mollie cannot call (localhost, 127.0.0.1, *.local). */
function isPublicUrl(url: string): boolean {
  const host = new URL(url).hostname;
  return !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(host) && !host.endsWith(".local");
}

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {

  // Pièces justificatives des jeunes (server/documents-routes.ts).
  registerDocumentRoutes(app);

  /**
   * Sonde de santé pour l'hébergeur (Render : Health Check Path).
   * Publique et sans effet de bord.
   *
   * Ne touche PAS la base : Render appelle cette route toutes les quelques
   * secondes. Une requête SQL ici empêchait Neon de se mettre en veille
   * (compute allumé 24 h/24, quota gratuit épuisé, site coupé le 2026-12-20).
   * Pour vérifier la base à la main : /api/health/db.
   */
  app.get("/api/health", (_req, res) => {
    res.status(200).json({ status: "ok" });
  });

  /**
   * Vérification manuelle de la base (diagnostic). Ne jamais la brancher sur
   * une sonde automatique fréquente : elle réveille Neon à chaque appel.
   */
  app.get("/api/health/db", async (_req, res) => {
    try {
      await pool.query("SELECT 1");
      res.status(200).json({ status: "ok", database: "up" });
    } catch (err) {
      console.error("[HEALTH] Base de données injoignable:", err);
      res.status(503).json({ status: "error", database: "down" });
    }
  });

  /**
   * Comptes de démonstration pour la page d'accueil, tant que Mollie est en
   * mode test. La condition est la clé "test_" : le jour où la clé live_ est
   * posée sur Render, la liste devient vide sans rien d'autre à retirer.
   * Liste fixe (jamais lue en base) et sans compte admin.
   */
  app.get("/api/test-accounts", (_req, res) => {
    const testMode = !!env.MOLLIE_API_KEY?.startsWith("test_");
    res.json(
      testMode ? { password: TEST_ACCOUNT_PASSWORD, accounts: TEST_ACCOUNTS } : { password: null, accounts: [] },
    );
  });

  app.post("/api/auth/register", registerLimiter, uploadSinglePhoto("photo"), async (req, res) => {
    try {
      const body = typeof req.body.data === "string" ? JSON.parse(req.body.data) : req.body;
      const parsed = insertUserSchema.safeParse(body);
      if (!parsed.success) {
        return res.status(400).json({
          message: "Données invalides",
          errors: parsed.error.flatten().fieldErrors,
        });
      }

      const data = parsed.data;

      const existing = await storage.getUserByEmail(data.email.toLowerCase().trim());
      if (existing) {
        return res.status(409).json({ message: "Cet email est déjà utilisé" });
      }

      let photo: { data: Buffer; mimeType: string; filename: string } | null = null;
      if (req.file) {
        try {
          photo = await validateAndProcessImage(req.file.buffer);
        } catch (validationErr: any) {
          return res.status(400).json({ message: validationErr.message });
        }
      }

      const hashedPassword = await bcrypt.hash(data.password, 10);
      const validationToken = crypto.randomUUID();
      const validationExpiry = new Date(Date.now() + VALIDATION_TOKEN_TTL_MS);

      // acceptTerms is checked by the schema; it is not a column.
      const { categoryIds, birthDate, acceptTerms: _acceptTerms, ...userData } = data;

      const user = await storage.createUser({
        ...userData,
        email: userData.email.toLowerCase().trim(),
        password: hashedPassword,
        birthDate: birthDate ? new Date(birthDate) : null,
        status: "PENDING_VALIDATION",
        role: userData.role,
        validationToken,
        validationExpiry,
      });

      if (photo) {
        await storage.replaceProfilePhoto(user.id, photo);
      }

      if (categoryIds && categoryIds.length > 0) {
        for (const categoryId of categoryIds) {
          await storage.createUserCategory(user.id, categoryId);
        }
      }

      const baseUrl = getPublicBaseUrl();
      const validationUrl = `${baseUrl}/api/validate?token=${validationToken}`;
      const userName = `${user.firstName} ${user.lastName}`;

      if (process.env.NODE_ENV !== "production") {
        console.log(`[DEV] Lien de validation pour ${data.email} : ${validationUrl}`);
      }

      // The account exists from here on: an e-mail failure must not answer
      // "erreur", or a retry would hit "adresse déjà utilisée".
      let emailSent = true;
      try {
        await sendEmail({
          to: data.validatorEmail,
          subject: `${PLATFORM_NAME} - Validation d'inscription de ${userName}`,
          htmlContent: getValidationEmailHtml(null, userName, validationUrl, user.role === "SENIOR"),
        });
      } catch (emailErr) {
        emailSent = false;
        console.error("[REGISTER] Validation e-mail not sent:", emailErr);
      }

      // The person who registered gets their own e-mail: "registration
      // received" + a link proving the address is theirs (non-blocking).
      await sendEmailConfirmation(user, user.role === "SENIOR" ? "aidant" : "professeur");

      return res.status(201).json({
        message: emailSent
          ? `Inscription réussie ! Un e-mail a été envoyé à ${user.role === "SENIOR" ? "votre personne de confiance" : "votre professeur"} pour valider votre compte.`
          : "Inscription enregistrée, mais l'e-mail de validation n'a pas pu être envoyé.",
        emailSent,
      });
    } catch (err) {
      console.error("[REGISTER] Error:", err);
      return res.status(500).json({ message: "Erreur lors de l'inscription" });
    }
  });

  app.post("/api/auth/login", loginLimiter, (req, res, next) => {
    passport.authenticate("local", async (err: any, user: Express.User | false, info: { message: string }) => {
      if (err) {
        return res.status(500).json({ message: "Erreur interne" });
      }
      if (!user) {
        return res.status(401).json({ message: info?.message || "Identifiants incorrects" });
      }
      try {
        await new Promise<void>((resolve, reject) =>
          req.session.regenerate((sessionErr) => (sessionErr ? reject(sessionErr) : resolve()))
        );
      } catch {
        return res.status(500).json({ message: "Erreur de session" });
      }
      req.logIn(user, async (loginErr) => {
        if (loginErr) {
          return res.status(500).json({ message: "Erreur de session" });
        }
        let hasPendingFeedback = false;
        try {
          const pending = await storage.getPendingFeedbackInterventions(user.id);
          hasPendingFeedback = pending.some((intervention) => {
            const isSenior = intervention.relation.seniorId === user.id;
            if (isSenior && intervention.seniorRating !== null) return false;
            if (!isSenior && intervention.juniorRating !== null) return false;
            return true;
          });
        } catch (_e) {}
        return res.json({ user, hasPendingFeedback });
      });
    })(req, res, next);
  });

  app.post("/api/auth/logout", (req, res) => {
    req.logout((err) => {
      if (err) {
        return res.status(500).json({ message: "Erreur lors de la déconnexion" });
      }
      res.json({ message: "Déconnecté" });
    });
  });

  app.get("/api/auth/me", (req, res) => {
    if (!req.isAuthenticated()) {
      return res.status(401).json({ message: "Non authentifié" });
    }
    res.json({ user: req.user });
  });

  app.patch("/api/auth/me", requireAuth, async (req, res) => {
    try {
      const { updateProfileSchema } = await import("@shared/schema");
      const parsed = updateProfileSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Données invalides", errors: parsed.error.flatten() });
      }
      const updated = await storage.updateUser(req.user!.id, parsed.data);
      // Same shape as GET /api/auth/me: never the internal columns
      // (validatorEmail, inactivityWarnedAt...). The session reloads the user
      // from the database on each request, so no req.login() is needed.
      res.json({ user: mapUserToSession(updated) });
    } catch (err) {
      res.status(500).json({ message: "Erreur lors de la mise à jour du profil" });
    }
  });

  app.patch("/api/auth/me/password", requireAuth, async (req, res) => {
    try {
      const parsed = changePasswordSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Données invalides", errors: parsed.error.flatten() });
      }
      const user = await storage.getUser(req.user!.id);
      if (!user) return res.status(404).json({ message: "Utilisateur non trouvé" });

      const valid = await bcrypt.compare(parsed.data.currentPassword, user.password);
      if (!valid) {
        return res.status(400).json({ message: "Mot de passe actuel incorrect" });
      }

      const hashed = await bcrypt.hash(parsed.data.newPassword, 10);
      await storage.updateUser(user.id, { password: hashed });
      // Other devices are logged out (a leaked password stops working there
      // too); the current one stays connected.
      await destroyUserSessions(user.id, req.sessionID);
      res.json({ message: "Mot de passe modifié" });
    } catch (err) {
      console.error("[CHANGE_PASSWORD] Error:", err);
      res.status(500).json({ message: "Erreur lors du changement de mot de passe" });
    }
  });

  // Réponse identique que le compte existe ou non : ne pas révéler quels
  // e-mails sont inscrits. Seuls les comptes actifs reçoivent un lien (les
  // autres ne peuvent de toute façon pas se connecter).
  const FORGOT_PASSWORD_MESSAGE =
    "Si un compte actif existe avec cet email, un lien pour choisir un nouveau mot de passe vient d'être envoyé.";

  app.post("/api/auth/forgot-password", forgotPasswordLimiter, async (req, res) => {
    const parsed = forgotPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Email invalide" });
    }
    try {
      const user = await storage.getUserByEmail(parsed.data.email);
      if (user && user.status === "ACTIVE") {
        const token = await createPasswordResetToken(user.id);
        // URL fixe (BASE_URL), jamais dérivée des en-têtes de la requête : un
        // en-tête Host falsifié enverrait sinon le jeton vers un autre site.
        const resetUrl = `${getPublicBaseUrl()}/reinitialiser-mot-de-passe?token=${token}`;
        if (env.NODE_ENV === "development") {
          console.log(`[DEV] Lien de réinitialisation pour ${user.email} : ${resetUrl}`);
        }
        await sendEmail({
          to: user.email,
          subject: `${PLATFORM_NAME} - Choisir un nouveau mot de passe`,
          htmlContent: getPasswordResetEmailHtml(user.firstName, resetUrl),
        });
      }
      return res.json({ message: FORGOT_PASSWORD_MESSAGE });
    } catch (err) {
      // Même réponse en cas d'échec d'envoi : un message différent révélerait
      // que le compte existe.
      console.error("[FORGOT_PASSWORD] Error:", err);
      return res.json({ message: FORGOT_PASSWORD_MESSAGE });
    }
  });

  app.post("/api/auth/reset-password", resetPasswordLimiter, async (req, res) => {
    const parsed = resetPasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Données invalides", errors: parsed.error.flatten().fieldErrors });
    }
    try {
      const hashed = await bcrypt.hash(parsed.data.password, 10);
      const result = await resetPasswordWithToken(parsed.data.token, hashed);
      if (!result.ok) {
        return res.status(400).json({
          message: result.reason === "expired"
            ? "Ce lien a expiré. Faites une nouvelle demande."
            : "Ce lien n'est plus valide. Faites une nouvelle demande.",
          reason: result.reason,
        });
      }
      return res.json({ message: "Mot de passe modifié. Vous pouvez vous connecter." });
    } catch (err) {
      console.error("[RESET_PASSWORD] Error:", err);
      return res.status(500).json({ message: "Erreur lors du changement de mot de passe" });
    }
  });

  // Click on "Confirmer mon adresse" (page /confirmer-email). No login needed:
  // the link may be opened on another device. The signed token is the proof;
  // it must still name the account's current address.
  app.post("/api/auth/verify-email", async (req, res) => {
    const parsed = verifyEmailSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Lien incomplet", reason: "invalid" });
    }
    try {
      const check = readEmailVerificationToken(parsed.data.token);
      if (!check.ok) {
        return res.status(400).json({
          message: check.reason === "expired"
            ? "Ce lien a expiré. Connectez-vous pour en recevoir un nouveau."
            : "Ce lien n'est pas valide.",
          reason: check.reason,
        });
      }
      const user = await storage.getUser(check.userId);
      if (!user || user.email.toLowerCase() !== check.email) {
        return res.status(400).json({ message: "Ce lien n'est pas valide.", reason: "invalid" });
      }
      // Idempotent: a second click keeps the first date.
      if (!user.emailVerifiedAt) {
        await storage.updateUser(user.id, { emailVerifiedAt: new Date() });
      }
      return res.json({ message: "Adresse e-mail confirmée", accountActive: user.status === "ACTIVE" });
    } catch (err) {
      console.error("[VERIFY_EMAIL] Error:", err);
      return res.status(500).json({ message: "Erreur lors de la confirmation" });
    }
  });

  // From the reminder banner: a new link to the logged-in account's address.
  app.post("/api/auth/verify-email/resend", requireAuth, verifyEmailResendLimiter, async (req, res) => {
    try {
      const user = await storage.getUser(req.user!.id);
      if (!user) return res.status(404).json({ message: "Utilisateur non trouvé" });
      if (user.emailVerifiedAt) {
        return res.json({ message: "Votre adresse e-mail est déjà confirmée.", alreadyVerified: true });
      }
      const sent = await sendEmailConfirmation(user, null);
      if (!sent) {
        return res.status(502).json({ message: "L'e-mail n'a pas pu être envoyé. Réessayez plus tard." });
      }
      return res.json({ message: `Un lien de confirmation vient d'être envoyé à ${user.email}.` });
    } catch (err) {
      console.error("[VERIFY_EMAIL_RESEND] Error:", err);
      return res.status(500).json({ message: "Erreur lors de l'envoi" });
    }
  });

  app.get("/api/auth/me/categories", requireAuth, async (req, res) => {
    try {
      const userCategories = await storage.getUserCategories(req.user!.id);
      res.json({ categoryIds: userCategories.map((uc) => uc.categoryId) });
    } catch (err) {
      res.status(500).json({ message: "Erreur lors de la récupération des ateliers" });
    }
  });

  app.patch("/api/auth/me/categories", requireAuth, async (req, res) => {
    try {
      const parsed = updateUserCategoriesSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Données invalides", errors: parsed.error.flatten() });
      }
      // One transaction: a failure can no longer leave the user with a
      // partial or empty list of ateliers.
      const ok = await storage.replaceUserCategories(req.user!.id, parsed.data.categoryIds);
      if (!ok) {
        return res.status(400).json({ message: "Atelier inconnu" });
      }
      res.json({ categoryIds: [...new Set(parsed.data.categoryIds)] });
    } catch (err) {
      console.error("[UPDATE_MY_CATEGORIES] Error:", err);
      res.status(500).json({ message: "Erreur lors de la mise à jour des ateliers" });
    }
  });

  app.post("/api/auth/me/photo", requireAuth, uploadSinglePhoto("photo"), async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({ message: "Aucun fichier envoyé" });
      }
      let photo: { data: Buffer; mimeType: string; filename: string };
      try {
        photo = await validateAndProcessImage(req.file.buffer);
      } catch (validationErr: any) {
        return res.status(400).json({ message: validationErr.message });
      }
      const user = req.user!;
      // L'upsert de replaceProfilePhoto remplace l'ancienne photo : rien à
      // supprimer sur disque, et pas de résidu possible.
      const updated = await storage.replaceProfilePhoto(user.id, photo);
      const safeUser = sanitizeUser(updated);
      req.login(safeUser, (err) => {
        if (err) return res.status(500).json({ message: "Erreur session" });
        res.json({ user: safeUser });
      });
    } catch (err) {
      console.error("[PHOTO_UPLOAD] Error:", err);
      res.status(500).json({ message: "Erreur lors de l'upload de la photo" });
    }
  });

  app.delete("/api/auth/me/photo", requireAuth, async (req, res) => {
    try {
      const user = req.user!;
      const updated = await storage.deleteProfilePhoto(user.id);
      const safeUser = sanitizeUser(updated);
      req.login(safeUser, (err) => {
        if (err) return res.status(500).json({ message: "Erreur session" });
        res.json({ user: safeUser });
      });
    } catch (err) {
      console.error("[PHOTO_DELETE] Error:", err);
      res.status(500).json({ message: "Erreur lors de la suppression de la photo" });
    }
  });

  const VALID_PHOTO_FILENAME = /^[a-f0-9-]{36}\.(jpg|jpeg|png|webp)$/i;
  const PHOTO_CONTENT_TYPES: Record<string, string> = {
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
  };

  app.get("/api/photos/:filename", requireAuth, async (req, res) => {
    try {
      const filename = getParam(req, "filename");
      // Le nom doit être exactement un UUID suivi d'une extension connue :
      // c'est ce qui rend impossible toute traversée de répertoire pour les
      // photos encore servies depuis le disque.
      if (!VALID_PHOTO_FILENAME.test(filename)) {
        return res.status(400).json({ message: "Nom de fichier invalide" });
      }

      const enTetesImage = (contentType: string) => {
        res.setHeader("Content-Type", contentType);
        // Empêche un navigateur de réinterpréter le contenu autrement que
        // comme une image.
        res.setHeader("X-Content-Type-Options", "nosniff");
        // `private` : la photo est réservée aux utilisateurs authentifiés,
        // aucun cache partagé ne doit la conserver.
        res.setHeader("Cache-Control", "private, max-age=3600");
        res.setHeader("Content-Disposition", "inline");
      };

      const photo = await storage.getProfilePhotoByFilename(filename);
      if (photo) {
        enTetesImage(photo.mimeType);
        return res.send(photo.data);
      }

      // Photos d'avant la bascule en base : encore sur le disque tant que le
      // script de migration n'a pas tourné. À retirer une fois la migration
      // faite sur tous les environnements.
      const filePath = path.join(process.cwd(), "uploads", filename);
      if (fs.existsSync(filePath)) {
        const ext = path.extname(filename).toLowerCase().slice(1);
        enTetesImage(PHOTO_CONTENT_TYPES[ext] || "application/octet-stream");
        return res.sendFile(filePath);
      }

      return res.status(404).json({ message: "Photo non trouvée" });
    } catch (err) {
      console.error("[PHOTO_SERVE] Error:", err);
      return res.status(500).json({ message: "Erreur lors du chargement de la photo" });
    }
  });

  app.get("/api/favorites", requireAuth, async (req, res) => {
    try {
      const user = req.user!;
      if (user.role !== "SENIOR") {
        return res.status(403).json({ message: "Réservé aux seniors" });
      }
      const juniorIds = await storage.getFavoriteJuniorIds(user.id);
      res.json(juniorIds);
    } catch (err) {
      console.error("[FAVORITES] Error:", err);
      res.status(500).json({ message: "Erreur lors du chargement des favoris" });
    }
  });

  app.post("/api/favorites/:juniorId", requireAuth, async (req, res) => {
    try {
      const user = req.user!;
      if (user.role !== "SENIOR") {
        return res.status(403).json({ message: "Réservé aux seniors" });
      }
      const junior = await storage.getUser(getParam(req, "juniorId"));
      if (!junior || junior.role !== "JUNIOR") {
        return res.status(404).json({ message: "Jeune non trouvé" });
      }
      const favorite = await storage.addFavorite(user.id, getParam(req, "juniorId"));
      res.status(201).json(favorite);
    } catch (err) {
      console.error("[FAVORITE_ADD] Error:", err);
      res.status(500).json({ message: "Erreur lors de l'ajout du favori" });
    }
  });

  app.delete("/api/favorites/:juniorId", requireAuth, async (req, res) => {
    try {
      const user = req.user!;
      if (user.role !== "SENIOR") {
        return res.status(403).json({ message: "Réservé aux seniors" });
      }
      await storage.removeFavorite(user.id, getParam(req, "juniorId"));
      res.json({ message: "Favori supprimé" });
    } catch (err) {
      console.error("[FAVORITE_REMOVE] Error:", err);
      res.status(500).json({ message: "Erreur lors de la suppression du favori" });
    }
  });

  app.get("/api/categories", async (_req, res) => {
    try {
      const categories = await storage.getCategories();
      res.json(categories);
    } catch (err) {
      res.status(500).json({ message: "Erreur lors du chargement des catégories" });
    }
  });

  app.get("/api/notifications/count", requireAuth, async (req, res) => {
    try {
      const count = await storage.getUnreadNotificationCount(req.user!.id);
      res.json({ count });
    } catch (err) {
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.get("/api/notifications", requireAuth, async (req, res) => {
    try {
      const notifications = await storage.getNotifications(req.user!.id);
      res.json(notifications);
    } catch (err) {
      res.status(500).json({ message: "Erreur" });
    }
  });

  // GET = simple redirection vers la page de confirmation côté client, SANS
  // effet de bord. Indispensable : les scanners antivirus / proxys de messagerie
  // préchargent les liens des emails ; si ce GET validait le compte, le token
  // serait consommé avant que le référent ne clique → inscription cassée.
  // La validation réelle se fait via POST /api/validate (action humaine).
  app.get("/api/validate", (req, res) => {
    const token = typeof req.query.token === "string" ? req.query.token : "";
    if (!token) {
      return res.redirect("/validation-error?reason=invalid");
    }
    return res.redirect(`/validate?token=${encodeURIComponent(token)}`);
  });

  /** Pending, unexpired account behind a validation token — or the error to send. */
  async function pendingUserForToken(token: string) {
    const user = token ? await storage.getUserByValidationToken(token) : null;
    if (!user || user.status !== "PENDING_VALIDATION") {
      return { user: null, error: { status: 404, body: { message: "Lien invalide ou déjà utilisé", reason: "invalid" } } };
    }
    if (user.validationExpiry && user.validationExpiry.getTime() < Date.now()) {
      return { user: null, error: { status: 410, body: { message: "Lien expiré", reason: "expired" } } };
    }
    return { user, error: null };
  }

  /**
   * Teacher side of a junior's validation link: does the address that
   * received it already have a TEACHER account (the junior is linked to it),
   * no account (the teacher can create one here), or another kind of account
   * (validation only, FEVES links by hand)?
   */
  async function teacherForValidator(validatorEmail: string | null) {
    const email = validatorEmail ? validatorEmail.toLowerCase().trim() : null;
    if (!email) return { email: null, account: "other" as const, teacher: null };
    const existing = await storage.getUserByEmail(email);
    if (!existing) return { email, account: "none" as const, teacher: null };
    if (existing.role === "TEACHER" && existing.status === "ACTIVE") {
      return { email, account: "teacher" as const, teacher: existing };
    }
    return { email, account: "other" as const, teacher: null };
  }

  /**
   * "Confirm your address" e-mail to the account's own address. Never throws:
   * the account already exists, an e-mail failure is logged, and the person
   * can ask for a new link from the banner once logged in.
   */
  async function sendEmailConfirmation(
    user: { id: string; email: string; firstName: string },
    pendingValidator: "aidant" | "professeur" | null,
  ): Promise<boolean> {
    // Fixed URL (BASE_URL), never from request headers. The link opens a page
    // where a click confirms: mail scanners pre-open links (see /api/validate).
    const confirmUrl = `${getPublicBaseUrl()}/confirmer-email?token=${encodeURIComponent(createEmailVerificationToken(user.id, user.email))}`;
    if (env.NODE_ENV === "development") {
      console.log(`[DEV] Lien de confirmation d'adresse pour ${user.email} : ${confirmUrl}`);
    }
    try {
      await sendEmail({
        to: user.email,
        subject: pendingValidator
          ? `${PLATFORM_NAME} - Inscription reçue : confirmez votre adresse e-mail`
          : `${PLATFORM_NAME} - Confirmez votre adresse e-mail`,
        htmlContent: getEmailConfirmationHtml(user.firstName, confirmUrl, pendingValidator),
      });
      return true;
    } catch (err) {
      console.error("[EMAIL_CONFIRMATION] Not sent:", err);
      return false;
    }
  }

  /**
   * "Your account is open" to the senior / junior once their registration is
   * validated. A junior is sent on to the documents FEVES needs (e-mail button
   * + in-app notification if nothing was deposited yet).
   */
  function sendAccountActivated(user: { id: string; email: string; firstName: string; role: string }) {
    const base = getPublicBaseUrl();
    const isJunior = user.role === "JUNIOR";
    sendEmail({
      to: user.email,
      subject: `${PLATFORM_NAME} - Votre compte est ouvert`,
      htmlContent: getAccountActivatedEmailHtml(user.firstName, `${base}/login`, isJunior ? `${base}${JUNIOR_PIECES_LINK}` : undefined),
    }).catch((err) => console.error("[ACCOUNT_ACTIVATED] E-mail not sent:", err));
    if (isJunior) {
      notifyJuniorPiecesToDeposit(user.id).catch((err) => console.error("[PIECES] Rappel au jeune non créé:", err));
    }
  }

  /**
   * The senior and their active aidants (the "foyer"), minus whoever acted:
   * they all follow the senior's meetings.
   */
  async function householdOf(seniorId: string, exceptId?: string): Promise<User[]> {
    const senior = await storage.getUser(seniorId);
    const aidants = (await storage.getReferentsBySeniorId(seniorId)).filter((a) => a.status === "ACTIVE");
    return [...(senior ? [senior] : []), ...aidants].filter((u) => u.id !== exceptId);
  }

  /** In-app notification, plus an e-mail when `email` is given (never blocks the response). */
  async function notifyMeetingUsers(
    users: User[],
    notice: { type: "SYSTEM" | "INTERVENTION_CONFIRMED" | "INTERVENTION_PROPOSED" | "RELATION_REQUEST"; title: string; message: string; link: string },
    email?: { subject: string; paragraphs: string[]; button: string },
  ) {
    for (const u of users) {
      await storage.createNotification({
        user: { connect: { id: u.id } },
        type: notice.type,
        title: notice.title,
        message: notice.message,
        link: notice.link,
      });
      if (email && u.email) {
        sendEmail({
          to: u.email,
          subject: `${PLATFORM_NAME} - ${email.subject}`,
          htmlContent: getMeetingNoticeEmailHtml(
            `${u.firstName} ${u.lastName}`,
            email.subject,
            email.paragraphs,
            email.button,
            `${getPublicBaseUrl()}${notice.link}`,
          ),
        }).catch(console.error);
      }
    }
  }

  async function notifyAdmins(
    title: string,
    message: string,
    link: string,
    email?: { about: string },
  ) {
    for (const admin of await storage.getAdmins()) {
      await storage.createNotification({ user: { connect: { id: admin.id } }, type: "SYSTEM", title, message, link });
      if (email) {
        sendEmail({
          to: admin.email,
          subject: `${PLATFORM_NAME} - ${title}`,
          htmlContent: getNewAdminNotificationEmailHtml(admin.firstName, email.about, message, `${getPublicBaseUrl()}${link}`),
        }).catch(console.error);
      }
    }
  }

  // Read-only: lets /validate show whose registration is being validated.
  // Senior: the trusted person may open their aidant space. Junior: the
  // teacher sees the whole profile (bio, ateliers, photo) before deciding.
  // Holding the (unguessable) token is the proof of being the addressee.
  app.get("/api/validate/info", async (req, res) => {
    try {
      const token = typeof req.query.token === "string" ? req.query.token : "";
      const found = await pendingUserForToken(token);
      if (!found.user) return res.status(found.error.status).json(found.error.body);
      const user = found.user;

      if (user.role === "JUNIOR") {
        const categories = await storage.getUserCategories(user.id);
        const teacher = await teacherForValidator(user.validatorEmail);
        return res.json({
          firstName: user.firstName,
          role: user.role,
          aidantEmail: null,
          canCreateAidant: false,
          student: {
            firstName: user.firstName,
            lastName: user.lastName,
            birthDate: user.birthDate ? user.birthDate.toISOString() : null,
            city: user.city,
            schoolName: user.schoolName,
            bio: user.bio,
            ateliers: categories.map((c) => c.category.name),
            hasPhoto: !!user.profilePhoto,
          },
          teacher: { email: teacher.email, account: teacher.account },
        });
      }

      const aidantEmail = user.role === "SENIOR" && user.validatorEmail ? user.validatorEmail.toLowerCase().trim() : null;
      const aidantAlreadyExists = aidantEmail ? !!(await storage.getUserByEmail(aidantEmail)) : false;
      return res.json({
        firstName: user.firstName,
        role: user.role,
        aidantEmail,
        canCreateAidant: !!aidantEmail && !aidantAlreadyExists,
      });
    } catch (err) {
      console.error("[VALIDATE INFO] Error:", err);
      return res.status(500).json({ message: "Erreur", reason: "invalid" });
    }
  });

  // Photo of the junior being validated: /api/photos needs a session, the
  // teacher has none yet. Same proof as /info: the pending token.
  app.get("/api/validate/photo", async (req, res) => {
    try {
      const token = typeof req.query.token === "string" ? req.query.token : "";
      const found = await pendingUserForToken(token);
      if (!found.user) return res.status(found.error.status).json(found.error.body);
      const key = found.user.profilePhoto;
      const photo = key ? await storage.getProfilePhotoByFilename(path.basename(key)) : null;
      if (!photo) return res.status(404).json({ message: "Photo non trouvée" });
      res.setHeader("Content-Type", photo.mimeType);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "private, no-store");
      return res.send(photo.data);
    } catch (err) {
      console.error("[VALIDATE PHOTO] Error:", err);
      return res.status(500).json({ message: "Erreur" });
    }
  });

  app.post("/api/validate", async (req, res) => {
    try {
      const parsed = validateRegistrationSchema.safeParse(req.body);
      if (!parsed.success) {
        const fieldErrors = parsed.error.flatten().fieldErrors;
        if (fieldErrors.token) {
          return res.status(400).json({ message: "Token manquant", reason: "invalid" });
        }
        return res.status(400).json({ message: "Données invalides", reason: "aidant_invalid", errors: fieldErrors });
      }
      const { token, aidant, teacher } = parsed.data;

      const user = await storage.getUserByValidationToken(token);
      if (!user) {
        return res.status(404).json({ message: "Lien invalide ou déjà utilisé", reason: "invalid" });
      }

      // Déjà validé (token consommé mais utilisateur actif) : idempotent.
      if (user.status === "ACTIVE") {
        return res.json({ message: "Compte déjà validé", aidantCreated: false });
      }

      if (user.validationExpiry && user.validationExpiry.getTime() < Date.now()) {
        return res.status(410).json({ message: "Lien expiré", reason: "expired" });
      }

      if (aidant) {
        // Only the trusted person of a senior may open an aidant space here,
        // and only with the address the link was sent to.
        if (user.role !== "SENIOR" || !user.validatorEmail) {
          return res.status(400).json({ message: "Création d'un espace aidant impossible pour ce compte", reason: "aidant_not_allowed" });
        }
        const email = user.validatorEmail.toLowerCase().trim();
        if (await storage.getUserByEmail(email)) {
          return res.status(409).json({ message: "Un compte existe déjà avec cette adresse e-mail", reason: "aidant_exists" });
        }
        const created = await storage.activateSeniorWithAidant(user.id, token, {
          email,
          password: await bcrypt.hash(aidant.password, 10),
          firstName: aidant.firstName,
          lastName: aidant.lastName,
        });
        if (!created) {
          return res.status(404).json({ message: "Lien invalide ou déjà utilisé", reason: "invalid" });
        }
        sendAccountActivated(user);
        return res.json({ message: "Compte validé, espace aidant créé", aidantCreated: true });
      }

      if (teacher && user.role !== "JUNIOR") {
        return res.status(400).json({ message: "Création d'un espace professeur impossible pour ce compte", reason: "teacher_not_allowed" });
      }

      if (user.role === "JUNIOR") {
        // The validator is the junior's teacher: validating links the junior
        // to their space (existing account, or created here with the address
        // the link was sent to — never one from the request).
        const found = await teacherForValidator(user.validatorEmail);
        if (teacher && found.account !== "none") {
          return res.status(409).json({ message: "Un compte existe déjà avec cette adresse e-mail", reason: "teacher_exists" });
        }
        const link = teacher
          ? {
              newTeacher: {
                email: found.email!,
                password: await bcrypt.hash(teacher.password, 10),
                firstName: teacher.firstName,
                lastName: teacher.lastName,
              },
            }
          : found.teacher
            ? { teacherId: found.teacher.id }
            : null;
        const result = await storage.activateJuniorWithTeacher(user.id, token, link);
        if (!result) {
          return res.status(404).json({ message: "Lien invalide ou déjà utilisé", reason: "invalid" });
        }
        sendAccountActivated(user);

        // FEVES' background control: told about every new teacher account,
        // and about a junior left without a teacher (to link by hand).
        const studentName = `${user.firstName} ${user.lastName}`;
        if (teacher && result.teacher) {
          await notifyAdmins(
            "Nouveau professeur inscrit",
            `${result.teacher.firstName} ${result.teacher.lastName} (${result.teacher.email}) a créé son espace professeur en validant ${studentName}, qui lui est rattaché(e).`,
            "/admin?tab=utilisateurs"
          );
        } else if (!result.teacher) {
          await notifyAdmins(
            "Élève validé sans professeur rattaché",
            `L'inscription de ${studentName} a été validée par ${user.validatorEmail ?? "une adresse inconnue"}, qui n'a pas d'espace professeur. Rattachez l'élève à son professeur si besoin.`,
            "/admin?tab=utilisateurs"
          );
        }
        return res.json({ message: "Compte validé", aidantCreated: false, teacherCreated: !!teacher, linked: !!result.teacher });
      }

      // Only a pending account: a suspended or banned one must not be
      // re-activated by an old link (atomic, like activateSeniorWithAidant).
      if (!(await storage.activatePendingUser(user.id, token))) {
        return res.status(404).json({ message: "Lien invalide ou déjà utilisé", reason: "invalid" });
      }
      sendAccountActivated(user);

      return res.json({ message: "Compte validé", aidantCreated: false });
    } catch (err: any) {
      // Same address registered between the check and the insert.
      if (err?.code === "P2002") {
        return res.status(409).json({ message: "Un compte existe déjà avec cette adresse e-mail", reason: "aidant_exists" });
      }
      console.error("[VALIDATE] Error:", err);
      return res.status(500).json({ message: "Erreur lors de la validation", reason: "invalid" });
    }
  });

  // « Ce n'est pas mon élève » : the addressee of the link refuses. The
  // account is suspended (never deleted automatically), the junior is told,
  // and FEVES can reactivate it from the admin if it was a mistake.
  app.post("/api/validate/refuse", async (req, res) => {
    try {
      const parsed = refuseRegistrationSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Token manquant", reason: "invalid" });
      const found = await pendingUserForToken(parsed.data.token);
      if (!found.user) return res.status(found.error.status).json(found.error.body);
      const user = found.user;

      if (!(await storage.refusePendingUser(user.id, parsed.data.token))) {
        return res.status(404).json({ message: "Lien invalide ou déjà utilisé", reason: "invalid" });
      }

      const userName = `${user.firstName} ${user.lastName}`;
      await notifyAdmins(
        "Inscription refusée",
        `${user.validatorEmail ?? "Le valideur"} a refusé l'inscription de ${userName}. Le compte est suspendu : réactivez-le si c'est une erreur.`,
        "/admin?tab=utilisateurs"
      );
      sendEmail({
        to: user.email,
        subject: `${PLATFORM_NAME} - Inscription non validée`,
        htmlContent: getRegistrationRefusedEmailHtml(userName, CONTACT_EMAIL),
      }).catch(console.error);

      return res.json({ message: "Inscription refusée" });
    } catch (err) {
      console.error("[VALIDATE REFUSE] Error:", err);
      return res.status(500).json({ message: "Erreur", reason: "invalid" });
    }
  });

  app.patch("/api/notifications/read-all", requireAuth, async (req, res) => {
    try {
      await storage.markAllNotificationsRead(req.user!.id);
      res.json({ message: "Toutes les notifications ont été marquées comme lues" });
    } catch (err) {
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.patch("/api/notifications/:id/read", requireAuth, async (req, res) => {
    try {
      const notifications = await storage.getNotifications(req.user!.id);
      const owns = notifications.some((n) => n.id === getParam(req, "id"));
      if (!owns) {
        return res.status(403).json({ message: "Accès refusé" });
      }
      const notification = await storage.markNotificationRead(getParam(req, "id"));
      res.json(notification);
    } catch (err) {
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.post("/api/auth/resend-validation", resendValidationLimiter, async (req, res) => {
    try {
      const { email } = req.body;
      if (!email || typeof email !== "string") {
        return res.status(200).json({ message: "Si un compte en attente existe avec cet email, un nouveau lien de validation a été envoyé." });
      }

      const user = await storage.getUserByEmail(email.trim().toLowerCase());

      if (user && user.status === "PENDING_VALIDATION" && user.validatorEmail) {
        const newToken = crypto.randomUUID();

        await storage.updateUser(user.id, {
          validationToken: newToken,
          validationExpiry: new Date(Date.now() + VALIDATION_TOKEN_TTL_MS),
        });

        const baseUrl = getPublicBaseUrl();
        const validationUrl = `${baseUrl}/api/validate?token=${newToken}`;

        if (process.env.NODE_ENV !== "production") {
          console.log(`[DEV] Lien de validation renvoyé pour ${user.email} : ${validationUrl}`);
        }

        const userName = `${user.firstName} ${user.lastName}`;
        await sendEmail({
          to: user.validatorEmail,
          subject: `${PLATFORM_NAME} - Nouvelle demande de validation d'inscription de ${userName}`,
          htmlContent: getValidationEmailHtml(null, userName, validationUrl, user.role === "SENIOR"),
        });
      }

      return res.status(200).json({ message: "Si un compte en attente existe avec cet email, un nouveau lien de validation a été envoyé." });
    } catch (err) {
      console.error("[resend-validation] Erreur:", err);
      return res.status(200).json({ message: "Si un compte en attente existe avec cet email, un nouveau lien de validation a été envoyé." });
    }
  });

  // ==================== MATCHING ====================

  app.get("/api/matching/suggestions", requireAuth, async (req, res) => {
    try {
      const user = req.user!;
      if (user.role === "ADMIN") {
        return res.status(400).json({ message: "Les administrateurs n'ont pas de suggestions de matching" });
      }
      const suggestions = await storage.getMatchingSuggestions(user.id);
      const favoriteIds = user.role === "SENIOR"
        ? new Set(await storage.getFavoriteJuniorIds(user.id))
        : new Set<string>();
      const sanitized = suggestions.map((s) => ({
        // No relation yet: first name + initial, no e-mail nor date of birth.
        user: counterpartProfile(s.user, { fullName: false }),
        commonCategories: s.commonCategories,
        isRecommended: s.isRecommended,
        isFavorite: favoriteIds.has(s.user.id),
      }));
      res.json(sanitized);
    } catch (err) {
      console.error("[MATCHING] Error:", err);
      res.status(500).json({ message: "Erreur lors du chargement des suggestions" });
    }
  });

  // ==================== RELATIONS ====================

  app.get("/api/relations", requireAuth, async (req, res) => {
    try {
      const relations = await storage.getRelationsByUser(req.user!.id);
      const sanitized = relations.map((r) => ({
        ...r,
        ...relationSidesFor(req.user!, r),
        interventions: (r.interventions || []).map((i) =>
          scopeInterventionFeedback(i, req.user!.role as Role, req.user!.id, r.seniorId)
        ),
      }));
      res.json(sanitized);
    } catch (err) {
      console.error("[RELATIONS] Error:", err);
      res.status(500).json({ message: "Erreur lors du chargement des relations" });
    }
  });

  app.get("/api/relations/:id", requireAuth, async (req, res) => {
    try {
      const relation = await storage.getRelationWithUsers(getParam(req, "id"));
      if (!relation) {
        return res.status(404).json({ message: "Relation non trouvée" });
      }
      const userId = req.user!.id;
      const linkedSeniorId = req.user!.role === "REFERENT_SENIOR" ? (req.user as any).linkedSeniorId : null;
      const isReferentOfSenior = linkedSeniorId !== null && relation.seniorId === linkedSeniorId;
      if (relation.seniorId !== userId && relation.juniorId !== userId && !isReferentOfSenior && req.user!.role !== "ADMIN") {
        return res.status(403).json({ message: "Accès refusé" });
      }
      res.json({
        ...relation,
        ...relationSidesFor(req.user!, relation),
        interventions: (relation.interventions || []).map((i) =>
          scopeInterventionFeedback(i, req.user!.role as Role, userId, relation.seniorId)
        ),
      });
    } catch (err) {
      console.error("[RELATION_DETAIL] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.post("/api/relations", requireAuth, async (req, res) => {
    try {
      const user = req.user!;
      if (user.role !== "SENIOR") {
        return res.status(403).json({ message: "Seuls les Seniors peuvent initier une demande de relation" });
      }

      const parsed = createRelationSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          message: "Données invalides",
          errors: parsed.error.flatten().fieldErrors,
        });
      }

      const { juniorId } = parsed.data;

      const junior = await storage.getUser(juniorId);
      if (!junior || junior.role !== "JUNIOR" || junior.status !== "ACTIVE") {
        return res.status(400).json({ message: "Junior introuvable ou inactif" });
      }

      const existing = await storage.getRelationBySeniorAndJunior(user.id, juniorId);
      if (existing) {
        return res.status(409).json({ message: "Une relation existe déjà avec ce Junior" });
      }

      const relation = await storage.createRelation(user.id, juniorId);

      // The junior has to answer: in-app and by e-mail.
      await notifyMeetingUsers(
        [junior],
        {
          type: "RELATION_REQUEST",
          title: "Nouvelle demande de relation",
          message: `${counterpartName(user)} souhaite démarrer une relation avec vous.`,
          link: `/relations/${relation.id}`,
        },
        {
          subject: "Nouvelle demande de relation",
          paragraphs: [
            `${counterpartName(user)} souhaite démarrer une relation avec vous.`,
            "Ouvrez la demande pour l'accepter ou la refuser.",
          ],
          button: "Voir la demande",
        },
      );

      res.status(201).json(relation);
    } catch (err) {
      console.error("[CREATE_RELATION] Error:", err);
      res.status(500).json({ message: "Erreur lors de la création de la relation" });
    }
  });

  app.patch("/api/relations/:id/accept", requireAuth, async (req, res) => {
    try {
      const relation = await storage.getRelation(getParam(req, "id"));
      if (!relation) {
        return res.status(404).json({ message: "Relation non trouvée" });
      }
      if (relation.juniorId !== req.user!.id) {
        return res.status(403).json({ message: "Seul le Junior peut accepter la demande" });
      }
      if (relation.status !== "PENDING") {
        return res.status(400).json({ message: "Cette demande ne peut plus être acceptée" });
      }

      const updated = await storage.updateRelationStatus(relation.id, "PENDING_FIRST_MEETING");

      await storage.createNotification({
        user: { connect: { id: relation.seniorId } },
        type: "RELATION_REQUEST",
        title: "Demande acceptée",
        message: `${counterpartName(req.user!)} a accepté votre demande de relation. Un administrateur va organiser la première rencontre.`,
        link: `/relations/${relation.id}`,
      });

      const senior = await storage.getUser(relation.seniorId);
      if (senior?.email) {
        const seniorName = `${senior.firstName} ${senior.lastName}`;
        // Relation not active yet: first name + initial (decision of 2026-12-01).
        const juniorName = counterpartName(req.user!);
        sendEmail({
          to: senior.email,
          subject: `${PLATFORM_NAME} - Votre demande de relation a été acceptée`,
          htmlContent: getRelationAcceptedEmailHtml(seniorName, juniorName, `${getPublicBaseUrl()}/relations/${relation.id}`),
        }).catch(console.error);
      }

      // FEVES organises the first meeting: the admins have work to do.
      const juniorFullName = `${req.user!.firstName} ${req.user!.lastName}`;
      const seniorFullName = senior ? `${senior.firstName} ${senior.lastName}` : "un sénior";
      await notifyAdmins(
        "Première rencontre à organiser",
        `${juniorFullName} a accepté la demande de ${seniorFullName}. La première rencontre est à organiser.`,
        "/admin",
        { about: `${seniorFullName} et ${juniorFullName}` },
      );

      res.json(updated);
    } catch (err) {
      console.error("[ACCEPT_RELATION] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.patch("/api/relations/:id/reject", requireAuth, async (req, res) => {
    try {
      const relation = await storage.getRelation(getParam(req, "id"));
      if (!relation) {
        return res.status(404).json({ message: "Relation non trouvée" });
      }
      if (relation.juniorId !== req.user!.id) {
        return res.status(403).json({ message: "Seul le Junior peut refuser la demande" });
      }
      if (relation.status !== "PENDING") {
        return res.status(400).json({ message: "Cette demande ne peut plus être refusée" });
      }

      const updated = await storage.updateRelationStatus(relation.id, "CLOSED");

      await storage.createNotification({
        user: { connect: { id: relation.seniorId } },
        type: "RELATION_REQUEST",
        title: "Demande refusée",
        message: `${counterpartName(req.user!)} a décliné votre demande de relation.`,
        link: `/relations/${relation.id}`,
      });

      res.json(updated);
    } catch (err) {
      console.error("[REJECT_RELATION] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.patch("/api/relations/:id/close", requireAuth, async (req, res) => {
    try {
      const relation = await storage.getRelation(getParam(req, "id"));
      if (!relation) {
        return res.status(404).json({ message: "Relation non trouvée" });
      }
      const userId = req.user!.id;
      if (relation.seniorId !== userId && relation.juniorId !== userId && req.user!.role !== "ADMIN") {
        return res.status(403).json({ message: "Accès refusé" });
      }
      if (relation.status === "CLOSED") {
        return res.status(400).json({ message: "Cette relation est déjà fermée" });
      }

      // Meetings still to come are cancelled with it, credits freed.
      const closed = await storage.closeRelation(relation.id, userId);
      if (!closed) {
        return res.status(400).json({ message: "Cette relation est déjà fermée" });
      }

      const n = closed.cancelled.length;
      const cancelledLine = n > 0
        ? ` ${n === 1 ? "La rencontre prévue est annulée" : `Les ${n} rencontres prévues sont annulées`}.`
        : "";
      const name = `${req.user!.firstName} ${req.user!.lastName}`;
      // An admin closing tells both people; otherwise, the other one.
      const toNotify = req.user!.role === "ADMIN" && userId !== relation.seniorId && userId !== relation.juniorId
        ? [relation.seniorId, relation.juniorId]
        : [relation.seniorId === userId ? relation.juniorId : relation.seniorId];
      const closedText = req.user!.role === "ADMIN"
        ? `L'équipe ${PLATFORM_NAME} a mis fin à la relation.${cancelledLine}`
        : `${name} a mis fin à la relation.${cancelledLine}`;
      const closedRecipients = (await Promise.all(toNotify.map((id) => storage.getUser(id)))).filter(
        (u): u is User => !!u
      );
      await notifyMeetingUsers(
        closedRecipients,
        { type: "SYSTEM", title: "Relation fermée", message: closedText, link: `/relations/${relation.id}` },
        { subject: "Relation fermée", paragraphs: [closedText], button: "Voir les détails" },
      );
      if (n > 0) {
        sendSSEEvent(relation.juniorId, "invalidate", { queryKey: ["/api/relations"] });
        sendSSEEvent(relation.seniorId, "invalidate", { queryKey: ["/api/relations"] });
      }

      res.json(closed.relation);
    } catch (err) {
      console.error("[CLOSE_RELATION] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // ==================== INTERVENTIONS ====================

  app.post("/api/relations/:relationId/interventions", requireAuth, async (req, res) => {
    try {
      const relation = await storage.getRelationWithUsers(getParam(req, "relationId"));
      if (!relation) {
        return res.status(404).json({ message: "Relation non trouvée" });
      }

      const user = req.user!;
      if (relation.status === "PENDING_FIRST_MEETING") {
        if (user.role !== "ADMIN") {
          return res.status(403).json({ message: "Seul un administrateur peut organiser la première rencontre" });
        }
      } else if (relation.status === "ACTIVE") {
        if (relation.seniorId !== user.id && user.role !== "ADMIN") {
          return res.status(403).json({ message: "Seul le Senior peut demander un atelier" });
        }
      } else {
        return res.status(400).json({ message: "La relation n'est pas dans un état permettant de créer une rencontre" });
      }

      const parsed = insertInterventionSchema.safeParse({
        ...req.body,
        relationId: getParam(req, "relationId"),
      });
      if (!parsed.success) {
        return res.status(400).json({
          message: "Données invalides",
          errors: parsed.error.flatten().fieldErrors,
        });
      }

      const scheduledDate = new Date(parsed.data.scheduledDate);
      if (Number.isNaN(scheduledDate.getTime())) {
        return res.status(400).json({ message: "Date invalide" });
      }

      const slotError = await validateSlot(relation.juniorId, scheduledDate, parsed.data.durationMinutes);
      if (slotError) {
        return res.status(400).json({ message: slotError });
      }

      const result = await createInterventionOrConflict(relation.juniorId, relation.seniorId, {
        relationId: parsed.data.relationId,
        scheduledDate,
        durationMinutes: parsed.data.durationMinutes,
        location: parsed.data.location,
        tasks: parsed.data.tasks,
      });
      if ("invalidDuration" in result) {
        return res.status(400).json({ message: WORKSHOP_DURATION_MESSAGE, errors: { durationMinutes: [WORKSHOP_DURATION_MESSAGE] } });
      }
      if ("noCredits" in result) {
        return res.status(402).json({ message: NO_CREDITS_MESSAGE, code: "INSUFFICIENT_CREDITS" });
      }
      if ("conflict" in result) {
        return res.status(400).json({ message: SLOT_CONFLICT_MESSAGE });
      }
      if ("locked" in result) {
        return res.status(409).json({ message: LOCK_CONTENTION_MESSAGE });
      }
      const intervention = result.intervention;

      await storage.createNotification({
        user: { connect: { id: relation.juniorId } },
        type: "INTERVENTION_PROPOSED",
        title: "Atelier demandé",
        message: `Un atelier vous est demandé pour le ${fmtDayNumeric(new Date(parsed.data.scheduledDate))} à ${fmtTime(new Date(parsed.data.scheduledDate))}.`,
        link: `/relations/${relation.id}`,
      });

      const junior = await storage.getUser(relation.juniorId);
      if (junior?.email) {
        const juniorName = `${junior.firstName} ${junior.lastName}`;
        const dateStr = `${fmtDayNumeric(new Date(parsed.data.scheduledDate))} à ${fmtTime(new Date(parsed.data.scheduledDate))}`;
        const locationStr = parsed.data.location || "Non précisé";
        sendEmail({
          to: junior.email,
          subject: `${PLATFORM_NAME} - Atelier demandé pour le ${dateStr}`,
          htmlContent: getInterventionProposedEmailHtml(juniorName, dateStr, locationStr, `${getPublicBaseUrl()}/relations/${relation.id}`),
        }).catch(console.error);
      }

      // The senior (and aidants) must be there: told unless they asked themselves.
      const requestedWhen = `${fmtDayNumeric(new Date(parsed.data.scheduledDate))} à ${fmtTime(new Date(parsed.data.scheduledDate))}`;
      const requestedBy = user.role === "ADMIN" ? `L'équipe ${PLATFORM_NAME}` : `${user.firstName} ${user.lastName}`;
      await notifyMeetingUsers(
        await householdOf(relation.seniorId, user.id),
        {
          type: "INTERVENTION_PROPOSED",
          title: "Atelier demandé",
          message: `${requestedBy} a demandé un atelier le ${requestedWhen}. Le jeune doit le confirmer.`,
          link: `/relations/${relation.id}`,
        },
        {
          subject: `Atelier demandé pour le ${fmtDayNumeric(new Date(parsed.data.scheduledDate))}`,
          paragraphs: [`${requestedBy} a demandé un atelier le ${requestedWhen}.`, "Vous recevrez un message quand le jeune l'aura confirmé."],
          button: "Voir les détails",
        },
      );

      res.status(201).json(intervention);
    } catch (err) {
      console.error("[CREATE_INTERVENTION] Error:", err);
      res.status(500).json({ message: "Erreur lors de la création de la rencontre" });
    }
  });

  app.patch("/api/interventions/:id/confirm", requireAuth, async (req, res) => {
    try {
      const intervention = await storage.getInterventionWithRelation(getParam(req, "id"));
      if (!intervention) {
        return res.status(404).json({ message: "Rencontre non trouvée" });
      }
      if (intervention.relation.juniorId !== req.user!.id) {
        return res.status(403).json({ message: "Seul le Junior peut confirmer la rencontre" });
      }
      if (intervention.status !== "PROPOSED") {
        return res.status(400).json({ message: "Cette rencontre ne peut plus être confirmée" });
      }
      if (intervention.relation.status === "CLOSED") {
        return res.status(400).json({ message: "Cette relation est fermée : la rencontre ne peut plus être confirmée" });
      }

      const updated = await storage.confirmIntervention(intervention.id);
      if (!updated) {
        return res.status(409).json({ message: "Cette rencontre a déjà été traitée" });
      }

      await storage.createNotification({
        user: { connect: { id: intervention.relation.seniorId } },
        type: "INTERVENTION_CONFIRMED",
        title: "Rencontre confirmée",
        message: `${req.user!.firstName} ${req.user!.lastName} a confirmé la rencontre du ${fmtDayNumeric(intervention.scheduledDate)} à ${fmtTime(intervention.scheduledDate)}.`,
        link: `/relations/${intervention.relationId}`,
      });

      const senior = await storage.getUser(intervention.relation.seniorId);
      if (senior?.email) {
        const seniorName = `${senior.firstName} ${senior.lastName}`;
        const dateStr = fmtDayNumeric(intervention.scheduledDate);
        sendEmail({
          to: senior.email,
          subject: `${PLATFORM_NAME} - Rencontre confirmée pour le ${dateStr}`,
          htmlContent: getInterventionConfirmedEmailHtml(seniorName, dateStr, `${getPublicBaseUrl()}/relations/${intervention.relationId}`),
        }).catch(console.error);
      }

      // Aidants follow the senior's meetings: they may have made the request.
      const aidants = (await householdOf(intervention.relation.seniorId)).filter((u) => u.role === "REFERENT_SENIOR");
      const when = `${fmtDayNumeric(intervention.scheduledDate)} à ${fmtTime(intervention.scheduledDate)}`;
      const juniorName = `${req.user!.firstName} ${req.user!.lastName}`;
      const seniorFullName = senior ? `${senior.firstName} ${senior.lastName}` : "le sénior";
      await notifyMeetingUsers(
        aidants,
        {
          type: "INTERVENTION_CONFIRMED",
          title: "Rencontre confirmée",
          message: `${juniorName} a confirmé la rencontre avec ${seniorFullName} du ${when}.`,
          link: `/relations/${intervention.relationId}`,
        },
        {
          subject: `Rencontre confirmée pour le ${fmtDayNumeric(intervention.scheduledDate)}`,
          paragraphs: [`${juniorName} a confirmé la rencontre avec ${seniorFullName} du ${when}.`],
          button: "Voir les détails",
        },
      );

      res.json(updated);
    } catch (err) {
      console.error("[CONFIRM_INTERVENTION] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // Clôture : le senior ou son aidant déclare la rencontre réalisée une fois
  // terminée ; l'admin peut tout clôturer (même jamais confirmée par le
  // jeune). Sans déclaration, le job meeting-auto-complete s'en charge 48h
  // après la fin. Décision du 2026-11-10.
  app.patch("/api/interventions/:id/done", requireAuth, async (req, res) => {
    try {
      const intervention = await storage.getInterventionWithRelation(getParam(req, "id"));
      if (!intervention) {
        return res.status(404).json({ message: "Rencontre non trouvée" });
      }
      const user = req.user!;
      const isAdmin = user.role === "ADMIN";
      const isSenior = intervention.relation.seniorId === user.id;
      const isAidant = user.role === "REFERENT_SENIOR" && user.linkedSeniorId === intervention.relation.seniorId;
      if (!isAdmin && !isSenior && !isAidant) {
        return res.status(403).json({ message: "Seul le senior, son aidant ou l'équipe peut déclarer la rencontre réalisée" });
      }

      if (isAdmin) {
        if (intervention.status !== "CONFIRMED" && intervention.status !== "PROPOSED") {
          return res.status(400).json({ message: "Cette rencontre est déjà clôturée ou annulée" });
        }
      } else {
        if (intervention.status !== "CONFIRMED") {
          return res.status(400).json({ message: "La rencontre doit être confirmée par le jeune avant d'être déclarée réalisée" });
        }
        if (!isMeetingEnded(intervention, new Date())) {
          return res.status(400).json({ message: "La rencontre n'est pas encore terminée" });
        }
      }

      const updated = await closeMeeting(intervention, { userId: user.id, isAdmin });
      if (!updated) {
        return res.status(409).json({ message: "Cette rencontre a déjà été traitée" });
      }
      res.json(updated);
    } catch (err) {
      console.error("[DONE_INTERVENTION] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // Correction admin : une rencontre clôturée (par le senior, l'aidant ou
  // automatiquement) n'a pas eu lieu. Elle passe annulée et le crédit est rendu.
  app.patch("/api/interventions/:id/not-held", requireAdmin, async (req, res) => {
    try {
      const intervention = await storage.getInterventionWithRelation(getParam(req, "id"));
      if (!intervention) {
        return res.status(404).json({ message: "Rencontre non trouvée" });
      }
      const reverted = await storage.revertCompletedIntervention(intervention.id, req.user!.id);
      if (!reverted) {
        return res.status(400).json({ message: "Seule une rencontre clôturée peut être déclarée non tenue" });
      }
      const dateStr = fmtDayNumeric(intervention.scheduledDate);
      for (const userId of [intervention.relation.seniorId, intervention.relation.juniorId]) {
        await storage.createNotification({
          user: { connect: { id: userId } },
          type: "SYSTEM",
          title: "Rencontre corrigée",
          message: reverted.refunded
            ? `La rencontre du ${dateStr} est enregistrée comme non tenue. Le crédit a été rendu.`
            : `La rencontre du ${dateStr} est enregistrée comme non tenue.`,
          link: `/relations/${intervention.relationId}`,
        });
      }
      res.json({ ...reverted.intervention, refunded: reverted.refunded });
    } catch (err) {
      console.error("[NOT_HELD_INTERVENTION] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // Annulation (règles : shared/meeting-check.ts, décision du 2026-11-30).
  // Sénior / aidant : demande pas encore acceptée, ou acceptée jusqu'à 48 h
  // avant. Admin : toujours. Le jeune passe par /decline (avant d'accepter
  // seulement). Qui a annulé et pourquoi : table InterventionCancellation.
  app.patch("/api/interventions/:id/cancel", requireAuth, async (req, res) => {
    try {
      const parsed = cancelInterventionSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({ message: "Données invalides", errors: parsed.error.flatten().fieldErrors });
      }
      const intervention = await storage.getInterventionWithRelation(getParam(req, "id"));
      if (!intervention) {
        return res.status(404).json({ message: "Rencontre non trouvée" });
      }

      const user = req.user!;
      const seniorId = intervention.relation.seniorId;
      const isAdmin = user.role === "ADMIN";
      const isHousehold =
        user.id === seniorId || (user.role === "REFERENT_SENIOR" && user.linkedSeniorId === seniorId);
      if (!isAdmin && !isHousehold) {
        if (user.id === intervention.relation.juniorId) {
          return res.status(403).json({
            message: "Un atelier accepté ne peut être annulé que par l'équipe FEVES. Pour une demande pas encore acceptée, utilisez « Refuser ».",
          });
        }
        return res.status(403).json({ message: "Vous ne pouvez pas annuler cette rencontre" });
      }
      if (intervention.status !== "PROPOSED" && intervention.status !== "CONFIRMED") {
        return res.status(400).json({ message: "Cette rencontre ne peut plus être annulée" });
      }
      const now = new Date();
      if (!isAdmin && !canHouseholdCancel(intervention, now)) {
        return res.status(403).json({
          message: `L'atelier commence dans moins de ${HOUSEHOLD_CANCEL_DEADLINE_HOURS} h : pour l'annuler, contactez l'équipe FEVES.`,
          code: "CANCEL_TOO_LATE",
        });
      }

      const updated = await storage.cancelIntervention(intervention.id, {
        byId: user.id,
        reason: parsed.data.reason,
        allowed: isAdmin
          ? { proposed: true, confirmedStartingAfter: null }
          : { proposed: true, confirmedStartingAfter: new Date(now.getTime() + HOUSEHOLD_CANCEL_DEADLINE_HOURS * 3_600_000) },
      });
      if (!updated) {
        return res.status(409).json({ message: "Cette rencontre a déjà été traitée" });
      }

      // The junior, and the senior's household (minus whoever cancelled).
      const junior = await storage.getUser(intervention.relation.juniorId);
      const recipients = [...(junior ? [junior] : []), ...(await householdOf(seniorId, user.id))];
      const when = `${fmtDayNumeric(intervention.scheduledDate)} à ${fmtTime(intervention.scheduledDate)}`;
      const cancelledText = `La rencontre du ${when} a été annulée${isAdmin ? " par l'équipe FEVES" : ` par ${user.firstName} ${user.lastName}`}.`;
      await notifyMeetingUsers(
        recipients,
        {
          type: "SYSTEM",
          title: "Rencontre annulée",
          message: cancelledText,
          link: `/relations/${intervention.relationId}`,
        },
        {
          subject: `Rencontre du ${fmtDayNumeric(intervention.scheduledDate)} annulée`,
          paragraphs: [cancelledText, "Il n'y a pas lieu de vous déplacer."],
          button: "Voir les détails",
        },
      );

      res.json(updated);
    } catch (err) {
      console.error("[CANCEL_INTERVENTION] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // Le jeune refuse une demande qu'il n'a pas encore acceptée. Motif
  // obligatoire, transmis à l'admin et à son professeur seulement : le sénior
  // et l'aidant sont seulement invités à proposer une autre date.
  app.patch("/api/interventions/:id/decline", requireAuth, async (req, res) => {
    try {
      const parsed = declineInterventionSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({ message: "Indiquez pourquoi vous ne pouvez pas", errors: parsed.error.flatten().fieldErrors });
      }
      const intervention = await storage.getInterventionWithRelation(getParam(req, "id"));
      if (!intervention) {
        return res.status(404).json({ message: "Rencontre non trouvée" });
      }
      const user = req.user!;
      if (intervention.relation.juniorId !== user.id) {
        return res.status(403).json({ message: "Seul le jeune peut refuser cette demande" });
      }
      if (!canJuniorDecline(intervention)) {
        return res.status(400).json({
          message: intervention.status === "CONFIRMED"
            ? "Vous avez déjà accepté cet atelier : seule l'équipe FEVES peut l'annuler."
            : "Cette demande n'est plus en attente : il n'y a rien à refuser.",
        });
      }

      const updated = await storage.cancelIntervention(intervention.id, {
        byId: user.id,
        reason: parsed.data.reason,
        allowed: { proposed: true },
      });
      if (!updated) {
        return res.status(409).json({ message: "Cette demande a déjà été traitée" });
      }

      const juniorName = `${user.firstName} ${user.lastName}`;
      const when = `${fmtDayNumeric(intervention.scheduledDate)} à ${fmtTime(intervention.scheduledDate)}`;
      const link = `/relations/${intervention.relationId}`;

      // Household: no reason, an invitation to pick another date.
      await notifyMeetingUsers(
        await householdOf(intervention.relation.seniorId),
        {
          type: "SYSTEM",
          title: "Atelier refusé",
          message: `${user.firstName} ne peut pas faire l'atelier du ${when}. Vous pouvez proposer une autre date.`,
          link,
        },
        {
          subject: `${user.firstName} ne peut pas faire l'atelier du ${fmtDayNumeric(intervention.scheduledDate)}`,
          paragraphs: [
            `${user.firstName} ne peut pas faire l'atelier du ${when}. Le crédit mis de côté vous est rendu.`,
            `Vous pouvez proposer une autre date parmi ses disponibilités.`,
          ],
          button: "Proposer une autre date",
        },
      );

      // Admins and the junior's teachers: with the reason.
      const reasonText = `${juniorName} a refusé l'atelier du ${when}. Motif : ${parsed.data.reason}`;
      await notifyAdmins("Atelier refusé par un jeune", reasonText, "/admin");
      const teachers = (await storage.getTeachersOfStudent(user.id)).filter((t) => t.status === "ACTIVE");
      await notifyMeetingUsers(
        teachers,
        { type: "SYSTEM", title: "Atelier refusé par votre élève", message: reasonText, link: "/espace-professeur" },
        { subject: `Atelier refusé par ${juniorName}`, paragraphs: [reasonText], button: "Voir mes élèves" },
      );

      res.json(updated);
    } catch (err) {
      console.error("[DECLINE_INTERVENTION] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // ==================== AVAILABILITIES ====================

  app.get("/api/availabilities/me", requireAuth, async (req, res) => {
    try {
      const availabilities = await storage.getAvailabilitiesByUser(req.user!.id);
      res.json(availabilities);
    } catch (err) {
      console.error("[GET_MY_AVAILABILITIES] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.post("/api/availabilities", requireAuth, async (req, res) => {
    try {
      if (req.user!.role !== "JUNIOR") {
        return res.status(403).json({ message: "Seul un Junior peut déclarer une disponibilité" });
      }
      const parsed = createAvailabilitySchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          message: parsed.error.issues[0]?.message ?? "Données invalides",
          errors: parsed.error.flatten().fieldErrors,
        });
      }
      const startAt = new Date(parsed.data.startAt);
      const endAt = new Date(parsed.data.endAt);
      // Same kind only: an UNAVAILABLE block over an AVAILABLE one is how an
      // exception is written.
      const overlapping = (await storage.getAvailabilitiesInRange(req.user!.id, startAt, endAt))
        .some((a) => a.kind === parsed.data.kind);
      if (overlapping) {
        return res.status(409).json({ message: "Ce créneau chevauche un créneau déjà déclaré" });
      }
      const availability = await storage.createAvailability({
        userId: req.user!.id,
        startAt,
        endAt,
        kind: parsed.data.kind,
      });
      res.status(201).json(availability);
    } catch (err) {
      console.error("[CREATE_AVAILABILITY] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.post("/api/availabilities/recurring", requireAuth, async (req, res) => {
    try {
      if (req.user!.role !== "JUNIOR") {
        return res.status(403).json({ message: "Seul un Junior peut déclarer un planning récurrent" });
      }
      const parsed = createRecurringAvailabilitiesSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Données invalides", errors: parsed.error.flatten().fieldErrors });
      }
      const result = await createRecurringAvailabilities(req.user!.id, parsed.data);
      res.status(201).json(result);
    } catch (err) {
      console.error("[CREATE_RECURRING_AVAILABILITIES] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // The junior's weekly pattern and how far their slots go: pre-fills the
  // form and drives the "extend" button.
  app.get("/api/availabilities/template", requireAuth, async (req, res) => {
    try {
      if (req.user!.role !== "JUNIOR") {
        return res.status(403).json({ message: "Réservé aux jeunes" });
      }
      const user = await storage.getUser(req.user!.id);
      const lastEnd = await lastAvailableEnd(req.user!.id);
      res.json({
        slots: parseAvailabilityTemplate(user?.availabilityTemplate),
        lastEndAt: lastEnd ? lastEnd.toISOString() : null,
      });
    } catch (err) {
      console.error("[GET_AVAILABILITY_TEMPLATE] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.post("/api/availabilities/extend", requireAuth, async (req, res) => {
    try {
      if (req.user!.role !== "JUNIOR") {
        return res.status(403).json({ message: "Seul un Junior peut prolonger son planning" });
      }
      const parsed = extendAvailabilitiesSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Données invalides", errors: parsed.error.flatten().fieldErrors });
      }
      const result = await extendRecurringAvailabilities(req.user!.id, parsed.data.weeks);
      if (!result.ok) {
        const message = result.reason === "NO_TEMPLATE"
          ? "Enregistrez d'abord votre planning habituel."
          : "Vos disponibilités couvrent déjà les 3 prochains mois.";
        return res.status(400).json({ message, code: result.reason });
      }
      res.status(201).json(result);
    } catch (err) {
      console.error("[EXTEND_AVAILABILITIES] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.post("/api/availabilities/exception", requireAuth, async (req, res) => {
    try {
      if (req.user!.role !== "JUNIOR") {
        return res.status(403).json({ message: "Seul un Junior peut déclarer une exception" });
      }
      const parsed = createDateExceptionSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Données invalides", errors: parsed.error.flatten().fieldErrors });
      }
      const result = await createDateException(req.user!.id, parsed.data);
      res.status(201).json(result);
    } catch (err) {
      console.error("[CREATE_DATE_EXCEPTION] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.delete("/api/availabilities/:id", requireAuth, async (req, res) => {
    try {
      if (req.user!.role !== "JUNIOR") {
        return res.status(403).json({ message: "Seul un Junior peut supprimer une disponibilité" });
      }
      const ok = await deleteAvailability(req.user!.id, getParam(req, "id"));
      if (!ok) {
        return res.status(404).json({ message: "Disponibilité introuvable" });
      }
      res.status(204).end();
    } catch (err) {
      console.error("[DELETE_AVAILABILITY] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.get("/api/users/:juniorId/availabilities", requireAuth, async (req, res) => {
    try {
      const user = req.user!;
      const juniorId = getParam(req, "juniorId");
      if (user.role !== "ADMIN") {
        // Le référent consulte au nom du sénior auquel il est rattaché : il
        // propose des rencontres, il lui faut donc les mêmes créneaux.
        const seniorId =
          user.role === "REFERENT_SENIOR" ? (user as any).linkedSeniorId : user.id;
        if ((user.role !== "SENIOR" && user.role !== "REFERENT_SENIOR") || !seniorId) {
          return res.status(403).json({ message: "Accès refusé" });
        }
        const relation = await storage.getRelationBySeniorAndJunior(seniorId, juniorId);
        // PENDING_FIRST_MEETING compte : c'est justement la phase où la 1ère
        // rencontre se cale, donc celle où les dispos servent le plus.
        if (!relation || (relation.status !== "ACTIVE" && relation.status !== "PENDING_FIRST_MEETING")) {
          return res.status(403).json({ message: "Aucune relation active avec ce Junior" });
        }
      }
      const availabilities = await storage.getAvailabilitiesByUser(juniorId);
      res.json(availabilities);
    } catch (err) {
      console.error("[GET_JUNIOR_AVAILABILITIES] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // ==================== FEEDBACK ====================

  app.get("/api/interventions/pending-feedback", requireAuth, async (req, res) => {
    try {
      const interventions = await storage.getPendingFeedbackInterventions(req.user!.id);
      const needsFeedback = interventions.filter((intervention) => {
        const isSenior = intervention.relation.seniorId === req.user!.id;
        if (isSenior && intervention.seniorRating !== null) return false;
        if (!isSenior && intervention.juniorRating !== null) return false;
        return true;
      });
      // The other party's feedback must not reach the caller before (or after)
      // they give their own.
      res.json(
        needsFeedback.map((i) => scopeInterventionFeedback(i, req.user!.role as Role, req.user!.id, i.relation.seniorId))
      );
    } catch (err) {
      console.error("[PENDING_FEEDBACK] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.post("/api/interventions/:id/feedback", requireAuth, async (req, res) => {
    try {
      const intervention = await storage.getInterventionWithRelation(getParam(req, "id"));
      if (!intervention) {
        return res.status(404).json({ message: "Rencontre non trouvée" });
      }
      if (intervention.status !== "COMPLETED_PENDING_FEEDBACK") {
        return res.status(400).json({ message: "Le feedback n'est pas encore attendu pour cette rencontre" });
      }

      const userId = req.user!.id;
      const isSenior = intervention.relation.seniorId === userId;
      const isJunior = intervention.relation.juniorId === userId;

      if (!isSenior && !isJunior) {
        return res.status(403).json({ message: "Accès refusé" });
      }

      if (isSenior && intervention.seniorRating !== null) {
        return res.status(400).json({ message: "Vous avez déjà donné votre feedback" });
      }
      if (isJunior && intervention.juniorRating !== null) {
        return res.status(400).json({ message: "Vous avez déjà donné votre feedback" });
      }

      const parsed = feedbackSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          message: "Données invalides",
          errors: parsed.error.flatten().fieldErrors,
        });
      }

      // Atomic: a double click (or two tabs) cannot record two ratings.
      const updated = await storage.recordFeedback(
        intervention.id,
        isSenior ? "senior" : "junior",
        parsed.data.rating,
        parsed.data.comment || null
      );
      if (!updated) {
        return res.status(400).json({ message: "Vous avez déjà donné votre feedback" });
      }

      const otherId = isSenior ? intervention.relation.juniorId : intervention.relation.seniorId;
      await storage.createNotification({
        user: { connect: { id: otherId } },
        type: "SYSTEM",
        title: "Feedback reçu",
        message: `${req.user!.firstName} ${req.user!.lastName} a laissé un feedback sur la rencontre.`,
        link: `/relations/${intervention.relationId}`,
      });

      // The other party may already have rated: never echo it back.
      res.json(scopeInterventionFeedback(updated, req.user!.role as Role, req.user!.id, intervention.relation.seniorId));
    } catch (err) {
      console.error("[FEEDBACK] Error:", err);
      res.status(500).json({ message: "Erreur lors de l'enregistrement du feedback" });
    }
  });

  // ==================== NPS (RECOMMANDATION DU SERVICE) ====================

  const NPS_INELIGIBLE_MESSAGES: Record<NpsIneligibleReason, string> = {
    ROLE: "Cette enquête ne concerne pas votre profil",
    NO_MEETING: "Vous pourrez donner votre avis après votre premier atelier",
    COOLDOWN: "Vous avez déjà donné votre avis récemment",
  };

  app.get("/api/nps/eligibility", requireAuth, async (req, res) => {
    try {
      const ineligible = await storage.getNpsIneligibility(req.user!);
      const response: NpsEligibilityResponse = { eligible: ineligible === null };
      res.json(response);
    } catch (err) {
      console.error("[NPS] Eligibility error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.post("/api/nps", requireAuth, async (req, res) => {
    try {
      const parsed = npsSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({
          message: "Données invalides",
          errors: parsed.error.flatten().fieldErrors,
        });
      }

      const result = await storage.createNpsResponse(req.user!, parsed.data);
      if ("ineligible" in result) {
        const status = result.ineligible === "COOLDOWN" ? 409 : 403;
        return res.status(status).json({ message: NPS_INELIGIBLE_MESSAGES[result.ineligible] });
      }

      res.status(201).json({ id: result.response.id });
    } catch (err) {
      console.error("[NPS] Error:", err);
      res.status(500).json({ message: "Erreur lors de l'enregistrement de votre avis" });
    }
  });

  // Names are returned for admin follow-up (calling back a detractor). The CSV
  // export built from this list drops them: the funder gets no identity.
  // Export des heures des jeunes pour la paie (shared/paie.ts) : rencontres
  // clôturées du mois de Guadeloupe, par jeune. Admin seulement : noms et
  // heures de travail de mineurs.
  app.get("/api/admin/payroll-hours", requireAdmin, async (req, res) => {
    try {
      const parsed = payrollQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return res.status(400).json({
          message: "Paramètres invalides",
          errors: parsed.error.flatten().fieldErrors,
        });
      }
      const { month } = parsed.data;
      const { from, toExclusive } = gpMonthRange(month);
      const rows = await storage.getMeetingHistory(
        { kind: "all" },
        { status: [...COMPLETED_STATUSES, "CONFIRMED"], from, to: new Date(toExclusive.getTime() - 1) }
      );
      const now = new Date();
      const closed = rows.filter((r) => COMPLETED_STATUSES.includes(r.status));
      const report: PayrollReport = {
        month,
        juniors: groupPayrollByJunior(
          closed.map((r) => ({
            id: r.id,
            scheduledDate: r.scheduledDate.toISOString(),
            durationMinutes: r.durationMinutes,
            tasks: r.tasks,
            seniorName: `${r.relation.senior.firstName} ${r.relation.senior.lastName}`,
            juniorId: r.relation.juniorId,
            juniorFirstName: r.relation.junior.firstName,
            juniorLastName: r.relation.junior.lastName,
          }))
        ),
        notClosed: rows
          .filter((r) => r.status === "CONFIRMED" && isMeetingEnded(r, now))
          .sort((a, b) => a.scheduledDate.getTime() - b.scheduledDate.getTime())
          .map((r) => ({
            id: r.id,
            scheduledDate: r.scheduledDate.toISOString(),
            durationMinutes: r.durationMinutes,
            juniorName: `${r.relation.junior.firstName} ${r.relation.junior.lastName}`,
            seniorName: `${r.relation.senior.firstName} ${r.relation.senior.lastName}`,
          })),
      };
      res.json(report);
    } catch (err) {
      console.error("[PAYROLL_HOURS] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.get("/api/admin/nps", requireAdmin, async (req, res) => {
    try {
      const parsed = npsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return res.status(400).json({
          message: "Paramètres invalides",
          errors: parsed.error.flatten().fieldErrors,
        });
      }

      // Day boundaries are Guadeloupe days (server runs in UTC), end inclusive.
      const { from, to } = parsed.data;
      const rows = await storage.getNpsResponses({
        from: from ? gpDateTimeToUtc(from, 0, 0) : undefined,
        to: to ? new Date(gpDateTimeToUtc(addDaysISO(to, 1), 0, 0).getTime() - 1) : undefined,
      });

      const entries: NpsResponseEntry[] = rows.map((row) => ({
        id: row.id,
        createdAt: row.createdAt.toISOString(),
        segment: row.role as NpsSegment,
        score: row.score,
        category: npsCategory(row.score),
        reason: row.reason,
        firstName: row.user?.firstName ?? null,
        lastName: row.user?.lastName ?? null,
      }));

      const report: NpsReport = buildNpsReport(entries);
      res.json(report);
    } catch (err) {
      console.error("[NPS] Admin report error:", err);
      res.status(500).json({ message: "Erreur lors du chargement des résultats" });
    }
  });

  // ==================== HISTORIQUE DES RENCONTRES ====================

  /**
   * Historique unifié, une seule route pour les cinq rôles.
   *
   * Deux garde-fous distincts, à ne pas confondre :
   *  - le PÉRIMÈTRE (quelles rencontres sont retournées) dérive de req.user ;
   *  - la VISIBILITÉ des feedbacks est ensuite réduite selon le rôle, avant
   *    sérialisation, pour que la réponse ne transporte jamais un commentaire
   *    que l'appelant n'a pas le droit de lire.
   *
   * `?userId=` n'élargit jamais le périmètre : réservé à l'admin, et au prof
   * pour ses seuls élèves affiliés.
   */
  app.get("/api/meetings/history", requireAuth, async (req, res) => {
    try {
      const parsed = meetingHistoryQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return res.status(400).json({
          message: "Paramètres invalides",
          errors: parsed.error.flatten().fieldErrors,
        });
      }

      const user = req.user!;
      const role = user.role as Role;
      const { userId, status, from, to } = parsed.data;

      let scope: MeetingHistoryScope;

      if (userId) {
        if (role === "ADMIN") {
          scope = { kind: "user", userId };
        } else if (role === "TEACHER") {
          const isLinked = await storage.isTeacherOfStudent(user.id, userId);
          if (!isLinked) {
            return res.status(403).json({ message: "Cet élève ne vous est pas affilié" });
          }
          scope = { kind: "user", userId };
        } else {
          return res.status(403).json({ message: "Accès refusé" });
        }
      } else if (role === "ADMIN") {
        scope = { kind: "all" };
      } else if (role === "TEACHER") {
        const students = await storage.getTeacherStudents(user.id);
        scope = { kind: "students", studentIds: students.map((s) => s.studentId) };
      } else if (role === "REFERENT_SENIOR") {
        const linkedSeniorId = (user as any).linkedSeniorId;
        if (!linkedSeniorId) {
          return res.status(404).json({ message: "Aucun sénior lié" });
        }
        scope = { kind: "senior", seniorId: linkedSeniorId };
      } else {
        scope = { kind: "user", userId: user.id };
      }

      // Day boundaries are Guadeloupe days (server runs in UTC), end inclusive:
      // a meeting on the 10th at 21:00 GP is stored as the 11th at 01:00 UTC.
      const interventions = await storage.getMeetingHistory(scope, {
        status,
        from: from ? gpDateTimeToUtc(from, 0, 0) : undefined,
        to: to ? new Date(gpDateTimeToUtc(addDaysISO(to, 1), 0, 0).getTime() - 1) : undefined,
      });

      const entries = interventions
        .map((i) => toMeetingHistoryEntry(i))
        .map((e) => scopeFeedback(e, role, user.id));

      const response: MeetingHistoryResponse = {
        entries,
        summary: buildMeetingSummary(entries),
      };
      res.json(response);
    } catch (err) {
      console.error("[MEETING_HISTORY] Error:", err);
      res.status(500).json({ message: "Erreur lors du chargement de l'historique" });
    }
  });

  // ==================== ADMIN RECOMMENDATIONS ====================

  app.post("/api/admin/recommendations", requireAdmin, async (req, res) => {
    try {
      const parsed = createRecommendationSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "seniorId et juniorId requis", errors: parsed.error.flatten().fieldErrors });
      }
      const { seniorId, juniorId, note } = parsed.data;
      const [senior, junior] = await Promise.all([storage.getUser(seniorId), storage.getUser(juniorId)]);
      if (senior?.role !== "SENIOR" || junior?.role !== "JUNIOR") {
        return res.status(400).json({ message: "Il faut un senior et un jeune" });
      }
      const recommendation = await storage.createAdminRecommendation(seniorId, juniorId, note);
      res.status(201).json(recommendation);
    } catch (err: any) {
      if (err.code === "P2002") {
        return res.status(409).json({ message: "Cette recommandation existe déjà" });
      }
      console.error("[ADMIN_RECOMMENDATION] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.delete("/api/admin/recommendations/:id", requireAdmin, async (req, res) => {
    try {
      await storage.deleteAdminRecommendation(getParam(req, "id"));
      res.json({ message: "Recommandation supprimée" });
    } catch (err) {
      console.error("[DELETE_RECOMMENDATION] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // ==================== ADMIN DASHBOARD ====================

  app.get("/api/admin/users", requireAdmin, async (_req, res) => {
    try {
      const users = await storage.getAllUsers();
      res.json(users.map(sanitizeUser));
    } catch (err) {
      console.error("[ADMIN_USERS] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // Comptes sans connexion depuis 2 ans (RGPD). Lecture seule : la suppression
  // reste un geste humain (DELETE /api/admin/users/:id), jamais automatique.
  app.get("/api/admin/inactive-accounts", requireAdmin, async (_req, res) => {
    try {
      res.json(await listInactiveAccounts());
    } catch (err) {
      console.error("[INACTIVITY] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // Lance la passe d'avertissement maintenant (le job tourne aussi seul, 1x/jour).
  app.post("/api/admin/inactive-accounts/run", requireAdmin, inactivityRunLimiter, async (_req, res) => {
    try {
      res.json(await checkInactiveAccounts());
    } catch (err) {
      console.error("[INACTIVITY] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // Suppression depuis l'onglet Inactivité : le statut est recalculé à
  // l'instant de la suppression, car l'onglet a pu rester ouvert longtemps.
  // Si le compte (ou son foyer) s'est reconnecté entre-temps, on refuse.
  app.delete("/api/admin/inactive-accounts/:id", requireAdmin, async (req, res) => {
    try {
      const id = getParam(req, "id");
      const current = (await listInactiveAccounts()).find((a) => a.id === id);
      if (!current || current.status !== "TO_DELETE") {
        return res.status(409).json({
          message: "Ce compte n'est plus à supprimer : il (ou son aidant) s'est reconnecté, ou le délai n'est pas écoulé.",
        });
      }
      const user = await storage.getUser(id);
      if (!user) return res.status(404).json({ message: "Utilisateur non trouvé" });
      await deleteUserAccount(user);
      res.json({ message: "Utilisateur supprimé" });
    } catch (err) {
      console.error("[INACTIVITY_DELETE] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.patch("/api/admin/users/:id/validate", requireAdmin, async (req, res) => {
    try {
      const user = await storage.getUser(getParam(req, "id"));
      if (!user) return res.status(404).json({ message: "Utilisateur non trouvé" });
      if (user.status !== "PENDING_VALIDATION") {
        return res.status(400).json({ message: "Cet utilisateur n'est pas en attente de validation" });
      }
      const updated = await storage.updateUser(user.id, { status: "ACTIVE", validationToken: null, validationExpiry: null });
      sendAccountActivated(updated);
      res.json(sanitizeUser(updated));
    } catch (err) {
      console.error("[ADMIN_VALIDATE] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.patch("/api/admin/users/:id/suspend", requireAdmin, async (req, res) => {
    try {
      const user = await storage.getUser(getParam(req, "id"));
      if (!user) return res.status(404).json({ message: "Utilisateur non trouvé" });
      if (user.role === "ADMIN") return res.status(403).json({ message: "Impossible de suspendre un administrateur" });
      // Clearing the token: an old validation link must not undo the suspension.
      const updated = await storage.updateUser(user.id, { status: "SUSPENDED", validationToken: null, validationExpiry: null });
      // Logged out everywhere now (deserializeUser also refuses a non-active account).
      await destroyUserSessions(user.id);
      res.json(sanitizeUser(updated));
    } catch (err) {
      console.error("[ADMIN_SUSPEND] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // Undoes a suspension (by an admin, or a teacher's « Ce n'est pas mon élève »
  // made by mistake). Only a suspended account: a pending one goes through
  // /validate. The person is told by notification and may log in again.
  app.patch("/api/admin/users/:id/reactivate", requireAdmin, async (req, res) => {
    try {
      const user = await storage.getUser(getParam(req, "id"));
      if (!user) return res.status(404).json({ message: "Utilisateur non trouvé" });
      if (user.status !== "SUSPENDED") {
        return res.status(400).json({ message: "Seul un compte suspendu peut être réactivé" });
      }
      const updated = await storage.updateUser(user.id, { status: "ACTIVE" });
      await storage.createNotification({
        user: { connect: { id: user.id } },
        type: "SYSTEM",
        title: "Compte réactivé",
        message: `L'équipe ${PLATFORM_NAME} a réactivé votre compte.`,
        link: null,
      });
      sendAccountActivated(updated);
      res.json(sanitizeUser(updated));
    } catch (err) {
      console.error("[ADMIN_REACTIVATE] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.delete("/api/admin/users/:id", requireAdmin, async (req, res) => {
    try {
      const user = await storage.getUser(getParam(req, "id"));
      if (!user) return res.status(404).json({ message: "Utilisateur non trouvé" });
      if (user.role === "ADMIN") return res.status(403).json({ message: "Impossible de supprimer un administrateur" });
      await deleteUserAccount(user);
      res.json({ message: "Utilisateur supprimé" });
    } catch (err) {
      console.error("[ADMIN_DELETE_USER] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.get("/api/admin/relations", requireAdmin, async (_req, res) => {
    try {
      const relations = await storage.getAllRelations();
      res.json(relations.map((r) => ({
        ...r,
        senior: sanitizeUser(r.senior),
        junior: sanitizeUser(r.junior),
      })));
    } catch (err) {
      console.error("[ADMIN_RELATIONS] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.patch("/api/admin/relations/:id/advance", requireAdmin, async (req, res) => {
    try {
      const relation = await storage.getRelation(getParam(req, "id"));
      if (!relation) return res.status(404).json({ message: "Relation non trouvée" });
      if (relation.status !== "PENDING") {
        return res.status(400).json({ message: "Seules les relations en attente peuvent être avancées" });
      }
      const updated = await storage.updateRelationStatus(relation.id, "PENDING_FIRST_MEETING");

      await storage.createNotification({
        user: { connect: { id: relation.seniorId } },
        type: "RELATION_REQUEST",
        title: "Demande acceptée",
        message: `Un administrateur ${PLATFORM_NAME} a validé l'accord du jeune. La première rencontre va être organisée.`,
        link: `/relations/${relation.id}`,
      });
      await storage.createNotification({
        user: { connect: { id: relation.juniorId } },
        type: "RELATION_REQUEST",
        title: "Relation confirmée",
        message: `Un administrateur ${PLATFORM_NAME} a confirmé votre participation. La première rencontre va être organisée.`,
        link: `/relations/${relation.id}`,
      });

      res.json(updated);
    } catch (err) {
      console.error("[ADMIN_ADVANCE_RELATION] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.get("/api/admin/relations/pending-meeting", requireAdmin, async (_req, res) => {
    try {
      const relations = await storage.getRelationsAwaitingFirstMeeting();
      res.json(relations.map((r) => ({
        ...r,
        senior: sanitizeUser(r.senior),
        junior: sanitizeUser(r.junior),
      })));
    } catch (err) {
      console.error("[ADMIN_PENDING_MEETING] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.get("/api/admin/interventions", requireAdmin, async (_req, res) => {
    try {
      const interventions = await storage.getAllInterventions();
      res.json(interventions.map((i) => ({
        ...i,
        relation: {
          ...i.relation,
          senior: sanitizeUser(i.relation.senior),
          junior: sanitizeUser(i.relation.junior),
        },
      })));
    } catch (err) {
      console.error("[ADMIN_INTERVENTIONS] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.get("/api/admin/notifications", requireAdmin, async (_req, res) => {
    try {
      const notifications = await storage.getAllNotifications();
      res.json(notifications.map((n) => ({
        ...n,
        user: sanitizeUser(n.user),
      })));
    } catch (err) {
      console.error("[ADMIN_NOTIFICATIONS] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.get("/api/admin/payments", requireAdmin, async (_req, res) => {
    try {
      const payments = await storage.getPayments();
      res.json(payments.map((p) => ({
        ...p,
        // Account deleted: the payment stays, with the identity frozen at purchase.
        user: p.user ? sanitizeUser(p.user) : null,
      })));
    } catch (err) {
      console.error("[ADMIN_PAYMENTS] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.post("/api/admin/create-admin", requireAdmin, async (req, res) => {
    try {
      const parsed = createAdminSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Données invalides", errors: parsed.error.flatten() });
      }

      const existing = await storage.getUserByEmail(parsed.data.email.toLowerCase().trim());
      if (existing) {
        return res.status(409).json({ message: "Cet email est déjà utilisé" });
      }

      const hashedPassword = await bcrypt.hash(parsed.data.password, 10);
      const user = await storage.createUser({
        email: parsed.data.email.toLowerCase().trim(),
        password: hashedPassword,
        firstName: parsed.data.firstName,
        lastName: parsed.data.lastName,
        role: "ADMIN",
        status: "ACTIVE",
      });

      res.status(201).json(sanitizeUser(user));
    } catch (err) {
      console.error("[CREATE_ADMIN] Error:", err);
      res.status(500).json({ message: "Erreur lors de la création du compte admin" });
    }
  });

  app.post("/api/admin/payments", requireAdmin, async (req, res) => {
    try {
      const parsed = createPaymentSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Données invalides", errors: parsed.error.flatten() });
      }
      const user = await storage.getUser(parsed.data.userId);
      if (!user) return res.status(404).json({ message: "Utilisateur non trouvé" });

      let creditSeniorId: string | null = null;
      if (parsed.data.credits) {
        creditSeniorId = creditOwnerId(user);
        if (!creditSeniorId) {
          return res.status(400).json({
            message: "Impossible d'attribuer des crédits : cet utilisateur n'est ni un senior, ni un référent lié à un senior",
          });
        }
      }

      const payment = await storage.createPayment({
        userId: parsed.data.userId,
        amount: parsed.data.amount,
        label: parsed.data.label,
        date: parsed.data.date ? new Date(parsed.data.date) : undefined,
        credits: parsed.data.credits,
        creditSeniorId,
        triggeredById: req.user!.id,
      });
      res.status(201).json(payment);
    } catch (err) {
      console.error("[ADMIN_CREATE_PAYMENT] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // ==================== MESSAGING (SSE) ====================

  app.get("/api/messages/stream", requireAuth, (req, res) => {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.write("event: connected\ndata: {}\n\n");

    addSSEClient(req.user!.id, res);

    const heartbeat = setInterval(() => {
      try { res.write(": heartbeat\n\n"); } catch { clearInterval(heartbeat); }
    }, 30000);

    req.on("close", () => clearInterval(heartbeat));
  });

  app.get("/api/messages/unread-count", requireAuth, async (req, res) => {
    try {
      const count = await storage.getUnreadMessageCountForUser(req.user!.id);
      res.json({ count });
    } catch (err) {
      console.error("[MSG_UNREAD] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.get("/api/messages/conversations", requireAuth, async (req, res) => {
    try {
      const conversations = await storage.getConversationsForUser(req.user!.id);
      res.json(conversations);
    } catch (err) {
      console.error("[MSG_CONVERSATIONS] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.get("/api/messages/conversations/:id", requireAuth, async (req, res) => {
    try {
      const relationId = getParam(req, "id") as string;
      const relation = await storage.getRelationWithUsers(relationId);
      if (!relation) return res.status(404).json({ message: "Relation non trouvée" });

      const userId = req.user!.id;
      if (relation.seniorId !== userId && relation.juniorId !== userId) {
        return res.status(403).json({ message: "Accès refusé" });
      }
      if (relation.status !== "ACTIVE") {
        return res.status(400).json({ message: "La messagerie n'est disponible qu'après la première rencontre" });
      }

      const conv = await storage.getOrCreateConversation(relationId);
      const limit = Math.min(Math.max(parseInt(req.query.limit as string) || 50, 1), 100);
      const cursor = req.query.cursor as string | undefined;
      const messages = await storage.getMessages(conv.id, limit, cursor);
      res.json({ messages, conversationId: conv.id });
    } catch (err) {
      console.error("[MSG_GET] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.post("/api/messages/conversations/:id", requireAuth, messageLimiter, async (req, res) => {
    try {
      const { content } = req.body;
      if (!content || typeof content !== "string" || content.trim().length === 0) {
        return res.status(400).json({ message: "Le message ne peut pas être vide" });
      }
      if (content.length > 2000) {
        return res.status(400).json({ message: "Le message est trop long (max 2000 caractères)" });
      }

      const relationId = getParam(req, "id") as string;
      const relation = await storage.getRelationWithUsers(relationId);
      if (!relation) return res.status(404).json({ message: "Relation non trouvée" });

      const userId = req.user!.id;
      if (relation.seniorId !== userId && relation.juniorId !== userId) {
        return res.status(403).json({ message: "Accès refusé" });
      }
      if (relation.status !== "ACTIVE") {
        return res.status(400).json({ message: "La messagerie n'est disponible qu'après la première rencontre" });
      }

      const conv = await storage.getOrCreateConversation(relationId);
      const message = await storage.createMessage(conv.id, userId, content.trim());

      const recipientId = relation.seniorId === userId ? relation.juniorId : relation.seniorId;
      const senderName = `${req.user!.firstName} ${req.user!.lastName}`;

      sendSSEEvent(recipientId, "new_message", {
        message,
        conversationId: conv.id,
        relationId: relationId,
      });

      sendSSEEvent(userId, "message_sent", {
        message,
        conversationId: conv.id,
        relationId: relationId,
      });

      if (!isUserConnected(recipientId)) {
        sendPushNotification(recipientId, {
          title: `Nouveau message de ${senderName}`,
          body: content.trim().substring(0, 100),
          url: `/`,
        }).catch(console.error);
      }

      res.status(201).json(message);
    } catch (err) {
      console.error("[MSG_SEND] Error:", err);
      res.status(500).json({ message: "Erreur lors de l'envoi du message" });
    }
  });

  app.patch("/api/messages/conversations/:id/read", requireAuth, async (req, res) => {
    try {
      const relationId = getParam(req, "id") as string;
      const relation = await storage.getRelationWithUsers(relationId);
      if (!relation) return res.status(404).json({ message: "Relation non trouvée" });

      const userId = req.user!.id;
      if (relation.seniorId !== userId && relation.juniorId !== userId) {
        return res.status(403).json({ message: "Accès refusé" });
      }
      if (relation.status !== "ACTIVE") {
        return res.status(400).json({ message: "La messagerie n'est disponible qu'après la première rencontre" });
      }

      const conv = await storage.getOrCreateConversation(relationId);
      const count = await storage.markMessagesAsRead(conv.id, userId);

      if (count > 0) {
        const otherId = relation.seniorId === userId ? relation.juniorId : relation.seniorId;
        sendSSEEvent(otherId, "messages_read", { conversationId: conv.id, relationId: relationId });
      }

      res.json({ count });
    } catch (err) {
      console.error("[MSG_READ] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // ==================== PUSH NOTIFICATIONS ====================

  app.get("/api/push/vapid-key", (_req, res) => {
    const key = getVapidPublicKey();
    res.json({ key });
  });

  app.post("/api/push/subscribe", requireAuth, async (req, res) => {
    try {
      const { endpoint, keys } = req.body;
      if (!endpoint || !keys?.p256dh || !keys?.auth) {
        return res.status(400).json({ message: "Données de souscription invalides" });
      }
      await storage.createPushSubscription(req.user!.id, endpoint, keys.p256dh, keys.auth);
      res.json({ message: "Souscription enregistrée" });
    } catch (err) {
      console.error("[PUSH_SUB] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // ==================== ADMIN MESSAGING ====================

  app.get("/api/admin/messages/conversations", requireAdmin, async (_req, res) => {
    try {
      const conversations = await storage.getAllConversations();
      res.json(conversations);
    } catch (err) {
      console.error("[ADMIN_MSG_CONV] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.get("/api/admin/messages/conversations/:id", requireAdmin, async (req, res) => {
    try {
      const { prisma } = await import("./prisma");
      const conv = await prisma.conversation.findUnique({
        where: { id: getParam(req, "id") },
        include: {
          relation: {
            include: {
              senior: { select: { id: true, firstName: true, lastName: true, email: true, profilePhoto: true } },
              junior: { select: { id: true, firstName: true, lastName: true, email: true, profilePhoto: true } },
            },
          },
        },
      });
      if (!conv) {
        const convByRelation = await prisma.conversation.findUnique({
          where: { relationId: getParam(req, "id") },
          include: {
            relation: {
              include: {
                senior: { select: { id: true, firstName: true, lastName: true, email: true, profilePhoto: true } },
                junior: { select: { id: true, firstName: true, lastName: true, email: true, profilePhoto: true } },
              },
            },
          },
        });
        if (!convByRelation) return res.status(404).json({ message: "Conversation non trouvée" });
        const messages = await prisma.message.findMany({
          where: { conversationId: convByRelation.id },
          orderBy: { createdAt: "desc" },
          take: 200,
          include: {
            sender: { select: { id: true, firstName: true, lastName: true, profilePhoto: true } },
          },
        });
        return res.json({ conversation: convByRelation, messages });
      }
      const messages = await prisma.message.findMany({
        where: { conversationId: conv.id },
        orderBy: { createdAt: "desc" },
        take: 200,
        include: {
          sender: { select: { id: true, firstName: true, lastName: true, profilePhoto: true } },
        },
      });
      res.json({ conversation: conv, messages });
    } catch (err) {
      console.error("[ADMIN_MSG_DETAIL] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.delete("/api/admin/messages/:messageId", requireAdmin, async (req, res) => {
    try {
      const { prisma } = await import("./prisma");
      const existing = await prisma.message.findUnique({ where: { id: getParam(req, "messageId") }, select: { id: true } });
      if (!existing) return res.status(404).json({ message: "Message introuvable" });
      const message = await storage.deleteMessage(existing.id);
      const conv = await prisma.conversation.findUnique({
        where: { id: message.conversationId },
        include: { relation: true },
      });
      if (conv) {
        sendSSEEvent(conv.relation.seniorId, "message_deleted", { messageId: message.id, conversationId: conv.id, relationId: conv.relationId });
        sendSSEEvent(conv.relation.juniorId, "message_deleted", { messageId: message.id, conversationId: conv.id, relationId: conv.relationId });
      }
      res.json(message);
    } catch (err) {
      console.error("[ADMIN_MSG_DELETE] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // ─── Signalements ──────────────────────────────────────────────────────────

  app.post("/api/reports", requireAuth, adminEmailLimiter, async (req, res) => {
    const parsed = insertReportSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Données invalides", errors: parsed.error.flatten() });

    const { reason, relationId, message } = parsed.data;
    const reporterId = req.user!.id;

    let targetId: string | undefined;
    if (reason === "PERSON" && relationId) {
      const relation = await storage.getRelation(relationId);
      if (!relation || (relation.seniorId !== reporterId && relation.juniorId !== reporterId)) {
        return res.status(400).json({ message: "Relation invalide" });
      }
      targetId = relation.seniorId === reporterId ? relation.juniorId : relation.seniorId;
    }

    try {
      const report = await storage.createReport({
        reporterId,
        targetId,
        relationId,
        reason,
        message: message || "",
      });
      res.status(201).json(report);

      const reporter = await storage.getUser(reporterId);
      const reporterName = reporter ? `${reporter.firstName} ${reporter.lastName}` : "Utilisateur inconnu";
      const adminUrl = `${getPublicBaseUrl()}/admin`;
      const admins = await storage.getAdmins();
      for (const admin of admins) {
        // sendEmail attend un objet { to, subject, htmlContent }. Auparavant
        // appelé en positionnel → to/subject/htmlContent devenaient undefined →
        // les admins ne recevaient jamais les signalements.
        sendEmail({
          to: admin.email,
          subject: `Nouveau signalement reçu - ${PLATFORM_NAME}`,
          htmlContent: getNewReportEmailHtml(admin.firstName, reporterName, reason, message || null, adminUrl),
        }).catch((err) => console.error("[REPORT_EMAIL] Error sending to admin:", err));
      }
    } catch (err) {
      console.error("[REPORT_CREATE] Error:", err);
      res.status(500).json({ message: "Erreur lors de l'envoi du signalement" });
    }
  });

  app.get("/api/admin/reports", requireAdmin, async (_req, res) => {
    try {
      const reports = await storage.getReports();
      // The users come straight from the database: never send their password hash.
      res.json(reports.map((r) => ({ ...r, reporter: r.reporter ? sanitizeUser(r.reporter) : null, target: r.target ? sanitizeUser(r.target) : null })));
    } catch (err) {
      console.error("[ADMIN_REPORTS] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.get("/api/admin/reports/count", requireAdmin, async (_req, res) => {
    try {
      const count = await storage.getOpenReportCount();
      res.json({ count });
    } catch (err) {
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.patch("/api/admin/reports/:id/handle", requireAdmin, async (req, res) => {
    const { handledNote } = req.body;
    if (!handledNote || typeof handledNote !== "string" || handledNote.trim().length === 0) {
      return res.status(400).json({ message: "Un commentaire de traitement est obligatoire." });
    }
    try {
      const report = await storage.updateReportStatus(getParam(req, "id"), "HANDLED", handledNote.trim());
      if (!report) return res.status(404).json({ message: "Signalement introuvable" });
      res.json(report);
    } catch (err) {
      console.error("[ADMIN_REPORT_HANDLE] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // ==================== ADMIN — RÉFÉRENTS SÉNIORS ====================

  app.get("/api/admin/seniors/active", requireAdmin, async (_req, res) => {
    try {
      const seniors = await storage.getSeniorsByStatus("ACTIVE");
      res.json(seniors.map(sanitizeUser));
    } catch (err) {
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.post("/api/admin/referents", requireAdmin, async (req, res) => {
    try {
      const { createReferentSchema } = await import("../shared/schema");
      const parsed = createReferentSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Données invalides", errors: parsed.error.flatten().fieldErrors });
      }
      const { email, password, firstName, lastName, linkedSeniorId, phone } = parsed.data;

      const existing = await storage.getUserByEmail(email.toLowerCase().trim());
      if (existing) return res.status(409).json({ message: "Cet email est déjà utilisé" });

      const senior = await storage.getUser(linkedSeniorId);
      if (!senior || senior.role !== "SENIOR") return res.status(400).json({ message: "Sénior invalide" });
      if (senior.status !== "ACTIVE") return res.status(400).json({ message: "Ce sénior n'est pas actif" });

      const hashedPassword = await bcrypt.hash(password, 10);
      const referent = await storage.createUser({
        email: email.toLowerCase().trim(),
        password: hashedPassword,
        firstName,
        lastName,
        role: "REFERENT_SENIOR",
        status: "ACTIVE",
        phone: phone || null,
        // UserCreateInput (checked) attend la relation, pas le scalar FK.
        linkedSenior: { connect: { id: linkedSeniorId } },
      });

      res.status(201).json(sanitizeUser(referent));
    } catch (err) {
      console.error("[ADMIN_CREATE_REFERENT] Error:", err);
      res.status(500).json({ message: "Erreur lors de la création du référent" });
    }
  });

  // ==================== TEACHER ====================

  function requireTeacher(req: any, res: any, next: any) {
    if (!req.isAuthenticated()) return res.status(401).json({ message: "Non authentifié" });
    if (req.user?.role !== "TEACHER") return res.status(403).json({ message: "Accès réservé aux professeurs" });
    next();
  }

  // GET /api/teacher/students — liste des élèves du prof
  app.get("/api/teacher/students", requireTeacher, async (req, res) => {
    try {
      const teacherId = (req.user as any).id;
      const links = await storage.getTeacherStudents(teacherId);
      const students = links.map((l) => ({
        ...sanitizeUserPublic(l.student),
        linkedAt: l.createdAt,
      }));
      res.json(students);
    } catch (err) {
      console.error("[TEACHER_STUDENTS] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // GET /api/teacher/students/:id — fiche élève complète (relations + interventions + feedback)
  app.get("/api/teacher/students/:id", requireTeacher, async (req, res) => {
    try {
      const teacherId = (req.user as any).id;
      const isLinked = await storage.isTeacherOfStudent(teacherId, getParam(req, "id"));
      if (!isLinked) return res.status(403).json({ message: "Cet élève ne vous est pas affilié" });

      const student = await storage.getUser(getParam(req, "id"));
      if (!student || student.role !== "JUNIOR") return res.status(404).json({ message: "Élève introuvable" });

      // Toutes les relations avec leur sénior et interventions complètes (feedback inclus)
      const relations = await storage.getRelationsByUser(student.id);
      const relationsFormatted = relations.map((r) => ({
        id: r.id,
        status: r.status,
        createdAt: r.createdAt,
        // The teacher follows the student, not the senior: no e-mail nor date of birth.
        senior: counterpartProfile(r.senior, { fullName: r.status === "ACTIVE" }),
        interventions: (r.interventions || []).map((i) => ({
          id: i.id,
          scheduledDate: i.scheduledDate,
          durationMinutes: i.durationMinutes,
          location: i.location,
          tasks: i.tasks,
          status: i.status,
          seniorRating: i.seniorRating,
          seniorComment: i.seniorComment,
          juniorRating: i.juniorRating,
          juniorComment: i.juniorComment,
        })),
      }));

      const comments = await storage.getTeacherComments(student.id);

      res.json({
        student: sanitizeUserPublic(student),
        relations: relationsFormatted,
        comments: comments.map((c) => ({
          id: c.id,
          content: c.content,
          createdAt: c.createdAt,
          updatedAt: c.updatedAt,
          teacherName: `${c.teacher.firstName} ${c.teacher.lastName}`,
          isOwn: c.teacherId === teacherId,
        })),
      });
    } catch (err) {
      console.error("[TEACHER_STUDENT_DETAIL] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // PATCH /api/teacher/students/:id/bio — édition bio par le prof
  app.patch("/api/teacher/students/:id/bio", requireTeacher, async (req, res) => {
    try {
      const teacherId = (req.user as any).id;
      const isLinked = await storage.isTeacherOfStudent(teacherId, getParam(req, "id"));
      if (!isLinked) return res.status(403).json({ message: "Cet élève ne vous est pas affilié" });

      const { updateStudentBioSchema } = await import("../shared/schema");
      const parsed = updateStudentBioSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Données invalides", errors: parsed.error.flatten().fieldErrors });

      const student = await storage.updateUser(getParam(req, "id"), parsed.data);
      res.json(sanitizeUserPublic(student));
    } catch (err) {
      console.error("[TEACHER_UPDATE_BIO] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // POST /api/teacher/students/:id/comments — notifie les admins par email
  app.post("/api/teacher/students/:id/comments", requireTeacher, async (req, res) => {
    try {
      const teacherId = (req.user as any).id;
      const isLinked = await storage.isTeacherOfStudent(teacherId, getParam(req, "id"));
      if (!isLinked) return res.status(403).json({ message: "Cet élève ne vous est pas affilié" });

      const { createTeacherCommentSchema } = await import("../shared/schema");
      const parsed = createTeacherCommentSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Données invalides", errors: parsed.error.flatten().fieldErrors });

      const comment = await storage.createTeacherComment(teacherId, getParam(req, "id"), parsed.data.content);

      // Notification email aux admins
      const teacher = req.user as any;
      const student = await storage.getUser(getParam(req, "id"));
      const admins = await storage.getAdmins();
      const teacherName = `${teacher.firstName} ${teacher.lastName}`;
      const studentName = student ? `${student.firstName} ${student.lastName}` : "un élève";
      const baseUrl = getPublicBaseUrl();
      for (const admin of admins) {
        sendEmail({
          to: admin.email,
          subject: `${PLATFORM_NAME} — Note professeur de ${teacherName} sur ${studentName}`,
          htmlContent: `<h2 style="color:#16a34a">Nouvelle note professeur</h2><p><strong>Professeur :</strong> ${escapeHtml(teacherName)} (${escapeHtml(teacher.email)})</p><p><strong>Élève :</strong> ${escapeHtml(studentName)}</p><hr><p>${escapeHtml(parsed.data.content).replace(/\n/g, "<br>")}</p><hr><p><a href="${escapeHtml(baseUrl)}/admin">Voir dans l'espace admin → onglet "Notes profs"</a></p>`,
        }).catch(console.error);
      }

      res.status(201).json(comment);
    } catch (err) {
      console.error("[TEACHER_CREATE_COMMENT] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // PATCH /api/teacher/students/:studentId/comments/:commentId
  app.patch("/api/teacher/students/:studentId/comments/:commentId", requireTeacher, async (req, res) => {
    try {
      const teacherId = (req.user as any).id;
      const { updateTeacherCommentSchema } = await import("../shared/schema");
      const parsed = updateTeacherCommentSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Données invalides", errors: parsed.error.flatten().fieldErrors });

      const comment = await storage.updateTeacherComment(getParam(req, "commentId"), teacherId, parsed.data.content);
      if (!comment) return res.status(404).json({ message: "Commentaire introuvable" });
      res.json(comment);
    } catch (err) {
      console.error("[TEACHER_UPDATE_COMMENT] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // DELETE /api/teacher/students/:studentId/comments/:commentId
  app.delete("/api/teacher/students/:studentId/comments/:commentId", requireTeacher, async (req, res) => {
    try {
      const teacherId = (req.user as any).id;
      const deleted = await storage.deleteTeacherComment(getParam(req, "commentId"), teacherId);
      if (!deleted) return res.status(404).json({ message: "Commentaire introuvable" });
      res.json({ message: "Commentaire supprimé" });
    } catch (err) {
      console.error("[TEACHER_DELETE_COMMENT] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // ==================== ADMIN — TEACHERS ====================

  app.get("/api/admin/teachers", requireAdmin, async (_req, res) => {
    try {
      const teachers = await storage.getAllTeachers();
      res.json(teachers.map(sanitizeUser));
    } catch (err) {
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.post("/api/admin/teachers", requireAdmin, async (req, res) => {
    try {
      const { createTeacherSchema } = await import("../shared/schema");
      const parsed = createTeacherSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "Données invalides", errors: parsed.error.flatten().fieldErrors });

      const { email, password, firstName, lastName, phone } = parsed.data;
      const existing = await storage.getUserByEmail(email.toLowerCase().trim());
      if (existing) return res.status(409).json({ message: "Cet email est déjà utilisé" });

      const hashedPassword = await bcrypt.hash(password, 10);
      const teacher = await storage.createUser({
        email: email.toLowerCase().trim(),
        password: hashedPassword,
        firstName,
        lastName,
        role: "TEACHER",
        status: "ACTIVE",
        phone: phone || null,
      });

      res.status(201).json(sanitizeUser(teacher));
    } catch (err) {
      console.error("[ADMIN_CREATE_TEACHER] Error:", err);
      res.status(500).json({ message: "Erreur lors de la création du professeur" });
    }
  });

  app.get("/api/admin/teachers/:teacherId/students", requireAdmin, async (req, res) => {
    try {
      const links = await storage.getTeacherStudents(getParam(req, "teacherId"));
      res.json(links.map((l) => ({ ...sanitizeUser(l.student), linkedAt: l.createdAt })));
    } catch (err) {
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.post("/api/admin/teachers/:teacherId/students", requireAdmin, async (req, res) => {
    try {
      const { studentId } = req.body;
      if (!studentId) return res.status(400).json({ message: "studentId requis" });
      const student = await storage.getUser(studentId);
      if (!student || student.role !== "JUNIOR") return res.status(400).json({ message: "Élève invalide" });
      const link = await storage.addTeacherStudent(getParam(req, "teacherId"), studentId);
      res.status(201).json(link);
    } catch (err: any) {
      if (err.code === "P2002") return res.status(409).json({ message: "Liaison déjà existante" });
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.delete("/api/admin/teachers/:teacherId/students/:studentId", requireAdmin, async (req, res) => {
    try {
      await storage.removeTeacherStudent(getParam(req, "teacherId"), getParam(req, "studentId"));
      res.json({ message: "Liaison supprimée" });
    } catch (err) {
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.get("/api/admin/teacher-comments", requireAdmin, async (_req, res) => {
    try {
      const comments = await storage.getAllTeacherComments();
      res.json(comments.map((c) => ({
        id: c.id,
        content: c.content,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
        teacher: sanitizeUserPublic(c.teacher),
        student: sanitizeUserPublic(c.student),
      })));
    } catch (err) {
      res.status(500).json({ message: "Erreur" });
    }
  });

  // ==================== RÉFÉRENT SÉNIOR ====================

  function requireReferent(req: any, res: any, next: any) {
    if (!req.isAuthenticated()) return res.status(401).json({ message: "Non authentifié" });
    if (req.user?.role !== "REFERENT_SENIOR") return res.status(403).json({ message: "Accès réservé aux référents séniors" });
    next();
  }

  app.get("/api/referent/senior", requireReferent, async (req, res) => {
    try {
      const linkedSeniorId = (req.user as any).linkedSeniorId;
      if (!linkedSeniorId) return res.status(404).json({ message: "Aucun sénior lié" });
      const senior = await storage.getUser(linkedSeniorId);
      if (!senior) return res.status(404).json({ message: "Sénior non trouvé" });
      res.json(sanitizeUserPublic(senior));
    } catch (err) {
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.get("/api/referent/relations", requireReferent, async (req, res) => {
    try {
      const linkedSeniorId = (req.user as any).linkedSeniorId;
      if (!linkedSeniorId) return res.status(404).json({ message: "Aucun sénior lié" });
      const relations = await storage.getRelationsBySeniorId(linkedSeniorId);
      res.json(relations.map((r) => ({
        ...r,
        ...relationSidesFor(req.user!, r),
        // A referent sees the senior's feedback, never the junior's.
        interventions: r.interventions.map((i) =>
          scopeInterventionFeedback(i, "REFERENT_SENIOR", req.user!.id, r.seniorId)
        ),
      })));
    } catch (err) {
      console.error("[REFERENT_RELATIONS] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.post("/api/referent/interventions", requireReferent, async (req, res) => {
    try {
      const { referentInterventionSchema } = await import("../shared/schema");
      const parsed = referentInterventionSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Données invalides", errors: parsed.error.flatten().fieldErrors });
      }

      const linkedSeniorId = (req.user as any).linkedSeniorId;
      if (!linkedSeniorId) return res.status(403).json({ message: "Aucun sénior lié" });

      const relation = await storage.getRelationWithUsers(parsed.data.relationId);
      if (!relation) return res.status(404).json({ message: "Relation non trouvée" });
      if (relation.seniorId !== linkedSeniorId) return res.status(403).json({ message: "Cette relation n'appartient pas à votre sénior" });
      if (relation.status !== "ACTIVE") return res.status(400).json({ message: "La relation doit être active pour planifier une rencontre" });

      const scheduledDate = new Date(parsed.data.scheduledDate);
      if (Number.isNaN(scheduledDate.getTime())) {
        return res.status(400).json({ message: "Date invalide" });
      }

      const slotError = await validateSlot(relation.juniorId, scheduledDate, parsed.data.durationMinutes);
      if (slotError) {
        return res.status(400).json({ message: slotError });
      }

      const result = await createInterventionOrConflict(relation.juniorId, relation.seniorId, {
        relationId: parsed.data.relationId,
        scheduledDate,
        durationMinutes: parsed.data.durationMinutes,
        location: parsed.data.location,
        tasks: parsed.data.tasks,
      });
      if ("invalidDuration" in result) {
        return res.status(400).json({ message: WORKSHOP_DURATION_MESSAGE, errors: { durationMinutes: [WORKSHOP_DURATION_MESSAGE] } });
      }
      if ("noCredits" in result) {
        return res.status(402).json({ message: NO_CREDITS_MESSAGE, code: "INSUFFICIENT_CREDITS" });
      }
      if ("conflict" in result) {
        return res.status(400).json({ message: SLOT_CONFLICT_MESSAGE });
      }
      if ("locked" in result) {
        return res.status(409).json({ message: LOCK_CONTENTION_MESSAGE });
      }
      const intervention = result.intervention;

      const referentUser = req.user as any;
      const senderName = `${referentUser.firstName} ${referentUser.lastName} (référent de ${relation.senior.firstName} ${relation.senior.lastName})`;
      await storage.createNotification({
        user: { connect: { id: relation.juniorId } },
        type: "INTERVENTION_PROPOSED",
        title: "Atelier demandé",
        message: `${senderName} demande un atelier le ${fmtDayNumeric(new Date(parsed.data.scheduledDate))} à ${fmtTime(new Date(parsed.data.scheduledDate))}.`,
        link: null,
      });
      // Same e-mail as when the senior asks: the junior has to confirm.
      const dateStr = `${fmtDayNumeric(scheduledDate)} à ${fmtTime(scheduledDate)}`;
      if (relation.junior.email) {
        sendEmail({
          to: relation.junior.email,
          subject: `${PLATFORM_NAME} - Atelier demandé pour le ${dateStr}`,
          htmlContent: getInterventionProposedEmailHtml(
            `${relation.junior.firstName} ${relation.junior.lastName}`,
            dateStr,
            parsed.data.location || "Non précisé",
            `${getPublicBaseUrl()}/relations/${relation.id}`,
          ),
        }).catch(console.error);
      }
      await notifyMeetingUsers(
        await householdOf(relation.seniorId, referentUser.id),
        {
          type: "INTERVENTION_PROPOSED",
          title: "Atelier demandé",
          message: `${referentUser.firstName} ${referentUser.lastName} a demandé un atelier le ${dateStr}. Le jeune doit le confirmer.`,
          link: `/relations/${relation.id}`,
        },
        {
          subject: `Atelier demandé pour le ${fmtDayNumeric(scheduledDate)}`,
          paragraphs: [`${referentUser.firstName} ${referentUser.lastName} a demandé un atelier le ${dateStr}.`],
          button: "Voir les détails",
        },
      );
      sendSSEEvent(relation.juniorId, "invalidate", { queryKey: ["/api/relations"] });

      res.status(201).json(intervention);
    } catch (err) {
      console.error("[REFERENT_INTERVENTION] Error:", err);
      res.status(500).json({ message: "Erreur lors de la création de la rencontre" });
    }
  });

  /**
   * Senior whose credits the caller may read: their own (senior), their linked
   * senior (referent), or ?seniorId= for an admin (404 if not a senior).
   * Sends the error response itself and returns null when it cannot resolve.
   */
  async function resolveCreditSenior(req: Request, res: Response): Promise<string | null> {
    const parsed = creditsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ message: "Paramètres invalides", errors: parsed.error.flatten().fieldErrors });
      return null;
    }
    const user = req.user!;
    if (user.role === "ADMIN") {
      const senior = parsed.data.seniorId ? await storage.getUser(parsed.data.seniorId) : null;
      if (!senior || senior.role !== "SENIOR") {
        res.status(404).json({ message: "Sénior introuvable" });
        return null;
      }
      return senior.id;
    }
    const ownerId = creditOwnerId(user);
    if (!ownerId) {
      res.status(403).json({ message: "Ce profil n'a pas de solde de crédits" });
      return null;
    }
    return ownerId;
  }

  // Public: is online payment available? Without a provider (dev/QA), the
  // "Acheter" button gets a 503 and says so; an admin can still record an
  // offline payment (Paiements tab).
  app.get("/api/credits/payment-status", (_req, res) => {
    res.json({ online: paymentProvider.isConfigured() });
  });

  app.get("/api/credits/balance", requireAuth, async (req, res) => {
    try {
      const seniorId = await resolveCreditSenior(req, res);
      if (!seniorId) return;
      const response: CreditBalanceResponse = await storage.getCredits(seniorId);
      res.json(response);
    } catch (err) {
      console.error("[CREDITS_BALANCE] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.get("/api/credits/history", requireAuth, async (req, res) => {
    try {
      const seniorId = await resolveCreditSenior(req, res);
      if (!seniorId) return;
      const ledger = await storage.getCreditLedger(seniorId);
      // Internal ids (admin who triggered it, payment, intervention, payer) stay server-side.
      const history: CreditHistoryEntry[] = ledger.map((entry) => ({
        id: entry.id,
        type: entry.type,
        amount: entry.amount,
        reason: entry.reason,
        createdAt: entry.createdAt.toISOString(),
        purchasedBy: purchasedByOf(entry, req.user!.id),
      }));
      res.json(history);
    } catch (err) {
      console.error("[CREDITS_HISTORY] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // ==================== ADMIN: CREDIT ADJUSTMENTS ====================

  /** Full ledger of a senior for the admin: who, reference, internal note. */
  app.get("/api/admin/credits/ledger", requireAdmin, async (req, res) => {
    try {
      const seniorId = await resolveCreditSenior(req, res);
      if (!seniorId) return;
      const ledger = await storage.getCreditLedgerWithAuthor(seniorId);
      const entries: AdminCreditLedgerEntry[] = ledger.map((entry) => ({
        id: entry.id,
        type: entry.type,
        amount: entry.amount,
        reason: entry.reason,
        createdAt: entry.createdAt.toISOString(),
        purchasedBy: purchasedByOf(entry, req.user!.id),
        externalReference: entry.externalReference,
        adminNote: entry.adminNote,
        triggeredByName: entry.triggeredBy ? `${entry.triggeredBy.firstName} ${entry.triggeredBy.lastName}` : null,
      }));
      res.json(entries);
    } catch (err) {
      console.error("[ADMIN_CREDIT_LEDGER] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  /**
   * Admin adds or removes credits by hand (refund done in Mollie, gesture,
   * correction). Never edits or deletes a ledger line: always a new
   * ADJUSTMENT line, with who, why and the provider reference.
   */
  app.post("/api/admin/credits/adjustments", requireAdmin, async (req, res) => {
    try {
      const parsed = creditAdjustmentSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Données invalides", errors: parsed.error.flatten().fieldErrors });
      }
      const { seniorId, amount, afterRefund, externalReference, adminNote } = parsed.data;
      const senior = await storage.getUser(seniorId);
      if (!senior || senior.role !== "SENIOR") {
        return res.status(404).json({ message: "Sénior introuvable" });
      }
      const result = await storage.adjustCredits({
        seniorId,
        amount,
        reason: creditAdjustmentReason(amount, afterRefund),
        adminId: req.user!.id,
        externalReference: externalReference ?? null,
        adminNote,
        afterRefund,
      });
      if ("referenceUsed" in result) {
        return res.status(409).json({ message: "Ce remboursement a déjà été retiré des crédits (référence déjà utilisée)" });
      }
      if ("insufficient" in result) {
        return res.status(409).json({
          message: `Retrait impossible : ${result.insufficient} crédit(s) disponible(s). Les ateliers déjà prévus gardent leur crédit : annulez-les d'abord si besoin.`,
        });
      }
      console.log(`[CREDITS] Ajustement admin ${amount > 0 ? "+" : ""}${amount} (senior ${seniorId}, admin ${req.user!.id})`);
      res.status(201).json({ id: result.entry.id });
    } catch (err) {
      console.error("[ADMIN_CREDIT_ADJUST] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  /**
   * Has this payment been credited yet? Polled by the success page (Mollie
   * sends the browser back before, or while, its webhook arrives).
   *
   * If not credited yet, the payment is read from Mollie and credited here
   * when paid: in local dev Mollie cannot reach the webhook, and in production
   * the payer sees the credits without waiting for it. Same idempotent path as
   * the webhook. Only the purchaser learns anything about their payment.
   */
  app.get("/api/credits/checkout-status", requireAuth, checkoutStatusLimiter, async (req, res) => {
    try {
      const parsed = checkoutStatusQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        return res.status(400).json({ message: "Paramètres invalides", errors: parsed.error.flatten().fieldErrors });
      }
      const userId = req.user!.id;
      const reply = (status: CheckoutStatusResponse["status"]) => res.json({ status } satisfies CheckoutStatusResponse);
      // Someone else's (or an unknown) payment: say nothing about it.
      const nothingToSay = () => reply("processing");

      const recorded = await storage.getPaymentByExternalId(parsed.data.paymentId);
      if (recorded) return recorded.userId === userId ? reply("credited") : nothingToSay();
      if (!paymentProvider.isConfigured()) return nothingToSay();

      const payment = await paymentProvider.getPayment(parsed.data.paymentId);
      if (!payment || payment.metadata?.purchasedByUserId !== userId) return nothingToSay();
      if (payment.status === "failed") return reply("failed");
      if (payment.status === "open") return reply("unpaid");

      const outcome = await recordPaidPurchase(payment);
      reply(outcome === "credited" || outcome === "already" ? "credited" : "processing");
    } catch (err) {
      console.error("[CREDITS_CHECKOUT_STATUS] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  app.post("/api/credits/checkout", requireAuth, checkoutLimiter, async (req, res) => {
    try {
      if (!paymentProvider.isConfigured()) {
        return res.status(503).json({ message: "Le paiement en ligne n'est pas disponible actuellement." });
      }

      const parsed = checkoutSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Données invalides", errors: parsed.error.flatten() });
      }
      const offer = findCreditOffer(parsed.data.offerId);
      if (!offer) {
        return res.status(400).json({ message: "Offre invalide" });
      }

      const user = req.user!;
      const seniorId = creditOwnerId(user);
      if (!seniorId) {
        return res.status(400).json({ message: "Seul un sénior ou un référent lié à un sénior peut acheter des crédits" });
      }

      const baseUrl = getPublicBaseUrl();
      const { url } = await paymentProvider.createCheckoutSession({
        offerId: offer.id,
        offerLabel: offer.label,
        priceEuros: offer.priceEuros,
        seniorId,
        purchasedByUserId: user.id,
        earlyStartRequested: parsed.data.earlyStartRequested,
        successUrl: `${baseUrl}/credits/success`,
        cancelUrl: `${baseUrl}/credits/cancel`,
        // Mollie refuses a webhook it cannot reach (localhost): in local dev the
        // success page credits the payment instead (checkout-status).
        webhookUrl: isPublicUrl(baseUrl) ? `${baseUrl}/api/webhooks/payment` : null,
      });

      res.json({ url });
    } catch (err) {
      console.error("[CREDITS_CHECKOUT] Error:", err);
      res.status(500).json({ message: "Erreur lors de la création du paiement" });
    }
  });

  /**
   * Mollie calls this on every status change, with only `id=tr_...` and no
   * signature. The id is never trusted: the payment is re-read from Mollie.
   * 200 for anything handled or that never will be (unknown id — Mollie's
   * advice, so a prober learns nothing); 500 on a passing error (Mollie
   * retries 10 times over 26 h) — otherwise the payer is charged without
   * receiving credits. Replaying is safe: the payment id is unique in base.
   */
  app.post("/api/webhooks/payment", paymentWebhookLimiter, async (req, res) => {
    if (!paymentProvider.isConfigured()) return res.status(503).send();

    const paymentId = paymentProvider.paymentIdFromWebhook(req.body);
    if (!paymentId) return res.status(400).send("Webhook invalide");

    try {
      const payment = await paymentProvider.getPayment(paymentId);
      if (payment) await recordPaidPurchase(payment);
      res.status(200).send();
    } catch (err) {
      console.error("[PAYMENT_WEBHOOK] Erreur passagère, Mollie va réessayer:", err);
      res.status(500).send();
    }
  });

  // Online purchases the current user can still withdraw from (Code conso
  // L221-18: 14 days). Only the buyer sees them: an aidant who paid withdraws,
  // not the senior, and the other way round.
  app.get("/api/credits/withdrawable", requireAuth, async (req, res) => {
    try {
      const purchases = await storage.getWithdrawablePurchases(req.user!.id);
      const response: WithdrawablePurchaseResponse[] = [];
      for (const { payment, seniorId, creditsBought } of purchases) {
        const balance = await storage.getCreditBalance(seniorId);
        response.push({
          id: payment.id,
          label: payment.label,
          amountEuros: payment.amount,
          creditsBought,
          purchasedAt: payment.date.toISOString(),
          deadline: withdrawalDeadline(payment.date).toISOString(),
          earlyStartRequested: !!payment.earlyStartRequestedAt,
          estimate: computeWithdrawal({
            creditsBought,
            amountPaidEuros: payment.amount,
            currentBalance: balance,
            earlyStartRequested: !!payment.earlyStartRequestedAt,
          }),
        });
      }
      res.json(response);
    } catch (err) {
      console.error("[CREDITS_WITHDRAWABLE] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // "Renoncer au contrat ici" (Code conso L221-21, D221-5). Removes the unused
  // credits at once; the refund itself is made by an admin on the payment
  // provider, within 14 days (L221-24). The receipt goes to the address the
  // buyer typed in the declaration, as the decree requires.
  app.post("/api/credits/purchases/:id/withdraw", requireAuth, checkoutLimiter, async (req, res) => {
    try {
      const parsed = withdrawalRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Données invalides", errors: parsed.error.flatten().fieldErrors });
      }
      const user = req.user!;
      const result = await storage.withdrawPurchase(getParam(req, "id"), user.id, parsed.data);
      if (result.status !== "OK") {
        const errors = {
          NOT_FOUND: [404, "Achat introuvable"],
          NOT_ONLINE: [400, "Cet achat n'a pas été fait en ligne : contactez l'équipe."],
          ALREADY_WITHDRAWN: [409, "Vous vous êtes déjà rétracté de cet achat."],
          EXPIRED: [400, "Le délai de rétractation de 14 jours est dépassé."],
        } as const;
        const [code, message] = errors[result.status];
        return res.status(code).json({ message });
      }

      const { payment, computation } = result;
      const sentAt = payment.withdrawnAt!;
      const name = `${parsed.data.firstName} ${parsed.data.lastName}`;
      // The receipt is a legal duty (D221-5): never tell the buyer it was sent
      // when it was not, and have an admin send it by hand.
      let receiptSent = false;
      try {
        receiptSent = (await sendEmail({
          to: parsed.data.email,
          subject: `Accusé de réception de votre rétractation — ${PLATFORM_NAME}`,
          htmlContent: getWithdrawalReceiptEmailHtml({
            name,
            email: parsed.data.email,
            offerLabel: payment.label,
            purchaseDateLabel: fmtDayLongMonthYear(payment.date),
            sentAtLabel: `${fmtDayLongMonthYear(sentAt)} à ${fmtTime(sentAt)}`,
            creditsRemoved: computation.creditsRemoved,
            refundEuros: computation.refundEuros,
          }),
        })) !== null;
      } catch (emailErr) {
        // The withdrawal is recorded either way; the admins are told below.
        console.error("[CREDITS_WITHDRAW] Échec envoi accusé de réception:", emailErr);
      }

      const refundLabel = computation.refundEuros.toFixed(2).replace(".", ",");
      const adminUrl = `${getPublicBaseUrl()}/admin`;
      for (const admin of await storage.getAdmins()) {
        sendEmail({
          to: admin.email,
          subject: `Rétractation à rembourser — ${PLATFORM_NAME}`,
          htmlContent: getNewAdminNotificationEmailHtml(
            admin.firstName,
            name,
            `se rétracte de l'achat « ${payment.label} » du ${fmtDayLongMonthYear(payment.date)}. ` +
              `À rembourser sous 14 jours sur le prestataire de paiement : ${refundLabel} €. ` +
              `Crédits retirés : ${computation.creditsRemoved}.` +
              (receiptSent ? "" : ` L'accusé de réception n'a pas pu être envoyé : l'envoyer à la main à ${parsed.data.email}.`),
            adminUrl,
          ),
        }).catch((err) => console.error("[CREDITS_WITHDRAW] Error sending to admin:", err));
      }

      const response: WithdrawalResponse = {
        creditsRemoved: computation.creditsRemoved,
        refundEuros: computation.refundEuros,
        sentAt: sentAt.toISOString(),
        receiptSent,
      };
      res.json(response);
    } catch (err) {
      console.error("[CREDITS_WITHDRAW] Error:", err);
      res.status(500).json({ message: "Erreur lors de la rétractation" });
    }
  });

  // Has this user already sent a deletion request that nobody handled yet?
  app.get("/api/account/deletion-request", requireAuth, async (req, res) => {
    try {
      const open = await storage.findOpenReportByReason(req.user!.id, ACCOUNT_DELETION_REASON);
      res.json({ pending: !!open });
    } catch (err) {
      console.error("[ACCOUNT_DELETION] Error:", err);
      res.status(500).json({ message: "Erreur" });
    }
  });

  // A user asks the team to delete their account. Nothing is deleted here: the
  // request lands in the admin's "Signalements" tab (and by e-mail) so a person
  // can check it and act. Unused credits are lost, hence the explicit confirmation.
  app.post("/api/account/deletion-request", requireAuth, async (req, res) => {
    try {
      const parsed = accountDeletionRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Confirmation requise", errors: parsed.error.flatten().fieldErrors });
      }
      const user = req.user as any;
      if (user.role === "ADMIN") {
        return res.status(403).json({ message: "Un compte administrateur ne se supprime pas par cette demande." });
      }

      // Credits belong to the senior (an aidant's request does not touch them).
      const credits = user.role === "SENIOR" ? await storage.getCreditBalance(user.id) : null;
      const creditsLine = credits !== null ? `Ateliers non utilisés : ${Math.max(credits, 0)}.` : "";
      const userName = `${user.firstName} ${user.lastName}`;
      // A second click (or a second tab) must not pile up requests.
      const { created } = await storage.createReportOnce({
        reporterId: user.id,
        reason: ACCOUNT_DELETION_REASON,
        message: `[Demande de suppression de compte] ${userName} (${user.email}, ${user.role}). ${creditsLine}`.trim(),
      });
      if (!created) {
        return res.json({ alreadyRequested: true, message: "Votre demande a déjà été envoyée à l'équipe." });
      }

      const adminUrl = `${getPublicBaseUrl()}/admin`;
      for (const admin of await storage.getAdmins()) {
        sendEmail({
          to: admin.email,
          subject: `Demande de suppression de compte — ${PLATFORM_NAME}`,
          htmlContent: getNewAdminNotificationEmailHtml(
            admin.firstName,
            userName,
            `demande la suppression de son compte (${user.email}, ${user.role}). ${creditsLine}`.trim(),
            adminUrl,
          ),
        }).catch((err) => console.error("[ACCOUNT_DELETION] Error sending to admin:", err));
      }

      res.status(201).json({ message: `Votre demande a été envoyée à l'équipe ${PLATFORM_NAME}.` });
    } catch (err) {
      console.error("[ACCOUNT_DELETION] Error:", err);
      res.status(500).json({ message: "Erreur lors de l'envoi de la demande" });
    }
  });

  app.post("/api/referent/contact-admin", requireReferent, adminEmailLimiter, async (req, res) => {
    try {
      const { referentContactSchema } = await import("../shared/schema");
      const parsed = referentContactSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ message: "Données invalides", errors: parsed.error.flatten().fieldErrors });
      }

      const user = req.user as any;
      const { subject, message } = parsed.data;

      await storage.createReport({
        reporterId: user.id,
        reason: "OTHER",
        message: `[Contact référent — ${subject}]\n\n${message}`,
      });

      const admins = await storage.getAdmins();
      const senderName = `${user.firstName} ${user.lastName}`;
      const baseUrl = getPublicBaseUrl();
      for (const admin of admins) {
        sendEmail({
          to: admin.email,
          subject: `${PLATFORM_NAME} — Message du référent sénior ${senderName} : ${subject}`,
          htmlContent: `<h2 style="color:#8b5cf6">Message du référent sénior</h2><p><strong>De :</strong> ${escapeHtml(senderName)} (${escapeHtml(user.email)})</p><p><strong>Sujet :</strong> ${escapeHtml(subject)}</p><hr><p>${escapeHtml(message).replace(/\n/g, "<br>")}</p><hr><p><a href="${escapeHtml(baseUrl)}/admin">Voir dans l'espace admin</a></p>`,
        }).catch(console.error);
      }

      res.json({ message: `Votre message a été envoyé à l'équipe ${PLATFORM_NAME}.` });
    } catch (err) {
      console.error("[REFERENT_CONTACT] Error:", err);
      res.status(500).json({ message: "Erreur lors de l'envoi du message" });
    }
  });

  return httpServer;
}
