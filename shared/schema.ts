import { z } from "zod";
import { NPS_MIN_SCORE, NPS_MAX_SCORE } from "./nps";
import { WORKSHOP_MINUTES, FREE_FIRST_MEETING_MAX_MINUTES, WORKSHOP_DURATION_MESSAGE } from "./credits";
import { ATELIERS } from "./ateliers";
import { CANCEL_REASON_MAX } from "./meeting-check";

/** Length caps of the profile fields (a 50 000-char first name was accepted before the 2026-12-01 audit). */
export const NAME_MAX = 80;
export const TEXT_MAX = 200;
const NAME_TOO_LONG = `${NAME_MAX} caractères au plus`;
const TEXT_TOO_LONG = `${TEXT_MAX} caractères au plus`;

/**
 * Minimum age of a junior at sign-up: 16, the legal age to sign an
 * employment contract (Code du travail L.4153-1 ; the 14-15 exception covers
 * school holidays only, not the CDI intermittent used by FEVES).
 */
export const JUNIOR_MIN_AGE = 16;
export const BIRTH_YEAR_MIN = 1900;

/** Full years between a "YYYY-MM-DD" birth date and `now` (administrative date, read in UTC). */
export function ageOn(birthISO: string, now: Date): number {
  const [y, m, d] = birthISO.split("-").map(Number);
  let age = now.getUTCFullYear() - y;
  if (now.getUTCMonth() + 1 < m || (now.getUTCMonth() + 1 === m && now.getUTCDate() < d)) age--;
  return age;
}

/** "YYYY-MM-DD", a real calendar day, between 1900 and today. Empty = not given. */
const birthDateField = z.preprocess(
  (val) => (val === "" ? undefined : val),
  z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Date de naissance invalide")
    .refine((v) => {
      const d = new Date(`${v}T00:00:00Z`);
      return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
    }, "Date de naissance invalide")
    .refine((v) => Number(v.slice(0, 4)) >= BIRTH_YEAR_MIN, "Date de naissance invalide")
    .refine((v) => new Date(`${v}T00:00:00Z`) <= new Date(), "La date de naissance ne peut pas être dans le futur")
    .optional(),
);

export type Role = "ADMIN" | "SENIOR" | "JUNIOR" | "REFERENT_SENIOR" | "TEACHER";
export type UserStatus = "PENDING_VALIDATION" | "ACTIVE" | "SUSPENDED" | "BANNED";
export type RelationStatus = "PENDING" | "PENDING_FIRST_MEETING" | "ACTIVE" | "PAUSED" | "CLOSED";
export type InterventionStatus = "PROPOSED" | "CONFIRMED" | "CANCELLED" | "DONE" | "COMPLETED_PENDING_FEEDBACK" | "COMPLETED";
export type NotificationType = "RELATION_REQUEST" | "INTERVENTION_PROPOSED" | "INTERVENTION_CONFIRMED" | "FEEDBACK_REMINDER" | "MEETING_CHECK" | "NEW_MESSAGE" | "SYSTEM";
export type AvailabilityKind = "AVAILABLE" | "UNAVAILABLE";

export interface User {
  id: string;
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  role: Role;
  status: UserStatus;
  birthDate: string | null;
  birthPlace: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  postalCode: string | null;
  bio: string | null;
  desiredActivity: string | null;
  schoolName: string | null;
  referentTitle: string | null;
  referentFirstName: string | null;
  referentLastName: string | null;
  referentEmail: string | null;
  trustedPersonName: string | null;
  trustedPersonEmail: string | null;
  linkedSeniorId: string | null;
  validatorEmail: string | null;
  validationToken: string | null;
  validationExpiry: Date | null;
  /** Address proven (link clicked). Null = reminder banner, never blocks login. */
  emailVerifiedAt: Date | string | null;
  profilePhoto: string | null;
  subscriptionActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface Category {
  id: string;
  name: string;
  createdAt: Date;
}

export interface UserCategory {
  id: string;
  userId: string;
  categoryId: string;
}

export interface Relation {
  id: string;
  seniorId: string;
  juniorId: string;
  status: RelationStatus;
  createdAt: Date;
}

export interface Intervention {
  id: string;
  relationId: string;
  scheduledDate: Date;
  durationMinutes: number;
  location: string | null;
  tasks: string[];
  status: InterventionStatus;
  seniorRating: number | null;
  seniorComment: string | null;
  juniorRating: number | null;
  juniorComment: string | null;
  feedbackReminderSentAt: Date | null;
  /** Free first meeting of the relation: no credit reserved nor debited. */
  isFree: boolean;
  createdAt: Date;
}

export interface Availability {
  id: string;
  userId: string;
  startAt: Date;
  endAt: Date;
  kind: AvailabilityKind;
  createdAt: Date;
}

export interface Notification {
  id: string;
  userId: string;
  type: NotificationType;
  title: string;
  message: string;
  link: string | null;
  isRead: boolean;
  createdAt: Date;
}

export interface Favorite {
  id: string;
  seniorId: string;
  juniorId: string;
  createdAt: Date;
}

export interface TeacherStudent {
  id: string;
  teacherId: string;
  studentId: string;
  createdAt: Date;
}

export interface TeacherComment {
  id: string;
  teacherId: string;
  studentId: string;
  content: string;
  createdAt: Date;
  updatedAt: Date;
}

export const createTeacherCommentSchema = z.object({
  content: z.string().min(1, "Contenu requis").max(2000, "Commentaire trop long"),
});

export const updateTeacherCommentSchema = z.object({
  content: z.string().min(1, "Contenu requis").max(2000, "Commentaire trop long"),
});

export const updateStudentBioSchema = z.object({
  bio: z.preprocess((v) => (v === "" ? undefined : v), z.string().max(500).optional()),
  desiredActivity: z.preprocess((v) => (v === "" ? undefined : v), z.string().max(TEXT_MAX, TEXT_TOO_LONG).optional()),
});

export const createTeacherSchema = z.object({
  email: z.string().email("Email invalide"),
  password: z.string().min(6, "Le mot de passe doit faire au moins 6 caractères"),
  firstName: z.string().trim().min(1, "Prénom requis").max(NAME_MAX, NAME_TOO_LONG),
  lastName: z.string().trim().min(1, "Nom requis").max(NAME_MAX, NAME_TOO_LONG),
  phone: z.preprocess((v) => (v === "" ? undefined : v), z.string().optional()),
});

export type CreateTeacherCommentInput = z.infer<typeof createTeacherCommentSchema>;
export type UpdateStudentBioInput = z.infer<typeof updateStudentBioSchema>;
export type CreateTeacherInput = z.infer<typeof createTeacherSchema>;

export const loginSchema = z.object({
  email: z.string().email("Email invalide"),
  password: z.string().min(6, "Le mot de passe doit faire au moins 6 caractères"),
});

const optionalString = z.preprocess(
  (val) => (val === "" ? undefined : val),
  z.string().max(TEXT_MAX, TEXT_TOO_LONG).optional()
);

const optionalEmail = z.preprocess(
  (val) => (val === "" ? undefined : val),
  z.string().email("Adresse e-mail invalide").optional()
);

const FREEMAIL_DOMAINS = [
  "gmail.com", "yahoo.fr", "yahoo.com", "hotmail.com", "hotmail.fr",
  "outlook.com", "outlook.fr", "orange.fr", "wanadoo.fr", "free.fr",
  "sfr.fr", "laposte.net", "live.com", "live.fr", "icloud.com",
  "protonmail.com", "gmx.com", "gmx.fr", "aol.com", "mail.com",
];

const isDev = typeof process !== "undefined"
  ? process.env.NODE_ENV !== "production"
  : true;

export const insertUserBaseSchema = z.object({
  email: z.string().email("Email invalide"),
  password: z.string().min(6, "Le mot de passe doit faire au moins 6 caractères"),
  firstName: z.string().trim().min(1, "Prénom requis").max(NAME_MAX, NAME_TOO_LONG),
  lastName: z.string().trim().min(1, "Nom requis").max(NAME_MAX, NAME_TOO_LONG),
  role: z.enum(["SENIOR", "JUNIOR"]),
  birthDate: birthDateField,
  birthPlace: optionalString,
  phone: optionalString,
  address: optionalString,
  city: optionalString,
  postalCode: optionalString,
  bio: z.preprocess(
    (val) => (val === "" ? undefined : val),
    z.string().max(500).optional()
  ),
  desiredActivity: optionalString,
  schoolName: optionalString,
  referentTitle: optionalString,
  referentFirstName: optionalString,
  referentLastName: optionalString,
  referentEmail: optionalEmail,
  trustedPersonName: optionalString,
  trustedPersonEmail: optionalEmail,
  validatorEmail: z.string().email("Email du validateur requis"),
  categoryIds: z.array(z.string()).optional(),
  // Checked by requireTermsAccepted (a refinement, so that the other field
  // errors still show when the box is not ticked).
  acceptTerms: z.boolean().optional(),
});

/**
 * The CGU must be accepted, and the privacy policy shown, at sign-up (RGPD
 * art. 13: information when data is collected). Enforced by the server: no
 * account is created without it.
 */
export function requireTermsAccepted(data: { acceptTerms?: boolean }, ctx: z.RefinementCtx) {
  if (data.acceptTerms !== true) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["acceptTerms"],
      message: "Vous devez accepter les conditions d'utilisation pour vous inscrire",
    });
  }
}

/**
 * Contact required at sign-up: the trusted person (aidant) for a senior, the
 * teacher for a junior. Without it nobody can validate the account. Each issue
 * points at the exact field, so the form shows the message under it.
 * Shared by client and server (the server is the one that really enforces it).
 */
export function requireValidatorContact(
  data: {
    role: "SENIOR" | "JUNIOR";
    email: string;
    trustedPersonName?: string;
    trustedPersonEmail?: string;
    referentLastName?: string;
    referentEmail?: string;
  },
  ctx: z.RefinementCtx,
) {
  const isSenior = data.role === "SENIOR";
  const nameKey = isSenior ? "trustedPersonName" : "referentLastName";
  const emailKey = isSenior ? "trustedPersonEmail" : "referentEmail";
  const name = (isSenior ? data.trustedPersonName : data.referentLastName)?.trim();
  const email = (isSenior ? data.trustedPersonEmail : data.referentEmail)?.trim();
  const who = isSenior ? "de votre personne de confiance (aidant)" : "de votre professeur";

  if (!name) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: [nameKey], message: `Le nom ${who} est obligatoire` });
  }
  if (!email) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: [emailKey], message: `L'adresse e-mail ${who} est obligatoire` });
  } else if (email.toLowerCase() === data.email.toLowerCase().trim()) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: [emailKey],
      message: "Cette adresse doit être différente de la vôtre",
    });
  }
}

/** Un jeune doit donner sa date de naissance : elle décide des règles du travail des mineurs. */
export const juniorHasBirthDate = (data: { role: string; birthDate?: string }) =>
  data.role !== "JUNIOR" || (!!data.birthDate && !Number.isNaN(new Date(data.birthDate).getTime()));
export const JUNIOR_BIRTHDATE_ERROR = { message: "Date de naissance requise pour un jeune", path: ["birthDate"] };
/** Un jeune doit donner son lieu de naissance : la déclaration d'embauche l'exige (C. trav. R1221-1). */
export const juniorHasBirthPlace = (data: { role: string; birthPlace?: string }) =>
  data.role !== "JUNIOR" || !!data.birthPlace?.trim();
export const JUNIOR_BIRTHPLACE_ERROR = { message: "Lieu de naissance requis pour un jeune", path: ["birthPlace"] };
/** A junior must be at least JUNIOR_MIN_AGE (the format itself is checked by birthDateField). */
export const juniorOldEnough = (data: { role: string; birthDate?: string }) =>
  data.role !== "JUNIOR" || !data.birthDate || !/^\d{4}-\d{2}-\d{2}$/.test(data.birthDate) || ageOn(data.birthDate, new Date()) >= JUNIOR_MIN_AGE;
export const JUNIOR_AGE_ERROR = { message: `Il faut avoir au moins ${JUNIOR_MIN_AGE} ans pour s'inscrire comme jeune`, path: ["birthDate"] };

export const insertUserSchema = insertUserBaseSchema.superRefine(requireValidatorContact).superRefine(requireTermsAccepted).refine(juniorHasBirthDate, JUNIOR_BIRTHDATE_ERROR).refine(juniorHasBirthPlace, JUNIOR_BIRTHPLACE_ERROR).refine(juniorOldEnough, JUNIOR_AGE_ERROR).refine(
  (data) => data.email.toLowerCase().trim() !== data.validatorEmail.toLowerCase().trim(),
  { message: "Le validateur ne peut pas être vous-même", path: ["validatorEmail"] }
).refine(
  (data) => {
    if (data.role !== "JUNIOR" || isDev) return true;
    const domain = data.validatorEmail.split("@")[1]?.toLowerCase();
    return !FREEMAIL_DOMAINS.includes(domain);
  },
  { message: "Le validateur Junior doit utiliser un email professionnel ou institutionnel", path: ["validatorEmail"] }
);

/**
 * Datetime ISO complet, heure obligatoire.
 *
 * Une date seule ("2026-08-17") était jusqu'ici acceptée et interprétée à
 * minuit — inexploitable dès lors qu'on contraint la proposition aux plages
 * horaires déclarées par le jeune.
 *
 * Le fuseau est obligatoire (Z ou ±hh:mm). Une heure sans fuseau
 * ("2026-08-17T14:00") était lue dans le fuseau du serveur : UTC sur Render,
 * Paris en dev. Une rencontre saisie à 14h par l'admin s'affichait alors à
 * 10h en Guadeloupe. Les formulaires envoient un instant UTC calculé depuis
 * l'heure de Guadeloupe (créneaux du jeune, gpDateTimeToUtc).
 */
const isoDateTime = z
  .string()
  .regex(
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/,
    "Date et heure requises avec fuseau (format ISO, ex. 2026-08-17T18:00:00.000Z)",
  )
  .refine((v) => !Number.isNaN(new Date(v).getTime()), "Date invalide");

/**
 * 1 atelier = 1 h = 1 service (décision du 2026-12-14). 30 min n'est accepté
 * ici que pour la rencontre offerte : que ce soit bien la première de la
 * relation est vérifié par le serveur dans la transaction de création.
 */
const workshopDurationSchema = z
  .number()
  .refine((v) => v === WORKSHOP_MINUTES || v === FREE_FIRST_MEETING_MAX_MINUTES, WORKSHOP_DURATION_MESSAGE)
  .default(WORKSHOP_MINUTES);

/** Exactement un atelier de la liste officielle (shared/ateliers.ts). */
const workshopTasksSchema = z
  .array(z.enum(ATELIERS), { required_error: "Choisissez un atelier" })
  .min(1, "Choisissez un atelier")
  .max(1, "Un seul atelier par demande");

export const insertInterventionSchema = z.object({
  relationId: z.string().min(1),
  scheduledDate: isoDateTime,
  durationMinutes: workshopDurationSchema,
  location: z.string().optional(),
  tasks: workshopTasksSchema,
});

/** Sénior, aidant ou admin qui annule : motif facultatif (lu par l'admin). */
export const cancelInterventionSchema = z.object({
  reason: z.string().trim().max(CANCEL_REASON_MAX, "Motif trop long").optional(),
});

/** Jeune qui refuse une demande : motif obligatoire, pour l'admin et son professeur. */
export const declineInterventionSchema = z.object({
  reason: z
    .string({ required_error: "Indiquez pourquoi vous ne pouvez pas" })
    .trim()
    .min(3, "Indiquez pourquoi vous ne pouvez pas")
    .max(CANCEL_REASON_MAX, "Motif trop long"),
});

export const feedbackSchema = z.object({
  rating: z.number().int("La note doit être un nombre entier").min(1).max(5),
  comment: z.string().max(1000).optional(),
});

// Not feedbackSchema: its min(1) would reject a score of 0, which is valid for NPS.
export const npsSchema = z.object({
  score: z
    .number({ invalid_type_error: "La note doit être un nombre" })
    .int("La note doit être un entier")
    .min(NPS_MIN_SCORE, `La note minimale est ${NPS_MIN_SCORE}`)
    .max(NPS_MAX_SCORE, `La note maximale est ${NPS_MAX_SCORE}`),
  reason: z.string().trim().max(1000).nullish(),
});

/** A single slot covers one day at most (longer periods go through the weekly pattern). */
export const AVAILABILITY_MAX_HOURS = 24;

export const createAvailabilitySchema = z
  .object({
    startAt: isoDateTime,
    endAt: isoDateTime,
    kind: z.enum(["AVAILABLE", "UNAVAILABLE"]).default("AVAILABLE"),
  })
  .refine((data) => new Date(data.endAt) > new Date(data.startAt), {
    message: "La fin doit être après le début",
    path: ["endAt"],
  })
  .refine(
    (data) => new Date(data.endAt).getTime() - new Date(data.startAt).getTime() <= AVAILABILITY_MAX_HOURS * 3_600_000,
    { message: `Un créneau dure ${AVAILABILITY_MAX_HOURS} h au plus`, path: ["endAt"] },
  )
  .refine((data) => new Date(data.endAt) > new Date(), {
    message: "Ce créneau est déjà passé",
    path: ["startAt"],
  });

const timeHHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Format attendu HH:MM");
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Format attendu YYYY-MM-DD");

export const createDateExceptionSchema = z
  .object({
    date: isoDate,
    kind: z.enum(["AVAILABLE", "UNAVAILABLE"]),
    startTime: timeHHMM.optional(),
    endTime: timeHHMM.optional(),
  })
  .refine(
    (data) => (data.startTime === undefined) === (data.endTime === undefined),
    { message: "startTime et endTime doivent être fournis ensemble ou omis tous les deux", path: ["endTime"] }
  )
  .refine((data) => !data.startTime || !data.endTime || data.endTime > data.startTime, {
    message: "L'heure de fin doit être après l'heure de début",
    path: ["endTime"],
  });

// HH:MM strings compare correctly as text.
export const recurringSlotSchema = z
  .object({
    dayOfWeek: z.number().int().min(0).max(6),
    startTime: timeHHMM,
    endTime: timeHHMM,
  })
  .refine((slot) => slot.endTime > slot.startTime, {
    message: "L'heure de fin doit être après l'heure de début",
    path: ["endTime"],
  });

const MAX_RECURRING_RANGE_DAYS = 90;

export const createRecurringAvailabilitiesSchema = z
  .object({
    from: isoDate,
    to: isoDate,
    slots: z.array(recurringSlotSchema).min(1),
  })
  .refine((data) => data.to >= data.from, {
    message: "to doit être après from",
    path: ["to"],
  })
  .refine(
    (data) => {
      const days = (new Date(data.to).getTime() - new Date(data.from).getTime()) / 86_400_000;
      return days <= MAX_RECURRING_RANGE_DAYS;
    },
    { message: `Plage limitée à ${MAX_RECURRING_RANGE_DAYS} jours`, path: ["to"] }
  );

/** Planning habituel mémorisé sur le jeune (User.availabilityTemplate). */
export const availabilityTemplateSchema = z.array(recurringSlotSchema).min(1);
export type AvailabilityTemplate = z.infer<typeof availabilityTemplateSchema>;

export const EXTEND_AVAILABILITY_WEEK_OPTIONS = [2, 4, 8] as const;

export const extendAvailabilitiesSchema = z.object({
  weeks: z
    .number()
    .int()
    .refine((w) => (EXTEND_AVAILABILITY_WEEK_OPTIONS as readonly number[]).includes(w), "Durée invalide"),
});

export { MAX_RECURRING_RANGE_DAYS };

export const createRelationSchema = z.object({
  juniorId: z.string().min(1, "ID du Junior requis"),
});

export const updateUserCategoriesSchema = z.object({
  categoryIds: z.array(z.string().min(1)).max(100),
});

export type UpdateUserCategoriesInput = z.infer<typeof updateUserCategoriesSchema>;

export const updateProfileSchema = z.object({
  firstName: z.string().trim().min(1, "Prénom requis").max(NAME_MAX, NAME_TOO_LONG).optional(),
  lastName: z.string().trim().min(1, "Nom requis").max(NAME_MAX, NAME_TOO_LONG).optional(),
  birthPlace: optionalString,
  phone: optionalString,
  address: optionalString,
  city: optionalString,
  postalCode: optionalString,
  bio: z.preprocess(
    (val) => (val === "" ? undefined : val),
    z.string().max(500).optional()
  ),
  desiredActivity: optionalString,
  trustedPersonName: optionalString,
  trustedPersonEmail: optionalEmail,
  schoolName: optionalString,
  referentTitle: optionalString,
  referentFirstName: optionalString,
  referentLastName: optionalString,
});

export interface PaymentRecord {
  id: string;
  /** Null once the buyer's account is deleted (the payment is kept 10 years). */
  userId: string | null;
  buyerName: string | null;
  buyerEmail: string | null;
  amount: number;
  label: string;
  date: Date;
  createdAt: Date;
}

export interface CreditLedgerEntry {
  id: string;
  seniorId: string;
  type: "PURCHASE" | "CONSUMPTION" | "ADJUSTMENT";
  amount: number;
  reason: string;
  createdAt: Date;
}

export const createPaymentSchema = z.object({
  userId: z.string().min(1, "Utilisateur requis"),
  amount: z.number().positive("Montant doit être positif"),
  label: z.string().min(1, "Libellé requis").max(TEXT_MAX, TEXT_TOO_LONG),
  date: z.string().refine((v) => !Number.isNaN(new Date(v).getTime()), "Date invalide").optional(),
  credits: z.number().int().positive().optional(),
});

export const checkoutSchema = z.object({
  offerId: z.string().min(1, "Offre requise"),
  // "Use my credits before the end of the 14 days" (Code conso L221-25): the
  // buyer's express request, ticked by hand (never pre-ticked) before paying.
  // Required to buy: credits are meant to be used right away. The buyer keeps
  // the right of withdrawal and only pays for workshops already held.
  earlyStartRequested: z.literal(true, {
    errorMap: () => ({ message: "Cochez la case pour pouvoir utiliser vos crédits tout de suite" }),
  }),
});

/** Declaration sent by the "Renoncer au contrat ici" function (Code conso D221-5). */
export const withdrawalRequestSchema = z.object({
  firstName: z.string().trim().min(1, "Prénom requis").max(100),
  lastName: z.string().trim().min(1, "Nom requis").max(100),
  email: z.string().trim().email("Adresse e-mail invalide").max(200),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(6, "Mot de passe actuel requis"),
  newPassword: z.string().min(6, "Le nouveau mot de passe doit faire au moins 6 caractères"),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().toLowerCase().email("Email invalide"),
});

// Link "Confirmer mon adresse e-mail" (signed token, see server/lib/email-verification.ts).
export const verifyEmailSchema = z.object({
  token: z.string().min(1).max(1000),
});

export const resetPasswordSchema = z.object({
  token: z.string().min(1, "Lien invalide").max(200, "Lien invalide"),
  password: z.string().min(6, "Le mot de passe doit faire au moins 6 caractères").max(200),
});

export const createRecommendationSchema = z.object({
  seniorId: z.string().min(1),
  juniorId: z.string().min(1),
  note: z.string().trim().max(500).optional(),
});

export const createAdminSchema = z.object({
  email: z.string().email("Email invalide"),
  password: z.string().min(6, "Le mot de passe doit faire au moins 6 caractères"),
  firstName: z.string().trim().min(1, "Prénom requis").max(NAME_MAX, NAME_TOO_LONG),
  lastName: z.string().trim().min(1, "Nom requis").max(NAME_MAX, NAME_TOO_LONG),
});

/**
 * POST /api/validate. `aidant` is optional: the trusted person who validates a
 * senior's registration may open their own aidant (REFERENT_SENIOR) space in
 * the same step. Their e-mail is the one the validation link was sent to, so
 * it is never taken from the request.
 */
// Account opened from the validation link: the aidant of a senior, or the
// teacher of a junior. The e-mail is never taken from here (validatorEmail).
export const validatorAccountSchema = z.object({
  firstName: z.string().trim().min(1, "Prénom requis").max(100),
  lastName: z.string().trim().min(1, "Nom requis").max(100),
  password: z.string().min(6, "Le mot de passe doit faire au moins 6 caractères"),
});

export const validateRegistrationSchema = z
  .object({
    token: z.string().min(1, "Token manquant"),
    aidant: validatorAccountSchema.optional(),
    teacher: validatorAccountSchema.optional(),
  })
  .refine((d) => !(d.aidant && d.teacher), { message: "Un seul compte à créer", path: ["teacher"] });

export const refuseRegistrationSchema = z.object({
  token: z.string().min(1, "Token manquant"),
});

export const createReferentSchema = z.object({
  email: z.string().email("Email invalide"),
  password: z.string().min(6, "Le mot de passe doit faire au moins 6 caractères"),
  firstName: z.string().trim().min(1, "Prénom requis").max(NAME_MAX, NAME_TOO_LONG),
  lastName: z.string().trim().min(1, "Nom requis").max(NAME_MAX, NAME_TOO_LONG),
  linkedSeniorId: z.string().min(1, "Sénior lié requis"),
  phone: z.preprocess((val) => (val === "" ? undefined : val), z.string().optional()),
});

export const referentInterventionSchema = z.object({
  relationId: z.string().min(1, "Relation requise"),
  scheduledDate: isoDateTime,
  durationMinutes: workshopDurationSchema,
  location: z.string().optional(),
  tasks: workshopTasksSchema,
});

export const referentContactSchema = z.object({
  subject: z.string().min(1, "Sujet requis").max(200),
  message: z.string().min(10, "Message trop court").max(2000),
});

/**
 * Demande de suppression de compte : la confirmation explicite (les ateliers
 * non utilises seront perdus) est exigee aussi cote serveur, pas seulement
 * par la fenetre du client.
 */
export const accountDeletionRequestSchema = z.object({
  confirmed: z.literal(true, { errorMap: () => ({ message: "Confirmation requise" }) }),
});

export type CreateReferentInput = z.infer<typeof createReferentSchema>;
export type ReferentInterventionInput = z.infer<typeof referentInterventionSchema>;
export type ReferentContactInput = z.infer<typeof referentContactSchema>;

/**
 * Historique des rencontres, partagé par toutes les interfaces.
 *
 * Le périmètre (quelles rencontres) ET la visibilité des feedbacks sont décidés
 * serveur à partir du rôle de l'appelant. Un feedback à `null` peut donc
 * signifier « non renseigné » ou « pas le droit de le lire » : le client ne fait
 * pas la différence, et c'est voulu — la réponse JSON ne transporte jamais un
 * commentaire que le viewer n'a pas le droit de voir.
 */
export interface MeetingHistoryEntry {
  id: string;
  relationId: string;
  scheduledDate: string; // ISO
  durationMinutes: number;
  location: string | null;
  tasks: string[]; // = services / ateliers
  status: InterventionStatus;
  seniorId: string;
  juniorId: string;
  seniorName: string;
  juniorName: string;
  seniorRating: number | null;
  seniorComment: string | null;
  juniorRating: number | null;
  juniorComment: string | null;
  /**
   * Who closed the meeting (contrôle admin) : null tant qu'elle n'est pas
   * clôturée, ou pour une rencontre clôturée avant le 2026-11-10.
   */
  closure: {
    at: string; // ISO
    by: "AUTO" | "SENIOR" | "AIDANT" | "ADMIN" | "UNKNOWN";
    name: string | null;
  } | null;
  /**
   * Who cancelled the meeting (JUNIOR = refusal before accepting). `reason`
   * is filled only for ADMIN / TEACHER viewers (scopeFeedback) : the junior's
   * reason never reaches the senior or the aidant. Null for a meeting
   * cancelled before 2026-11-30.
   */
  cancellation: {
    at: string; // ISO
    by: "JUNIOR" | "SENIOR" | "AIDANT" | "ADMIN" | "UNKNOWN";
    name: string | null;
    reason: string | null;
  } | null;
}

/**
 * Agrégats calculés sur les seules rencontres effectivement réalisées
 * (COMPLETED et COMPLETED_PENDING_FEEDBACK) : une rencontre annulée ou encore
 * au stade de proposition ne représente aucune heure passée.
 *
 * ⚠️ `byService` : une rencontre porte plusieurs ateliers, et sa durée est
 * comptée entière pour chacun. La somme des `minutes` de byService peut donc
 * dépasser `totalMinutes` — ce sont des heures par service, pas une partition.
 */
export interface MeetingHistorySummary {
  totalMeetings: number;
  totalMinutes: number;
  byService: { service: string; count: number; minutes: number }[];
}

export interface MeetingHistoryResponse {
  entries: MeetingHistoryEntry[]; // triées par scheduledDate DESC
  summary: MeetingHistorySummary;
}

export const INTERVENTION_STATUSES = [
  "PROPOSED",
  "CONFIRMED",
  "CANCELLED",
  "DONE",
  "COMPLETED_PENDING_FEEDBACK",
  "COMPLETED",
] as const;

/** Statuts comptabilisés dans le récap heures/services. */
export const COMPLETED_STATUSES: InterventionStatus[] = ["COMPLETED", "COMPLETED_PENDING_FEEDBACK"];

export const meetingHistoryQuerySchema = z.object({
  userId: z.string().min(1).optional(),
  status: z
    .union([z.enum(INTERVENTION_STATUSES), z.array(z.enum(INTERVENTION_STATUSES))])
    .optional()
    .transform((v) => (v === undefined ? undefined : Array.isArray(v) ? v : [v])),
  from: isoDate.optional(),
  to: isoDate.optional(),
});

export type MeetingHistoryQuery = z.infer<typeof meetingHistoryQuerySchema>;

/** Admins pass ?seniorId= to read a given senior's credits; others ignore it. */
export const creditsQuerySchema = z.object({
  seniorId: z.string().min(1).max(64).optional(),
});

/** Mollie payment id, added by the server to the success URL (?payment_id=). */
export const checkoutStatusQuerySchema = z.object({
  paymentId: z.string().regex(/^tr_[A-Za-z0-9]+$/, "Identifiant de paiement invalide").max(255),
});

/** Largest number of credits an admin can add or remove in one adjustment. */
export const CREDIT_ADJUSTMENT_MAX = 10;

/**
 * Reference of the operation at the payment provider or the bank: a Mollie
 * payment / refund / chargeback ("tr_", "re_", "chb_") or a Qonto transfer
 * reference (no fixed format). Mollie-looking ids must be well-formed, so a
 * typo does not go unnoticed.
 */
const externalReference = z
  .string()
  .trim()
  .min(3, "Référence trop courte")
  .max(100, "Référence trop longue")
  .regex(/^[A-Za-z0-9_\-./]+$/, "Lettres, chiffres et - _ . / uniquement")
  .refine((ref) => !/^(tr|re|chb)_/.test(ref) || /^(tr|re|chb)_[A-Za-z0-9]+$/.test(ref), {
    message: "Référence Mollie mal formée (ex. re_AbC123)",
  });

/**
 * Admin adds or removes credits by hand. The note says why (kept for the
 * admins, never shown to the senior). After a refund, the reference of the
 * refund is required so the money can always be traced.
 */
export const creditAdjustmentSchema = z
  .object({
    seniorId: z.string().min(1).max(64),
    amount: z
      .number()
      .int("Nombre entier de crédits")
      .min(-CREDIT_ADJUSTMENT_MAX, `${CREDIT_ADJUSTMENT_MAX} crédits maximum par ajustement`)
      .max(CREDIT_ADJUSTMENT_MAX, `${CREDIT_ADJUSTMENT_MAX} crédits maximum par ajustement`)
      .refine((n) => n !== 0, "Le nombre de crédits ne peut pas être 0"),
    afterRefund: z.boolean(),
    externalReference: externalReference.optional(),
    adminNote: z
      .string()
      .trim()
      .min(10, "Expliquez la raison (10 caractères minimum)")
      .max(500, "500 caractères maximum"),
  })
  .refine((d) => !d.afterRefund || d.amount < 0, {
    message: "Après un remboursement, on retire des crédits",
    path: ["amount"],
  })
  .refine((d) => !d.afterRefund || !!d.externalReference, {
    message: "Référence du remboursement obligatoire (Mollie re_… ou virement Qonto)",
    path: ["externalReference"],
  });

export const npsQuerySchema = z
  .object({
    from: isoDate.optional(),
    to: isoDate.optional(),
  })
  // ISO dates compare correctly as strings. Without this, an inverted range
  // returns an empty report that reads as "no data".
  .refine((q) => !q.from || !q.to || q.from <= q.to, {
    message: "La date de début doit précéder la date de fin",
    path: ["to"],
  });

export type ReportReason = "PERSON" | "QUESTION" | "OTHER";
export type ReportStatus = "OPEN" | "HANDLED";

export interface Report {
  id: string;
  reporterId: string;
  targetId: string | null;
  relationId: string | null;
  reason: ReportReason;
  message: string;
  status: ReportStatus;
  createdAt: Date;
}

export const insertReportSchema = z.object({
  reason: z.enum(["PERSON", "QUESTION", "OTHER"]),
  relationId: z.string().optional(),
  message: z.string().max(2000).optional(),
});

export type InsertReport = z.infer<typeof insertReportSchema>;

export type LoginInput = z.infer<typeof loginSchema>;
export type InsertUser = z.infer<typeof insertUserSchema>;
export type InsertIntervention = z.infer<typeof insertInterventionSchema>;
export type FeedbackInput = z.infer<typeof feedbackSchema>;
export type NpsInput = z.infer<typeof npsSchema>;
export type CreateAvailabilityInput = z.infer<typeof createAvailabilitySchema>;
export type CreateDateExceptionInput = z.infer<typeof createDateExceptionSchema>;
export type CreateRecurringAvailabilitiesInput = z.infer<typeof createRecurringAvailabilitiesSchema>;
export type CreateRelationInput = z.infer<typeof createRelationSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type CreatePaymentInput = z.infer<typeof createPaymentSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
export type CreateAdminInput = z.infer<typeof createAdminSchema>;
