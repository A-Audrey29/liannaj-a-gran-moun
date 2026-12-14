import { prisma } from "./prisma";
import {
  isMeetingOverdue,
  overdueStartBefore,
  isMeetingAutoCompletable,
  autoCompleteStartBefore,
} from "../shared/meeting-check";
import type { User, Category, UserCategory, Relation, Intervention, AdminRecommendation, Notification, PaymentRecord, Favorite, Conversation, Message, PushSubscription, Report, TeacherStudent, TeacherComment, Availability, CreditLedger, NpsResponse } from "../generated/prisma/client.ts";
import { Prisma } from "../generated/prisma/client.ts";
import { COMPLETED_STATUSES } from "../shared/schema";
import { FREE_FIRST_MEETING_MAX_MINUTES, isValidWorkshopMinutes } from "../shared/credits";
import { NPS_COOLDOWN_DAYS, NPS_SEGMENTS, type NpsSegment } from "../shared/nps";
import { computeWithdrawal, isWithinWithdrawalPeriod, type WithdrawalComputation } from "../shared/withdrawal";
import { effectiveWarnedAt, householdActivity, type HouseholdMember } from "../shared/inactivity";

/**
 * The payment behind a purchase line, with the person who paid. For an online
 * purchase that is the buyer (senior or aidant); for a payment entered by an
 * admin, the user the payment was entered for, not the admin.
 */
/** Payer of a purchase: null user once their account is deleted (buyerName stays). */
export type LedgerPayment = { user: { id: string; firstName: string; lastName: string } | null; buyerName: string | null };
const LEDGER_PAYMENT_INCLUDE = {
  select: { user: { select: { id: true, firstName: true, lastName: true } }, buyerName: true },
} as const;

/** An inactive account with its household activity already resolved. */
export type InactiveUser = User & {
  lastActivityAt: Date;
  activityVia: HouseholdMember | null;
  /** The other members of the household (senior / aidants), for the e-mail. */
  household: HouseholdMember[];
};

/**
 * Périmètre d'un historique de rencontres. Construit serveur à partir du rôle
 * de l'appelant — un identifiant venu de la query ne devient un scope qu'après
 * contrôle d'habilitation dans la route.
 */
export type MeetingHistoryScope =
  | { kind: "all" }
  | { kind: "user"; userId: string }
  | { kind: "senior"; seniorId: string }
  | { kind: "students"; studentIds: string[] };

export interface MeetingHistoryFilters {
  status?: Intervention["status"][];
  from?: Date;
  to?: Date;
}

/** The slice of the session user needed to decide NPS eligibility. */
export interface NpsRespondent {
  id: string;
  role: string;
  linkedSeniorId: string | null;
}

/**
 * Why someone cannot answer the NPS now. The route maps ROLE and NO_MEETING to
 * 403 and COOLDOWN to 409.
 */
export type NpsIneligibleReason = "ROLE" | "NO_MEETING" | "COOLDOWN";

type NpsDb = Prisma.TransactionClient | typeof prisma;

/**
 * Eligibility, decided server-side only: right role, at least one meeting
 * actually held for the senior (the referent's senior when a referent), and no
 * answer in the last NPS_COOLDOWN_DAYS days.
 */
async function findNpsIneligibility(db: NpsDb, user: NpsRespondent): Promise<NpsIneligibleReason | null> {
  if (!NPS_SEGMENTS.includes(user.role as NpsSegment)) return "ROLE";

  const seniorId = user.role === "SENIOR" ? user.id : user.linkedSeniorId;
  if (!seniorId) return "NO_MEETING";

  const heldMeeting = await db.intervention.findFirst({
    where: { status: { in: COMPLETED_STATUSES }, relation: { seniorId } },
    select: { id: true },
  });
  if (!heldMeeting) return "NO_MEETING";

  const cutoff = new Date(Date.now() - NPS_COOLDOWN_DAYS * 24 * 60 * 60 * 1000);
  const recentAnswer = await db.npsResponse.findFirst({
    where: { userId: user.id, createdAt: { gt: cutoff } },
    select: { id: true },
  });
  return recentAnswer ? "COOLDOWN" : null;
}

export { FREE_FIRST_MEETING_MAX_MINUTES };

/** Planned and not yet held: these meetings reserve a credit. */
const RESERVING_STATUSES = ["PROPOSED", "CONFIRMED"] as const;

/**
 * Who cancels, why, and what they may still cancel (shared/meeting-check.ts):
 * `confirmedStartingAfter` undefined = a confirmed meeting is out of reach,
 * null = any confirmed meeting (admin), a date = only if it starts after it.
 */
export type CancellationTrace = {
  byId: string;
  reason?: string | null;
  allowed: { proposed: boolean; confirmedStartingAfter?: Date | null };
};

type CreditsDb = Prisma.TransactionClient | typeof prisma;

export interface WithdrawablePurchase {
  payment: PaymentRecord;
  seniorId: string;
  creditsBought: number;
}

export type WithdrawalResult =
  | { status: "OK"; payment: PaymentRecord; seniorId: string; creditsBought: number; computation: WithdrawalComputation }
  | { status: "NOT_FOUND" | "ALREADY_WITHDRAWN" | "EXPIRED" | "NOT_ONLINE" };

/** The PURCHASE ledger entry tells which senior got the credits, and how many. */
function purchaseEntry(payment: PaymentRecord & { creditLedgerEntries: CreditLedger[] }): CreditLedger | undefined {
  return payment.creditLedgerEntries.find((e) => e.type === "PURCHASE");
}

/**
 * Is a meeting about to be created the single free meeting of its relation?
 * The relation still waits for its first meeting, the meeting lasts 30
 * minutes or less, and no non-cancelled meeting exists on the relation yet.
 * Decided once at creation and stored in Intervention.isFree: recomputing it
 * at completion depended on the order meetings were closed in.
 */
async function isFreeMeeting(db: CreditsDb, meeting: { relationId: string; durationMinutes: number }): Promise<boolean> {
  if (meeting.durationMinutes > FREE_FIRST_MEETING_MAX_MINUTES) return false;
  const relation = await db.relation.findUnique({ where: { id: meeting.relationId }, select: { status: true } });
  if (relation?.status !== "PENDING_FIRST_MEETING") return false;
  const existing = await db.intervention.findFirst({
    where: { relationId: meeting.relationId, status: { not: "CANCELLED" } },
    select: { id: true },
  });
  return !existing;
}

/**
 * Ledger balance, and credits still available: balance minus the paid
 * meetings already planned (PROPOSED/CONFIRMED, not free). The debit itself
 * still happens at completion; this only stops booking more than one has.
 */
async function computeCredits(db: CreditsDb, seniorId: string): Promise<{ balance: number; available: number }> {
  const [ledger, reserved] = await Promise.all([
    db.creditLedger.aggregate({ where: { seniorId }, _sum: { amount: true } }),
    db.intervention.count({
      where: { status: { in: [...RESERVING_STATUSES] }, isFree: false, relation: { seniorId } },
    }),
  ]);
  const balance = ledger._sum.amount ?? 0;
  return { balance, available: balance - reserved };
}

/** A meeting with its participants and whoever closed it (admin control). */
export type MeetingHistoryRow = Intervention & {
  relation: Relation & { senior: User; junior: User };
  completedBy: { firstName: string; lastName: string; role: User["role"] } | null;
  cancellation:
    | { createdAt: Date; reason: string | null; cancelledBy: { firstName: string; lastName: string; role: User["role"] } | null }
    | null;
};

export interface IStorage {
  getUser(id: string): Promise<User | null>;
  getUserByEmail(email: string): Promise<User | null>;
  getReferentsBySeniorId(seniorId: string): Promise<User[]>;
  getTeachersOfStudent(studentId: string): Promise<User[]>;
  getUserByValidationToken(token: string): Promise<User | null>;
  /**
   * Activates a senior and creates their aidant (REFERENT_SENIOR) account in
   * one transaction. Returns null if the token was consumed in the meantime
   * (double click), in which case nothing is written.
   */
  activateSeniorWithAidant(
    seniorId: string,
    token: string,
    aidant: { email: string; password: string; firstName: string; lastName: string }
  ): Promise<User | null>;
  /** PENDING_VALIDATION -> ACTIVE if the token still matches. False otherwise. */
  activatePendingUser(userId: string, token: string): Promise<boolean>;
  /**
   * Validation of a junior by their teacher, in one transaction: activates the
   * junior and links them to the teacher — an existing TEACHER account
   * (`teacherId`), a new one created here (`newTeacher`), or none. Returns
   * null if the token was consumed meanwhile (nothing written).
   */
  activateJuniorWithTeacher(
    juniorId: string,
    token: string,
    teacher: { teacherId: string } | { newTeacher: { email: string; password: string; firstName: string; lastName: string } } | null
  ): Promise<{ teacher: User | null } | null>;
  /** PENDING_VALIDATION -> SUSPENDED, token consumed. False if no longer pending. */
  refusePendingUser(userId: string, token: string): Promise<boolean>;
  createUser(data: Prisma.UserCreateInput): Promise<User>;
  updateUser(id: string, data: Prisma.UserUpdateInput): Promise<User>;
  /**
   * Successful login: stamps lastLoginAt and cancels the inactivity warning of
   * the whole household (senior + aidants), since one login keeps them all.
   */
  recordLogin(userId: string): Promise<void>;
  /**
   * ACTIVE non-admin accounts whose household (the account, plus its senior
   * or its aidants) has no activity after `cutoff`.
   */
  getInactiveUsers(cutoff: Date): Promise<InactiveUser[]>;
  markInactivityWarned(userId: string, at: Date): Promise<void>;

  getCategories(): Promise<Category[]>;
  createCategory(data: Prisma.CategoryCreateInput): Promise<Category>;

  getUserCategories(userId: string): Promise<(UserCategory & { category: Category })[]>;
  createUserCategory(userId: string, categoryId: string): Promise<UserCategory>;
  /**
   * Replaces the user's ateliers in one transaction. Returns false (and
   * changes nothing) if any id is not an existing category.
   */
  replaceUserCategories(userId: string, categoryIds: string[]): Promise<boolean>;
  deleteUserCategories(userId: string): Promise<void>;

  getRelation(id: string): Promise<Relation | null>;
  getRelationsByUser(userId: string): Promise<(Relation & { senior: User; junior: User; interventions: Intervention[] })[]>;
  getRelationWithUsers(id: string): Promise<(Relation & { senior: User; junior: User; interventions: Intervention[] }) | null>;
  getRelationBySeniorAndJunior(seniorId: string, juniorId: string): Promise<Relation | null>;
  createRelation(seniorId: string, juniorId: string): Promise<Relation>;
  updateRelationStatus(id: string, status: string): Promise<Relation>;
  closeRelation(id: string, byId: string, now?: Date): Promise<{ relation: Relation; cancelled: Intervention[] } | null>;

  getIntervention(id: string): Promise<Intervention | null>;
  getInterventionsByRelation(relationId: string): Promise<Intervention[]>;
  getInterventionWithRelation(id: string): Promise<(Intervention & { relation: Relation }) | null>;
  /**
   * Crée l'intervention en verrouillant le jeune (pg_advisory_xact_lock) et en
   * refaisant vérifier le conflit dans la même transaction juste avant
   * l'insert, pour empêcher deux requêtes concurrentes de réserver le même
   * créneau.
   */
  createInterventionSafe(
    juniorId: string,
    data: { relationId: string; scheduledDate: Date; durationMinutes: number; location?: string; tasks?: string[] },
    checkConflict: (tx: Prisma.TransactionClient) => Promise<boolean>,
    seniorId: string
  ): Promise<{ intervention: Intervention } | { conflict: true } | { locked: true } | { noCredits: true } | { invalidDuration: true }>;
  updateIntervention(id: string, data: Prisma.InterventionUpdateInput): Promise<Intervention>;
  recordFeedback(id: string, side: "senior" | "junior", rating: number, comment: string | null): Promise<Intervention | null>;
  /**
   * CONFIRMED -> COMPLETED_PENDING_FEEDBACK and the credit debit, atomically,
   * recording who closed it (`triggeredById` null = automatic closure).
   * `fromStatuses` lets an admin close a meeting the junior never confirmed.
   * Returns null if the meeting was no longer in those statuses (double
   * click, senior + job at once): nothing is debited twice.
   */
  completeIntervention(
    interventionId: string,
    seniorId: string,
    triggeredById: string | null,
    options?: { fromStatuses?: ("PROPOSED" | "CONFIRMED")[]; automatic?: boolean }
  ): Promise<{ intervention: Intervention; free: boolean } | null>;
  /**
   * Admin correction: a closed meeting did not take place. -> CANCELLED and
   * the credit given back (ADJUSTMENT +1) if it had been debited, atomically.
   * Null if the meeting was not closed (anymore).
   */
  revertCompletedIntervention(interventionId: string, adminId: string): Promise<{ intervention: Intervention; refunded: boolean } | null>;
  /** CONFIRMED meetings ended more than AUTO_COMPLETE_HOURS ago. */
  getAutoCompletableInterventions(now?: Date): Promise<(Intervention & { relation: Relation })[]>;
  getCredits(seniorId: string): Promise<{ balance: number; available: number }>;
  /**
   * PROPOSED/CONFIRMED -> CANCELLED, conditionally: returns null if the
   * meeting was closed meanwhile (e.g. marked done by another admin), so a
   * debited meeting can never end up CANCELLED.
   */
  cancelIntervention(id: string, trace?: CancellationTrace): Promise<Intervention | null>;
  /** PROPOSED -> CONFIRMED, conditionally: null if cancelled meanwhile. */
  confirmIntervention(id: string): Promise<Intervention | null>;
  getPendingFeedbackInterventions(userId: string): Promise<(Intervention & { relation: Relation })[]>;
  getPendingFeedbackForReminder(): Promise<(Intervention & { relation: Relation & { senior: User; junior: User } })[]>;
  updateInterventionFeedbackReminderSent(id: string): Promise<Intervention>;
  getOverdueInterventionsForReminder(now?: Date): Promise<(Intervention & { relation: Relation & { senior: User; junior: User } })[]>;
  /**
   * One transaction: a notification per admin AND the meetings marked as
   * reminded. A failure part-way can no longer notify some admins without
   * marking, which re-notified them on every pass.
   */
  recordMeetingCheckReminder(
    adminIds: string[],
    notification: { title: string; message: string; link: string },
    interventionIds: string[]
  ): Promise<void>;
  /**
   * Historique des rencontres, périmètre décidé par l'appelant (jamais par un
   * paramètre client). Alimente /api/meetings/history pour tous les rôles.
   */
  getMeetingHistory(
    scope: MeetingHistoryScope,
    filters?: MeetingHistoryFilters
  ): Promise<MeetingHistoryRow[]>;

  getAvailabilitiesByUser(userId: string): Promise<Availability[]>;
  getAvailabilitiesInRange(userId: string, from: Date, to: Date): Promise<Availability[]>;
  createAvailability(data: { userId: string; startAt: Date; endAt: Date; kind: "AVAILABLE" | "UNAVAILABLE" }): Promise<Availability>;
  createManyAvailabilities(data: { userId: string; startAt: Date; endAt: Date; kind: "AVAILABLE" | "UNAVAILABLE" }[]): Promise<number>;
  softDeleteAvailabilities(ids: string[]): Promise<number>;
  getAvailability(id: string): Promise<Availability | null>;
  /** PROPOSED + CONFIRMED — pour détecter les conflits de créneau. */
  getActiveInterventionsForUser(
    userId: string,
    from?: Date,
    to?: Date,
    client?: Prisma.TransactionClient
  ): Promise<Intervention[]>;
  /** Rencontres du jeune hors annulées (prévues ou tenues) entre deux dates. */
  getNonCancelledInterventionsForJunior(juniorId: string, from: Date, to: Date): Promise<Intervention[]>;
  deleteAndCreateAvailabilities(
    deleteIds: string[],
    createData: { userId: string; startAt: Date; endAt: Date; kind: "AVAILABLE" | "UNAVAILABLE" }[],
    saveTemplate?: { userId: string; template: Prisma.InputJsonValue }
  ): Promise<{ deleted: number; created: number }>;
  /** Jeunes actifs ayant un planning habituel, avec la fin de leur dernier créneau. */
  getJuniorsWithAvailabilityTemplate(): Promise<{ user: User; lastEnd: Date | null }[]>;
  /** Notification de rappel + date d'envoi, dans une transaction. */
  recordAvailabilityReminder(userId: string, notification: { title: string; message: string; link: string }): Promise<void>;

  createAdminRecommendation(seniorId: string, juniorId: string, note?: string): Promise<AdminRecommendation>;
  getAdminRecommendations(seniorId: string): Promise<(AdminRecommendation & { junior: User })[]>;
  deleteAdminRecommendation(id: string): Promise<void>;
  getMatchingSuggestions(userId: string): Promise<{ user: User; commonCategories: string[]; isRecommended: boolean }[]>;

  getUnreadNotificationCount(userId: string): Promise<number>;
  getNotifications(userId: string): Promise<Notification[]>;
  createNotification(data: Prisma.NotificationCreateInput): Promise<Notification>;
  markNotificationRead(id: string): Promise<Notification>;
  markAllNotificationsRead(userId: string): Promise<void>;
  getAllNotifications(): Promise<(Notification & { user: User })[]>;

  getAllUsers(): Promise<User[]>;
  deleteUser(id: string): Promise<void>;
  getAllRelations(): Promise<(Relation & { senior: User; junior: User })[]>;
  getAllRelationsByStatus(status: string): Promise<(Relation & { senior: User; junior: User })[]>;
  getRelationsAwaitingFirstMeeting(): Promise<(Relation & { senior: User; junior: User })[]>;
  createPayment(data: { userId: string; amount: number; label: string; date?: Date; credits?: number; creditSeniorId?: string | null; triggeredById: string; externalPaymentId?: string | null; earlyStartRequestedAt?: Date | null }): Promise<PaymentRecord>;
  /** Online purchases of this buyer that can still be withdrawn (14 days, not withdrawn yet). */
  getWithdrawablePurchases(userId: string, now?: Date): Promise<WithdrawablePurchase[]>;
  /** "Renoncer au contrat ici": removes the unused credits and records the declaration, once. */
  withdrawPurchase(
    paymentId: string,
    userId: string,
    declaration: { firstName: string; lastName: string; email: string },
    now?: Date
  ): Promise<WithdrawalResult>;
  getPayments(): Promise<(PaymentRecord & { user: User | null })[]>;
  getPaymentByExternalId(externalPaymentId: string): Promise<PaymentRecord | null>;
  getCreditBalance(seniorId: string): Promise<number>;
  /** Ledger with, for a purchase, the person who paid (the payment's user). */
  getCreditLedger(seniorId: string): Promise<(CreditLedger & { paymentRecord: LedgerPayment | null })[]>;
  /** Ledger with who triggered each line: admin view only (adjustment audit). */
  getCreditLedgerWithAuthor(seniorId: string): Promise<(CreditLedger & { paymentRecord: LedgerPayment | null; triggeredBy: { firstName: string; lastName: string } | null })[]>;
  /**
   * Admin adds (amount > 0) or removes (amount < 0) credits by hand. Under the
   * same per-senior lock as booking: a removal can never take credits already
   * set aside for planned meetings, nor make the balance negative. A refund
   * reference is used for one removal only.
   */
  adjustCredits(data: {
    seniorId: string;
    amount: number;
    reason: string;
    adminId: string;
    externalReference: string | null;
    adminNote: string;
    afterRefund: boolean;
  }): Promise<{ entry: CreditLedger } | { insufficient: number } | { referenceUsed: true }>;
  getAllInterventions(): Promise<(Intervention & { relation: Relation & { senior: User; junior: User } })[]>;

  addFavorite(seniorId: string, juniorId: string): Promise<Favorite>;
  removeFavorite(seniorId: string, juniorId: string): Promise<void>;
  getFavoriteJuniorIds(seniorId: string): Promise<string[]>;

  /**
   * Remplace la photo de profil d'un utilisateur, octets et clé logique en une
   * seule transaction. Sans cela, un échec entre les deux écritures laisserait
   * User.profilePhoto pointer sur une photo inexistante.
   */
  replaceProfilePhoto(
    userId: string,
    photo: { filename: string; data: Buffer; mimeType: string }
  ): Promise<User>;
  /** Supprime la photo et remet User.profilePhoto à null. */
  deleteProfilePhoto(userId: string): Promise<User>;
  /** Octets d'une photo, par son nom de fichier logique. */
  getProfilePhotoByFilename(
    filename: string
  ): Promise<{ data: Buffer; mimeType: string } | null>;

  getOrCreateConversation(relationId: string): Promise<Conversation>;
  getConversationsForUser(userId: string): Promise<any[]>;
  getMessages(conversationId: string, limit: number, cursor?: string): Promise<Message[]>;
  createMessage(conversationId: string, senderId: string, content: string): Promise<Message>;
  markMessagesAsRead(conversationId: string, userId: string): Promise<number>;
  deleteMessage(messageId: string): Promise<Message>;
  getAllConversations(): Promise<any[]>;
  getUnreadMessageCountForUser(userId: string): Promise<number>;

  createPushSubscription(userId: string, endpoint: string, p256dh: string, auth: string): Promise<PushSubscription>;
  getPushSubscriptions(userId: string): Promise<PushSubscription[]>;
  deletePushSubscription(endpoint: string): Promise<void>;

  createReport(data: { reporterId: string; targetId?: string; relationId?: string; reason: string; message: string }): Promise<Report>;
  getReports(): Promise<(Report & { reporter: User | null; target: User | null })[]>;
  getOpenReportCount(): Promise<number>;
  updateReportStatus(id: string, status: string, handledNote: string): Promise<Report | null>;
  findOpenReportByReason(reporterId: string, reason: string): Promise<Report | null>;
  /**
   * Files a report unless the same person already has an open one for that
   * reason. The check and the insert run under a per-user advisory lock, so
   * two concurrent requests cannot both create one.
   */
  createReportOnce(data: { reporterId: string; reason: string; message: string }): Promise<{ report: Report; created: boolean }>;
  /**
   * One report per key (e.g. a payment id), whoever files it: the webhook and
   * the success page may both hit the same problem, several times.
   */
  createReportOnceForKey(key: string, data: { reporterId: string; reason: string; message: string }): Promise<boolean>;

  getNpsIneligibility(user: NpsRespondent): Promise<NpsIneligibleReason | null>;
  /**
   * Re-checks eligibility inside the transaction, under a per-user advisory
   * lock: two concurrent submits cannot both pass the cooldown check.
   */
  createNpsResponse(
    user: NpsRespondent,
    data: { score: number; reason?: string | null }
  ): Promise<{ response: NpsResponse } | { ineligible: NpsIneligibleReason }>;
  getNpsResponses(filters?: { from?: Date; to?: Date }): Promise<(NpsResponse & { user: Pick<User, "firstName" | "lastName"> | null })[]>;

  getAdmins(): Promise<User[]>;
  getRelationsBySeniorId(seniorId: string): Promise<(Relation & { senior: User; junior: User; interventions: Intervention[] })[]>;
  getSeniorsByStatus(status: string): Promise<User[]>;

  // Teacher
  getTeacherStudents(teacherId: string): Promise<(TeacherStudent & { student: User })[]>;
  addTeacherStudent(teacherId: string, studentId: string): Promise<TeacherStudent>;
  removeTeacherStudent(teacherId: string, studentId: string): Promise<void>;
  isTeacherOfStudent(teacherId: string, studentId: string): Promise<boolean>;

  getTeacherComments(studentId: string): Promise<(TeacherComment & { teacher: User })[]>;
  createTeacherComment(teacherId: string, studentId: string, content: string): Promise<TeacherComment>;
  /** Null when the comment does not exist or belongs to another teacher. */
  updateTeacherComment(id: string, teacherId: string, content: string): Promise<TeacherComment | null>;
  /** False when the comment does not exist or belongs to another teacher. */
  deleteTeacherComment(id: string, teacherId: string): Promise<boolean>;
  getAllTeacherComments(): Promise<(TeacherComment & { teacher: User; student: User })[]>;

  getAllTeachers(): Promise<User[]>;
}

class DatabaseStorage implements IStorage {
  async getUser(id: string): Promise<User | null> {
    return prisma.user.findUnique({ where: { id } });
  }

  async getUserByEmail(email: string): Promise<User | null> {
    return prisma.user.findUnique({ where: { email } });
  }

  async recordLogin(userId: string): Promise<void> {
    await prisma.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { id: userId },
        data: { lastLoginAt: new Date(), inactivityWarnedAt: null },
        select: { linkedSeniorId: true },
      });
      // Household root = the senior (an aidant points to it; a senior is its
      // own root). Clearing the whole household avoids a stale warning that
      // would make the senior jump straight to "à supprimer" two years later.
      const rootId = user.linkedSeniorId ?? userId;
      await tx.user.updateMany({
        where: { OR: [{ id: rootId }, { linkedSeniorId: rootId }], inactivityWarnedAt: { not: null } },
        data: { inactivityWarnedAt: null },
      });
    });
  }

  // Reference date = COALESCE(lastLoginAt, createdAt), taken as the most
  // recent one of the household. Admins are never concerned, nor accounts
  // that are not ACTIVE (pending, suspended, banned).
  async getInactiveUsers(cutoff: Date): Promise<InactiveUser[]> {
    const member = { id: true, firstName: true, lastName: true, role: true, status: true, lastLoginAt: true, createdAt: true } as const;
    // Only ACTIVE members count (and are named in the e-mail): a suspended or
    // never-validated aidant must not keep the senior's account alive.
    const activeMembers = { where: { status: "ACTIVE" }, select: member } as const;
    // The account's own date being old is necessary (the household date is
    // never older), so this query is a superset filtered below.
    const candidates = await prisma.user.findMany({
      where: {
        status: "ACTIVE",
        role: { not: "ADMIN" },
        OR: [{ lastLoginAt: { lte: cutoff } }, { lastLoginAt: null, createdAt: { lte: cutoff } }],
      },
      include: {
        referentAccounts: activeMembers,
        linkedSenior: { select: { ...member, referentAccounts: activeMembers } },
      },
      orderBy: { createdAt: "asc" },
    });

    const result: InactiveUser[] = [];
    for (const { referentAccounts, linkedSenior, ...user } of candidates) {
      const others = linkedSenior
        ? [
            ...(linkedSenior.status === "ACTIVE" ? [linkedSenior] : []),
            ...linkedSenior.referentAccounts.filter((a) => a.id !== user.id),
          ]
        : referentAccounts;
      const { at, via } = householdActivity(user, others);
      if (at.getTime() > cutoff.getTime()) continue;
      result.push({
        ...user,
        // A stale warning (activity after it was sent) is ignored here, so the
        // job sends a fresh one and the status never jumps to "à supprimer".
        inactivityWarnedAt: effectiveWarnedAt(user.inactivityWarnedAt, at),
        lastActivityAt: at,
        activityVia: via,
        household: others.map(({ firstName, lastName, role }) => ({ firstName, lastName, role })),
      });
    }
    return result;
  }

  async markInactivityWarned(userId: string, at: Date): Promise<void> {
    await prisma.user.update({ where: { id: userId }, data: { inactivityWarnedAt: at } });
  }

  async getTeachersOfStudent(studentId: string): Promise<User[]> {
    const links = await prisma.teacherStudent.findMany({ where: { studentId }, include: { teacher: true } });
    return links.map((l) => l.teacher);
  }

  async getReferentsBySeniorId(seniorId: string): Promise<User[]> {
    return prisma.user.findMany({ where: { linkedSeniorId: seniorId } });
  }

  async getUserByValidationToken(token: string): Promise<User | null> {
    return prisma.user.findUnique({ where: { validationToken: token } });
  }

  async activateSeniorWithAidant(
    seniorId: string,
    token: string,
    aidant: { email: string; password: string; firstName: string; lastName: string }
  ): Promise<User | null> {
    return prisma.$transaction(async (tx) => {
      // Conditional on the token: a concurrent validation that already
      // consumed it makes this a no-op instead of a second aidant account.
      const activated = await tx.user.updateMany({
        where: { id: seniorId, validationToken: token, status: "PENDING_VALIDATION" },
        data: { status: "ACTIVE", validationToken: null, validationExpiry: null },
      });
      if (activated.count === 0) return null;
      return tx.user.create({
        data: {
          ...aidant,
          role: "REFERENT_SENIOR",
          status: "ACTIVE",
          // Created from the link sent to this very address: already proven.
          emailVerifiedAt: new Date(),
          linkedSenior: { connect: { id: seniorId } },
        },
      });
    });
  }

  async activatePendingUser(userId: string, token: string): Promise<boolean> {
    const activated = await prisma.user.updateMany({
      where: { id: userId, validationToken: token, status: "PENDING_VALIDATION" },
      data: { status: "ACTIVE", validationToken: null, validationExpiry: null },
    });
    return activated.count > 0;
  }

  async activateJuniorWithTeacher(
    juniorId: string,
    token: string,
    teacher: { teacherId: string } | { newTeacher: { email: string; password: string; firstName: string; lastName: string } } | null
  ): Promise<{ teacher: User | null } | null> {
    return prisma.$transaction(async (tx) => {
      // Conditional on the token, like activateSeniorWithAidant.
      const activated = await tx.user.updateMany({
        where: { id: juniorId, validationToken: token, status: "PENDING_VALIDATION" },
        data: { status: "ACTIVE", validationToken: null, validationExpiry: null },
      });
      if (activated.count === 0) return null;
      if (!teacher) return { teacher: null };

      const teacherUser =
        "teacherId" in teacher
          ? await tx.user.findUniqueOrThrow({ where: { id: teacher.teacherId } })
          : await tx.user.create({
              // Created from the link sent to this very address: already proven.
              data: { ...teacher.newTeacher, role: "TEACHER", status: "ACTIVE", emailVerifiedAt: new Date() },
            });
      await tx.teacherStudent.upsert({
        where: { teacherId_studentId: { teacherId: teacherUser.id, studentId: juniorId } },
        create: { teacherId: teacherUser.id, studentId: juniorId },
        update: {},
      });
      return { teacher: teacherUser };
    });
  }

  async refusePendingUser(userId: string, token: string): Promise<boolean> {
    const refused = await prisma.user.updateMany({
      where: { id: userId, validationToken: token, status: "PENDING_VALIDATION" },
      data: { status: "SUSPENDED", validationToken: null, validationExpiry: null },
    });
    return refused.count > 0;
  }

  async createUser(data: Prisma.UserCreateInput): Promise<User> {
    return prisma.user.create({ data });
  }

  async updateUser(id: string, data: Prisma.UserUpdateInput): Promise<User> {
    return prisma.user.update({ where: { id }, data });
  }

  async getCategories(): Promise<Category[]> {
    return prisma.category.findMany({ orderBy: { name: "asc" } });
  }

  async createCategory(data: Prisma.CategoryCreateInput): Promise<Category> {
    return prisma.category.create({ data });
  }

  async getUserCategories(userId: string): Promise<(UserCategory & { category: Category })[]> {
    return prisma.userCategory.findMany({
      where: { userId },
      include: { category: true },
    });
  }

  async createUserCategory(userId: string, categoryId: string): Promise<UserCategory> {
    return prisma.userCategory.create({
      data: { userId, categoryId },
    });
  }

  async replaceUserCategories(userId: string, categoryIds: string[]): Promise<boolean> {
    const ids = [...new Set(categoryIds)];
    return prisma.$transaction(async (tx) => {
      const known = await tx.category.count({ where: { id: { in: ids } } });
      if (known !== ids.length) return false;
      await tx.userCategory.deleteMany({ where: { userId } });
      await tx.userCategory.createMany({ data: ids.map((categoryId) => ({ userId, categoryId })) });
      return true;
    });
  }

  async deleteUserCategories(userId: string): Promise<void> {
    await prisma.userCategory.deleteMany({ where: { userId } });
  }

  async getRelation(id: string): Promise<Relation | null> {
    return prisma.relation.findUnique({ where: { id } });
  }

  async getRelationsByUser(userId: string): Promise<(Relation & { senior: User; junior: User; interventions: Intervention[] })[]> {
    return prisma.relation.findMany({
      where: {
        OR: [{ seniorId: userId }, { juniorId: userId }],
      },
      include: { senior: true, junior: true, interventions: true },
      orderBy: { createdAt: "desc" },
    });
  }

  async getRelationWithUsers(id: string): Promise<(Relation & { senior: User; junior: User; interventions: Intervention[] }) | null> {
    return prisma.relation.findUnique({
      where: { id },
      include: {
        senior: true,
        junior: true,
        interventions: { orderBy: { scheduledDate: "desc" } },
      },
    });
  }

  async getRelationBySeniorAndJunior(seniorId: string, juniorId: string): Promise<Relation | null> {
    return prisma.relation.findUnique({
      where: { seniorId_juniorId: { seniorId, juniorId } },
    });
  }

  async createRelation(seniorId: string, juniorId: string): Promise<Relation> {
    return prisma.relation.create({
      data: { seniorId, juniorId, status: "PENDING" },
    });
  }

  async updateRelationStatus(id: string, status: string): Promise<Relation> {
    return prisma.relation.update({
      where: { id },
      data: { status: status as any },
    });
  }

  /**
   * Closes a relation and cancels its meetings still to come (proposed or
   * confirmed, starting after `now`), in one transaction: the senior's credits
   * are freed (they derive from reserving statuses) and nothing is left for
   * the junior to confirm nor for the 48 h auto-closure to debit. Meetings
   * already started or past stay as they are: they took place, or are being
   * declared. Decision of 2026-12-01.
   * Null when the relation was already closed (concurrent click).
   */
  async closeRelation(
    id: string,
    byId: string,
    now: Date = new Date(),
  ): Promise<{ relation: Relation; cancelled: Intervention[] } | null> {
    return prisma.$transaction(async (tx) => {
      const { count } = await tx.relation.updateMany({
        where: { id, status: { not: "CLOSED" } },
        data: { status: "CLOSED" },
      });
      if (count === 0) return null;
      const upcoming = await tx.intervention.findMany({
        where: { relationId: id, status: { in: [...RESERVING_STATUSES] }, scheduledDate: { gt: now } },
      });
      if (upcoming.length > 0) {
        await tx.intervention.updateMany({
          where: { id: { in: upcoming.map((i) => i.id) } },
          data: { status: "CANCELLED" },
        });
        await tx.interventionCancellation.createMany({
          data: upcoming.map((i) => ({ interventionId: i.id, cancelledById: byId, reason: "Relation fermée" })),
          skipDuplicates: true,
        });
      }
      const relation = await tx.relation.findUniqueOrThrow({ where: { id } });
      return { relation, cancelled: upcoming.map((i) => ({ ...i, status: "CANCELLED" as const })) };
    });
  }

  async getIntervention(id: string): Promise<Intervention | null> {
    return prisma.intervention.findUnique({ where: { id } });
  }

  async getInterventionsByRelation(relationId: string): Promise<Intervention[]> {
    return prisma.intervention.findMany({
      where: { relationId },
      orderBy: { scheduledDate: "desc" },
    });
  }

  async getInterventionWithRelation(id: string): Promise<(Intervention & { relation: Relation }) | null> {
    return prisma.intervention.findUnique({
      where: { id },
      include: { relation: true },
    });
  }

  async createInterventionSafe(
    juniorId: string,
    data: { relationId: string; scheduledDate: Date; durationMinutes: number; location?: string; tasks?: string[] },
    checkConflict: (tx: Prisma.TransactionClient) => Promise<boolean>,
    seniorId: string
  ): Promise<{ intervention: Intervention } | { conflict: true } | { locked: true } | { noCredits: true } | { invalidDuration: true }> {
    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const result = await prisma.$transaction(async (tx) => {
        // Verrou par jeune : empêche toute autre transaction concurrente de
        // réserver un créneau pour le même jeune en même temps. Non-bloquant
        // (try) pour ne pas mettre en file d'attente les requêtes suivantes :
        // si le verrou est déjà pris, on échoue vite et on retente.
        const rows = await tx.$queryRaw<{ locked: boolean }[]>`
          SELECT pg_try_advisory_xact_lock(hashtext(${juniorId})) AS locked
        `;
        if (!rows[0]?.locked) {
          return { locked: true as const };
        }

        if (await checkConflict(tx)) {
          return { conflict: true as const };
        }

        // Per-senior lock (blocking, held a few ms): two bookings for the same
        // senior on different juniors cannot both use the last credit.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`credits:${seniorId}`}))`;
        const free = await isFreeMeeting(tx, { relationId: data.relationId, durationMinutes: data.durationMinutes });
        // 1 atelier = 1 h (shared/credits.ts) : 30 min seulement si c'est la
        // rencontre offerte. Vérifié ici, dans la transaction, car « première
        // rencontre » dépend de l'état de la relation à cet instant.
        if (!isValidWorkshopMinutes(data.durationMinutes, free)) {
          return { invalidDuration: true as const };
        }
        if (!free && (await computeCredits(tx, seniorId)).available < 1) {
          return { noCredits: true as const };
        }

        const intervention = await tx.intervention.create({
          data: {
            relationId: data.relationId,
            scheduledDate: data.scheduledDate,
            durationMinutes: data.durationMinutes,
            location: data.location || null,
            tasks: data.tasks || [],
            status: "PROPOSED",
            isFree: free,
          },
        });
        return { intervention };
      });

      if (!("locked" in result) || attempt === maxAttempts) {
        return result;
      }
      // Backoff court avant nouvelle tentative si le verrou était pris.
      await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
    }
    return { locked: true };
  }

  async updateIntervention(id: string, data: Prisma.InterventionUpdateInput): Promise<Intervention> {
    return prisma.intervention.update({ where: { id }, data });
  }

  /**
   * Records one side's feedback, once. The "not rated yet" check is in the
   * UPDATE itself: two clicks at once cannot both pass it (the second one
   * matched no row and gets null). The meeting moves to COMPLETED in a second
   * conditional UPDATE, once both ratings are in, whoever rated last.
   */
  async recordFeedback(
    id: string,
    side: "senior" | "junior",
    rating: number,
    comment: string | null
  ): Promise<Intervention | null> {
    return prisma.$transaction(async (tx) => {
      const data = side === "senior"
        ? { seniorRating: rating, seniorComment: comment }
        : { juniorRating: rating, juniorComment: comment };
      const notRatedYet = side === "senior" ? { seniorRating: null } : { juniorRating: null };
      const { count } = await tx.intervention.updateMany({
        where: { id, status: "COMPLETED_PENDING_FEEDBACK", ...notRatedYet },
        data,
      });
      if (count === 0) return null;
      await tx.intervention.updateMany({
        where: { id, status: "COMPLETED_PENDING_FEEDBACK", seniorRating: { not: null }, juniorRating: { not: null } },
        data: { status: "COMPLETED" },
      });
      return tx.intervention.findUnique({ where: { id } });
    });
  }

  async getPendingFeedbackInterventions(userId: string): Promise<(Intervention & { relation: Relation })[]> {
    return prisma.intervention.findMany({
      where: {
        status: "COMPLETED_PENDING_FEEDBACK",
        relation: {
          OR: [{ seniorId: userId }, { juniorId: userId }],
        },
      },
      include: { relation: true },
      orderBy: { scheduledDate: "desc" },
    });
  }

  async getPendingFeedbackForReminder(): Promise<(Intervention & { relation: Relation & { senior: User; junior: User } })[]> {
    const threeDaysAgo = new Date();
    threeDaysAgo.setDate(threeDaysAgo.getDate() - 3);
    return prisma.intervention.findMany({
      where: {
        status: "COMPLETED_PENDING_FEEDBACK",
        feedbackReminderSentAt: null,
        scheduledDate: { lte: threeDaysAgo },
      },
      include: { relation: { include: { senior: true, junior: true } } },
    });
  }

  async updateInterventionFeedbackReminderSent(id: string): Promise<Intervention> {
    return prisma.intervention.update({
      where: { id },
      data: { feedbackReminderSentAt: new Date() },
    });
  }

  async getOverdueInterventionsForReminder(now: Date = new Date()): Promise<(Intervention & { relation: Relation & { senior: User; junior: User } })[]> {
    // Prisma cannot filter on scheduledDate + durationMinutes: the SQL bound
    // narrows the set, isMeetingOverdue applies the exact rule.
    const candidates = await prisma.intervention.findMany({
      where: {
        // Only PROPOSED: a CONFIRMED meeting closes itself (auto-complete job).
        status: "PROPOSED",
        meetingCheckReminderSentAt: null,
        scheduledDate: { lte: overdueStartBefore(now) },
      },
      include: { relation: { include: { senior: true, junior: true } } },
    });
    return candidates.filter((intervention) => isMeetingOverdue(intervention, now));
  }

  async recordMeetingCheckReminder(
    adminIds: string[],
    notification: { title: string; message: string; link: string },
    interventionIds: string[]
  ): Promise<void> {
    await prisma.$transaction([
      prisma.notification.createMany({
        data: adminIds.map((userId) => ({ userId, type: "MEETING_CHECK" as const, ...notification })),
      }),
      prisma.intervention.updateMany({
        where: { id: { in: interventionIds } },
        data: { meetingCheckReminderSentAt: new Date() },
      }),
    ]);
  }

  async getAvailabilitiesByUser(userId: string): Promise<Availability[]> {
    return prisma.availability.findMany({
      where: { userId, deletedAt: null },
      orderBy: { startAt: "asc" },
    });
  }

  async getAvailabilitiesInRange(userId: string, from: Date, to: Date): Promise<Availability[]> {
    return prisma.availability.findMany({
      where: {
        userId,
        deletedAt: null,
        startAt: { lt: to },
        endAt: { gt: from },
      },
      orderBy: { startAt: "asc" },
    });
  }

  async createAvailability(data: { userId: string; startAt: Date; endAt: Date; kind: "AVAILABLE" | "UNAVAILABLE" }): Promise<Availability> {
    return prisma.availability.create({ data });
  }

  async createManyAvailabilities(data: { userId: string; startAt: Date; endAt: Date; kind: "AVAILABLE" | "UNAVAILABLE" }[]): Promise<number> {
    const result = await prisma.availability.createMany({ data });
    return result.count;
  }

  async softDeleteAvailabilities(ids: string[]): Promise<number> {
    const result = await prisma.availability.updateMany({
      where: { id: { in: ids } },
      data: { deletedAt: new Date() },
    });
    return result.count;
  }

  async getAvailability(id: string): Promise<Availability | null> {
    return prisma.availability.findUnique({ where: { id } });
  }

  async getActiveInterventionsForUser(
    userId: string,
    from?: Date,
    to?: Date,
    client: Prisma.TransactionClient | typeof prisma = prisma
  ): Promise<Intervention[]> {
    return client.intervention.findMany({
      where: {
        status: { in: ["PROPOSED", "CONFIRMED"] },
        relation: { juniorId: userId },
        ...(from || to
          ? { scheduledDate: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
          : {}),
      },
    });
  }

  async getNonCancelledInterventionsForJunior(juniorId: string, from: Date, to: Date): Promise<Intervention[]> {
    return prisma.intervention.findMany({
      where: {
        status: { not: "CANCELLED" },
        relation: { juniorId },
        scheduledDate: { gte: from, lt: to },
      },
    });
  }

  async deleteAndCreateAvailabilities(
    deleteIds: string[],
    createData: { userId: string; startAt: Date; endAt: Date; kind: "AVAILABLE" | "UNAVAILABLE" }[],
    saveTemplate?: { userId: string; template: Prisma.InputJsonValue }
  ): Promise<{ deleted: number; created: number }> {
    return prisma.$transaction(async (tx) => {
      if (saveTemplate) {
        await tx.user.update({
          where: { id: saveTemplate.userId },
          data: { availabilityTemplate: saveTemplate.template },
        });
      }
      const deleted = deleteIds.length > 0
        ? (await tx.availability.updateMany({ where: { id: { in: deleteIds } }, data: { deletedAt: new Date() } })).count
        : 0;
      const created = createData.length > 0
        ? (await tx.availability.createMany({ data: createData })).count
        : 0;
      return { deleted, created };
    });
  }

  async createAdminRecommendation(seniorId: string, juniorId: string, note?: string): Promise<AdminRecommendation> {
    return prisma.adminRecommendation.create({
      data: { seniorId, juniorId, note: note || null },
    });
  }

  async getAdminRecommendations(seniorId: string): Promise<(AdminRecommendation & { junior: User })[]> {
    return prisma.adminRecommendation.findMany({
      where: { seniorId },
      include: { junior: true },
    });
  }

  async deleteAdminRecommendation(id: string): Promise<void> {
    await prisma.adminRecommendation.delete({ where: { id } });
  }

  async getMatchingSuggestions(userId: string): Promise<{ user: User; commonCategories: string[]; isRecommended: boolean }[]> {
    const currentUser = await prisma.user.findUnique({
      where: { id: userId },
      include: { categories: { include: { category: true } } },
    });
    if (!currentUser) return [];

    const targetRole = currentUser.role === "SENIOR" ? "JUNIOR" : "SENIOR";
    const userCategoryIds = currentUser.categories.map((uc) => uc.categoryId);

    const existingRelations = await prisma.relation.findMany({
      where: {
        OR: [{ seniorId: userId }, { juniorId: userId }],
      },
      select: { seniorId: true, juniorId: true },
    });
    const excludedUserIds = new Set(
      existingRelations.map((r) => (r.seniorId === userId ? r.juniorId : r.seniorId))
    );

    const recommendations = currentUser.role === "SENIOR"
      ? await prisma.adminRecommendation.findMany({ where: { seniorId: userId }, select: { juniorId: true } })
      : await prisma.adminRecommendation.findMany({ where: { juniorId: userId }, select: { seniorId: true } });
    const recommendedIds = new Set(
      recommendations.map((r) => "juniorId" in r ? r.juniorId : r.seniorId)
    );

    const candidates = await prisma.user.findMany({
      where: {
        role: targetRole as any,
        status: "ACTIVE",
        id: { notIn: [...excludedUserIds, userId] },
        ...(currentUser.city ? { city: currentUser.city } : {}),
      },
      include: { categories: { include: { category: true } } },
    });

    const results = candidates.map((candidate) => {
      const candidateCategoryIds = candidate.categories.map((uc) => uc.categoryId);
      const common = userCategoryIds.filter((id) => candidateCategoryIds.includes(id));
      const commonNames = candidate.categories
        .filter((uc) => common.includes(uc.categoryId))
        .map((uc) => uc.category.name);
      const isRecommended = recommendedIds.has(candidate.id);

      return {
        user: candidate,
        commonCategories: commonNames,
        isRecommended,
        score: common.length + (isRecommended ? 100 : 0),
      };
    });

    results.sort((a, b) => b.score - a.score);

    return results.slice(0, 20).map(({ user, commonCategories, isRecommended }) => ({
      user,
      commonCategories,
      isRecommended,
    }));
  }

  async getUnreadNotificationCount(userId: string): Promise<number> {
    return prisma.notification.count({
      where: { userId, isRead: false },
    });
  }

  async getNotifications(userId: string): Promise<Notification[]> {
    return prisma.notification.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: 50,
    });
  }

  async getJuniorsWithAvailabilityTemplate(): Promise<{ user: User; lastEnd: Date | null }[]> {
    const users = await prisma.user.findMany({
      where: { role: "JUNIOR", status: "ACTIVE", availabilityTemplate: { not: Prisma.DbNull } },
    });
    if (users.length === 0) return [];
    const ends = await prisma.availability.groupBy({
      by: ["userId"],
      where: { userId: { in: users.map((u) => u.id) }, kind: "AVAILABLE", deletedAt: null },
      _max: { endAt: true },
    });
    const lastEndByUser = new Map(ends.map((e) => [e.userId, e._max.endAt]));
    return users.map((user) => ({ user, lastEnd: lastEndByUser.get(user.id) ?? null }));
  }

  async recordAvailabilityReminder(
    userId: string,
    notification: { title: string; message: string; link: string }
  ): Promise<void> {
    await prisma.$transaction([
      prisma.notification.create({ data: { user: { connect: { id: userId } }, type: "SYSTEM", ...notification } }),
      prisma.user.update({ where: { id: userId }, data: { availabilityReminderSentAt: new Date() } }),
    ]);
  }

  async createNotification(data: Prisma.NotificationCreateInput): Promise<Notification> {
    return prisma.notification.create({ data });
  }

  async markNotificationRead(id: string): Promise<Notification> {
    return prisma.notification.update({
      where: { id },
      data: { isRead: true },
    });
  }

  async markAllNotificationsRead(userId: string): Promise<void> {
    await prisma.notification.updateMany({
      where: { userId, isRead: false },
      data: { isRead: true },
    });
  }

  async getAllNotifications(): Promise<(Notification & { user: User })[]> {
    return prisma.notification.findMany({
      include: { user: true },
      orderBy: { createdAt: "desc" },
      take: 200,
    });
  }

  async getAllUsers(): Promise<User[]> {
    return prisma.user.findMany({
      orderBy: [{ status: "asc" }, { createdAt: "desc" }],
    });
  }

  async deleteUser(id: string): Promise<void> {
    await prisma.$transaction([
      // NPS answers survive as anonymous scores (FK is SET NULL). The free-text
      // reason may identify the person, so it goes with the account.
      prisma.npsResponse.updateMany({ where: { userId: id }, data: { reason: null } }),
      // Reports filed by the person stay, anonymous (reporterId SET NULL). Their
      // own deletion request carries their name and e-mail by construction:
      // emptied, and closed since the deletion answers it.
      prisma.report.updateMany({
        where: { reporterId: id, reason: "ACCOUNT_DELETION" },
        data: {
          message: "[Demande de suppression de compte] Compte supprimé.",
          status: "HANDLED",
          handledNote: "Compte supprimé.",
          handledAt: new Date(),
        },
      }),
      // Payments stay 10 years (userId SET NULL, buyerName / buyerEmail kept);
      // admin recommendations go with the account (CASCADE).
      prisma.user.delete({ where: { id } }),
    ]);
  }

  async getAllRelations(): Promise<(Relation & { senior: User; junior: User })[]> {
    return prisma.relation.findMany({
      include: { senior: true, junior: true },
      orderBy: { createdAt: "desc" },
    });
  }

  async getAllRelationsByStatus(status: string): Promise<(Relation & { senior: User; junior: User })[]> {
    return prisma.relation.findMany({
      where: { status: status as any },
      include: { senior: true, junior: true },
      orderBy: { createdAt: "desc" },
    });
  }

  /**
   * Relations dont la 1ère rencontre reste à organiser par l'admin : statut
   * PENDING_FIRST_MEETING et aucune rencontre en cours (une rencontre annulée
   * remet la relation dans la liste).
   */
  async getRelationsAwaitingFirstMeeting(): Promise<(Relation & { senior: User; junior: User })[]> {
    return prisma.relation.findMany({
      where: {
        status: "PENDING_FIRST_MEETING",
        interventions: { none: { status: { not: "CANCELLED" } } },
      },
      include: { senior: true, junior: true },
      orderBy: { createdAt: "desc" },
    });
  }

  async createPayment(data: { userId: string; amount: number; label: string; date?: Date; credits?: number; creditSeniorId?: string | null; triggeredById: string; externalPaymentId?: string | null; earlyStartRequestedAt?: Date | null }): Promise<PaymentRecord> {
    return prisma.$transaction(async (tx) => {
      // Buyer identity frozen now: the payment outlives the account (10 years).
      const buyer = await tx.user.findUnique({
        where: { id: data.userId },
        select: { firstName: true, lastName: true, email: true },
      });
      const payment = await tx.paymentRecord.create({
        data: {
          userId: data.userId,
          buyerName: buyer ? `${buyer.firstName} ${buyer.lastName}` : null,
          buyerEmail: buyer?.email ?? null,
          amount: data.amount,
          label: data.label,
          date: data.date || new Date(),
          externalPaymentId: data.externalPaymentId ?? null,
          earlyStartRequestedAt: data.earlyStartRequestedAt ?? null,
        },
      });
      // No subscription in Lyannaj (credits only): User.subscriptionActive is
      // no longer written nor shown; the column stays until a later migration
      // (docs/decisions.md, 2026-10-13).
      if (data.credits && data.creditSeniorId) {
        await tx.creditLedger.create({
          data: {
            seniorId: data.creditSeniorId,
            type: "PURCHASE",
            amount: data.credits,
            reason: `Achat de ${data.credits} atelier${data.credits > 1 ? "s" : ""} (${data.label})`,
            triggeredById: data.triggeredById,
            paymentRecordId: payment.id,
          },
        });
      }
      return payment;
    });
  }

  async getWithdrawablePurchases(userId: string, now: Date = new Date()): Promise<WithdrawablePurchase[]> {
    // 14 days plus weekend/holiday extension stays well under 30 days.
    const since = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const payments = await prisma.paymentRecord.findMany({
      where: { userId, externalPaymentId: { not: null }, withdrawnAt: null, date: { gte: since } },
      include: { creditLedgerEntries: true },
      orderBy: { date: "desc" },
    });
    const result: WithdrawablePurchase[] = [];
    for (const { creditLedgerEntries, ...payment } of payments) {
      const entry = purchaseEntry({ ...payment, creditLedgerEntries });
      if (!entry || !isWithinWithdrawalPeriod(payment.date, now)) continue;
      result.push({ payment, seniorId: entry.seniorId, creditsBought: entry.amount });
    }
    return result;
  }

  async withdrawPurchase(
    paymentId: string,
    userId: string,
    declaration: { firstName: string; lastName: string; email: string },
    now: Date = new Date()
  ): Promise<WithdrawalResult> {
    return prisma.$transaction(async (tx) => {
      const found = await tx.paymentRecord.findFirst({
        where: { id: paymentId, userId },
        include: { creditLedgerEntries: true },
      });
      if (!found) return { status: "NOT_FOUND" as const };
      const entry = purchaseEntry(found);
      if (!found.externalPaymentId || !entry) return { status: "NOT_ONLINE" as const };
      if (found.withdrawnAt) return { status: "ALREADY_WITHDRAWN" as const };
      if (!isWithinWithdrawalPeriod(found.date, now)) return { status: "EXPIRED" as const };

      // Same lock as credit consumption: the balance read below cannot move
      // under us (a workshop completing at the same moment).
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`credits:${entry.seniorId}`}))`;
      const { balance } = await computeCredits(tx, entry.seniorId);
      const computation = computeWithdrawal({
        creditsBought: entry.amount,
        amountPaidEuros: found.amount,
        currentBalance: balance,
        earlyStartRequested: !!found.earlyStartRequestedAt,
      });

      // Conditional update: a second click or tab finds withdrawnAt already set.
      const { count } = await tx.paymentRecord.updateMany({
        where: { id: found.id, withdrawnAt: null },
        data: {
          withdrawnAt: now,
          withdrawalName: `${declaration.firstName} ${declaration.lastName}`,
          withdrawalEmail: declaration.email,
          withdrawalCreditsRemoved: computation.creditsRemoved,
          withdrawalRefundEuros: computation.refundEuros,
        },
      });
      if (count === 0) return { status: "ALREADY_WITHDRAWN" as const };

      if (computation.creditsRemoved > 0) {
        await tx.creditLedger.create({
          data: {
            seniorId: entry.seniorId,
            type: "ADJUSTMENT",
            amount: -computation.creditsRemoved,
            reason: `Rétractation (${found.label})`,
            triggeredById: userId,
            paymentRecordId: found.id,
          },
        });
      }
      const payment = await tx.paymentRecord.findUniqueOrThrow({ where: { id: found.id } });
      return { status: "OK" as const, payment, seniorId: entry.seniorId, creditsBought: entry.amount, computation };
    });
  }

  async getPaymentByExternalId(externalPaymentId: string): Promise<PaymentRecord | null> {
    return prisma.paymentRecord.findUnique({ where: { externalPaymentId } });
  }

  async getCreditBalance(seniorId: string): Promise<number> {
    return (await computeCredits(prisma, seniorId)).balance;
  }

  async getCreditLedger(seniorId: string) {
    return prisma.creditLedger.findMany({
      where: { seniorId },
      orderBy: { createdAt: "desc" },
      include: { paymentRecord: LEDGER_PAYMENT_INCLUDE },
    });
  }

  async getCreditLedgerWithAuthor(seniorId: string) {
    return prisma.creditLedger.findMany({
      where: { seniorId },
      orderBy: { createdAt: "desc" },
      include: {
        triggeredBy: { select: { firstName: true, lastName: true } },
        paymentRecord: LEDGER_PAYMENT_INCLUDE,
      },
    });
  }

  async adjustCredits(data: {
    seniorId: string;
    amount: number;
    reason: string;
    adminId: string;
    externalReference: string | null;
    adminNote: string;
    afterRefund: boolean;
  }): Promise<{ entry: CreditLedger } | { insufficient: number } | { referenceUsed: true }> {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`credits:${data.seniorId}`}))`;
      if (data.afterRefund && data.externalReference) {
        // Same refund recorded twice (double click, two admins) = credits
        // removed twice. Locked on the reference too: it could be typed on
        // another senior's profile at the same time.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`credit-ref:${data.externalReference}`}))`;
        const used = await tx.creditLedger.findFirst({
          where: { externalReference: data.externalReference, type: "ADJUSTMENT", amount: { lt: 0 } },
          select: { id: true },
        });
        if (used) return { referenceUsed: true as const };
      }
      if (data.amount < 0) {
        const { available } = await computeCredits(tx, data.seniorId);
        if (available + data.amount < 0) return { insufficient: Math.max(available, 0) };
      }
      const entry = await tx.creditLedger.create({
        data: {
          seniorId: data.seniorId,
          type: "ADJUSTMENT",
          amount: data.amount,
          reason: data.reason,
          triggeredById: data.adminId,
          externalReference: data.externalReference,
          adminNote: data.adminNote,
        },
      });
      return { entry };
    });
  }

  async completeIntervention(
    interventionId: string,
    seniorId: string,
    triggeredById: string | null,
    options: { fromStatuses?: ("PROPOSED" | "CONFIRMED")[]; automatic?: boolean } = {}
  ): Promise<{ intervention: Intervention; free: boolean } | null> {
    const fromStatuses = options.fromStatuses ?? ["CONFIRMED"];
    return prisma.$transaction(async (tx) => {
      // Conditional update: only one of two concurrent calls moves the status,
      // the other sees count 0 and debits nothing.
      const { count } = await tx.intervention.updateMany({
        where: { id: interventionId, status: { in: fromStatuses } },
        data: {
          status: "COMPLETED_PENDING_FEEDBACK",
          completedAt: new Date(),
          completedById: triggeredById,
          completedAutomatically: options.automatic === true,
        },
      });
      if (count === 0) return null;

      const updated = await tx.intervention.findUniqueOrThrow({ where: { id: interventionId } });
      const free = updated.isFree;
      if (!free) {
        await tx.creditLedger.create({
          data: {
            seniorId,
            type: "CONSUMPTION",
            amount: -1,
            reason: "Atelier réalisé",
            triggeredById,
            interventionId,
          },
        });
      }
      return { intervention: updated, free };
    });
  }

  async revertCompletedIntervention(
    interventionId: string,
    adminId: string
  ): Promise<{ intervention: Intervention; refunded: boolean } | null> {
    return prisma.$transaction(async (tx) => {
      const { count } = await tx.intervention.updateMany({
        where: { id: interventionId, status: { in: ["COMPLETED_PENDING_FEEDBACK", "COMPLETED"] } },
        data: { status: "CANCELLED" },
      });
      if (count === 0) return null;
      const intervention = await tx.intervention.findUniqueOrThrow({
        where: { id: interventionId },
        include: { relation: { select: { seniorId: true } } },
      });

      // Net movement already booked for this meeting (-1 if debited, 0 if
      // free or already refunded): give back exactly that, never more.
      const { _sum } = await tx.creditLedger.aggregate({ where: { interventionId }, _sum: { amount: true } });
      const net = _sum.amount ?? 0;
      if (net < 0) {
        await tx.creditLedger.create({
          data: {
            seniorId: intervention.relation.seniorId,
            type: "ADJUSTMENT",
            amount: -net,
            reason: "Atelier non tenu — crédit rendu",
            triggeredById: adminId,
            interventionId,
          },
        });
      }
      const { relation: _relation, ...plain } = intervention;
      return { intervention: plain, refunded: net < 0 };
    });
  }

  async getAutoCompletableInterventions(now: Date = new Date()): Promise<(Intervention & { relation: Relation })[]> {
    const candidates = await prisma.intervention.findMany({
      where: { status: "CONFIRMED", scheduledDate: { lte: autoCompleteStartBefore(now) } },
      include: { relation: true },
      orderBy: { scheduledDate: "asc" },
    });
    return candidates.filter((intervention) => isMeetingAutoCompletable(intervention, now));
  }

  async getCredits(seniorId: string): Promise<{ balance: number; available: number }> {
    return computeCredits(prisma, seniorId);
  }

  async cancelIntervention(id: string, trace?: CancellationTrace): Promise<Intervention | null> {
    // Conditions re-checked inside the UPDATE: a junior accepting at the same
    // moment, or the 48 h deadline passing, makes the cancellation a no-op.
    const allowed = trace?.allowed ?? { proposed: true, confirmedStartingAfter: null };
    const or: Prisma.InterventionWhereInput[] = [];
    if (allowed.proposed) or.push({ status: "PROPOSED" });
    if (allowed.confirmedStartingAfter !== undefined) {
      or.push(
        allowed.confirmedStartingAfter === null
          ? { status: "CONFIRMED" }
          : { status: "CONFIRMED", scheduledDate: { gte: allowed.confirmedStartingAfter } },
      );
    }
    if (or.length === 0) return null;
    return prisma.$transaction(async (tx) => {
      const { count } = await tx.intervention.updateMany({
        where: { id, OR: or },
        data: { status: "CANCELLED" },
      });
      if (count === 0) return null;
      const cancelled = await tx.intervention.findUniqueOrThrow({ where: { id } });
      if (trace) {
        await tx.interventionCancellation.create({
          data: { interventionId: id, cancelledById: trace.byId, reason: trace.reason?.trim() || null },
        });
      }

      // The free meeting was cancelled: the relation keeps its free meeting,
      // which passes to the oldest short meeting still planned (if any).
      if (cancelled.isFree) {
        const relation = await tx.relation.findUnique({ where: { id: cancelled.relationId }, select: { status: true } });
        if (relation?.status === "PENDING_FIRST_MEETING") {
          const next = await tx.intervention.findFirst({
            where: {
              relationId: cancelled.relationId,
              status: { in: [...RESERVING_STATUSES] },
              durationMinutes: { lte: FREE_FIRST_MEETING_MAX_MINUTES },
            },
            orderBy: { createdAt: "asc" },
          });
          if (next) await tx.intervention.update({ where: { id: next.id }, data: { isFree: true } });
        }
      }
      return cancelled;
    });
  }

  async confirmIntervention(id: string): Promise<Intervention | null> {
    const { count } = await prisma.intervention.updateMany({
      where: { id, status: "PROPOSED" },
      data: { status: "CONFIRMED" },
    });
    return count === 0 ? null : prisma.intervention.findUnique({ where: { id } });
  }

  async getPayments(): Promise<(PaymentRecord & { user: User | null })[]> {
    return prisma.paymentRecord.findMany({
      include: { user: true },
      orderBy: { date: "desc" },
    });
  }

  async getAllInterventions(): Promise<(Intervention & { relation: Relation & { senior: User; junior: User } })[]> {
    return prisma.intervention.findMany({
      include: { relation: { include: { senior: true, junior: true } } },
      orderBy: { scheduledDate: "desc" },
    });
  }

  async getMeetingHistory(
    scope: MeetingHistoryScope,
    filters?: MeetingHistoryFilters
  ): Promise<MeetingHistoryRow[]> {
    const relationWhere: Prisma.RelationWhereInput | undefined =
      scope.kind === "all"
        ? undefined
        : scope.kind === "user"
          ? { OR: [{ seniorId: scope.userId }, { juniorId: scope.userId }] }
          : scope.kind === "senior"
            ? { seniorId: scope.seniorId }
            : { juniorId: { in: scope.studentIds } };

    const where: Prisma.InterventionWhereInput = {};
    if (relationWhere) where.relation = relationWhere;
    if (filters?.status?.length) where.status = { in: filters.status };
    if (filters?.from || filters?.to) {
      where.scheduledDate = {
        ...(filters.from ? { gte: filters.from } : {}),
        ...(filters.to ? { lte: filters.to } : {}),
      };
    }

    return prisma.intervention.findMany({
      where,
      include: {
        relation: { include: { senior: true, junior: true } },
        completedBy: { select: { firstName: true, lastName: true, role: true } },
        cancellation: { include: { cancelledBy: { select: { firstName: true, lastName: true, role: true } } } },
      },
      orderBy: { scheduledDate: "desc" },
    });
  }

  async addFavorite(seniorId: string, juniorId: string): Promise<Favorite> {
    return prisma.favorite.upsert({
      where: { seniorId_juniorId: { seniorId, juniorId } },
      update: {},
      create: { seniorId, juniorId },
    });
  }

  async removeFavorite(seniorId: string, juniorId: string): Promise<void> {
    await prisma.favorite.deleteMany({
      where: { seniorId, juniorId },
    });
  }

  async getFavoriteJuniorIds(seniorId: string): Promise<string[]> {
    const favs = await prisma.favorite.findMany({
      where: { seniorId },
      select: { juniorId: true },
    });
    return favs.map((f) => f.juniorId);
  }

  async replaceProfilePhoto(
    userId: string,
    photo: { filename: string; data: Buffer; mimeType: string }
  ): Promise<User> {
    // Les deux écritures dans la même transaction : User.profilePhoto ne doit
    // jamais désigner une photo absente de ProfilePhoto, ni l'inverse.
    return prisma.$transaction(async (tx) => {
      await tx.profilePhoto.upsert({
        where: { userId },
        create: {
          userId,
          filename: photo.filename,
          data: photo.data,
          mimeType: photo.mimeType,
          byteSize: photo.data.byteLength,
        },
        update: {
          filename: photo.filename,
          data: photo.data,
          mimeType: photo.mimeType,
          byteSize: photo.data.byteLength,
        },
      });

      return tx.user.update({
        where: { id: userId },
        data: { profilePhoto: `/uploads/${photo.filename}` },
      });
    });
  }

  async deleteProfilePhoto(userId: string): Promise<User> {
    return prisma.$transaction(async (tx) => {
      await tx.profilePhoto.deleteMany({ where: { userId } });
      return tx.user.update({
        where: { id: userId },
        data: { profilePhoto: null },
      });
    });
  }

  async getProfilePhotoByFilename(
    filename: string
  ): Promise<{ data: Buffer; mimeType: string } | null> {
    const photo = await prisma.profilePhoto.findUnique({
      where: { filename },
      select: { data: true, mimeType: true },
    });
    if (!photo) return null;
    return { data: Buffer.from(photo.data), mimeType: photo.mimeType };
  }

  async getOrCreateConversation(relationId: string): Promise<Conversation> {
    const existing = await prisma.conversation.findUnique({ where: { relationId } });
    if (existing) return existing;
    try {
      return await prisma.conversation.create({ data: { relationId } });
    } catch (err: any) {
      if (err.code === "P2002") {
        const found = await prisma.conversation.findUnique({ where: { relationId } });
        if (found) return found;
      }
      throw err;
    }
  }

  async getConversationsForUser(userId: string): Promise<any[]> {
    const relations = await prisma.relation.findMany({
      where: {
        OR: [{ seniorId: userId }, { juniorId: userId }],
        status: "ACTIVE",
      },
      select: { id: true },
    });
    const relationIds = relations.map((r) => r.id);
    if (relationIds.length === 0) return [];

    const existingConvs = await prisma.conversation.findMany({
      where: { relationId: { in: relationIds } },
      select: { relationId: true },
    });
    const existingRelationIds = new Set(existingConvs.map((c) => c.relationId));
    const missingRelationIds = relationIds.filter((id) => !existingRelationIds.has(id));
    if (missingRelationIds.length > 0) {
      await Promise.all(missingRelationIds.map((rid) => this.getOrCreateConversation(rid)));
    }

    const conversations = await prisma.conversation.findMany({
      where: { relationId: { in: relationIds } },
      include: {
        relation: {
          include: {
            senior: { select: { id: true, firstName: true, lastName: true, profilePhoto: true, role: true } },
            junior: { select: { id: true, firstName: true, lastName: true, profilePhoto: true, role: true } },
          },
        },
        messages: {
          where: { isDeleted: false },
          orderBy: { createdAt: "desc" },
          take: 1,
        },
      },
      orderBy: { updatedAt: "desc" },
    });

    const result = await Promise.all(
      conversations.map(async (conv) => {
        const unreadCount = await prisma.message.count({
          where: {
            conversationId: conv.id,
            senderId: { not: userId },
            isRead: false,
            isDeleted: false,
          },
        });
        const partner = conv.relation.seniorId === userId ? conv.relation.junior : conv.relation.senior;
        return {
          id: conv.id,
          relationId: conv.relationId,
          partner,
          lastMessage: conv.messages[0] || null,
          unreadCount,
          updatedAt: conv.updatedAt,
        };
      })
    );

    return result;
  }

  async getMessages(conversationId: string, limit: number, cursor?: string): Promise<Message[]> {
    return prisma.message.findMany({
      where: {
        conversationId,
        isDeleted: false,
        ...(cursor ? { createdAt: { lt: new Date(cursor) } } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: limit,
      include: {
        sender: { select: { id: true, firstName: true, lastName: true, profilePhoto: true } },
      },
    });
  }

  async createMessage(conversationId: string, senderId: string, content: string): Promise<Message> {
    const [message] = await prisma.$transaction([
      prisma.message.create({
        data: { conversationId, senderId, content },
        include: {
          sender: { select: { id: true, firstName: true, lastName: true, profilePhoto: true } },
        },
      }),
      prisma.conversation.update({
        where: { id: conversationId },
        data: { updatedAt: new Date() },
      }),
    ]);
    return message;
  }

  async markMessagesAsRead(conversationId: string, userId: string): Promise<number> {
    const result = await prisma.message.updateMany({
      where: {
        conversationId,
        senderId: { not: userId },
        isRead: false,
        isDeleted: false,
      },
      data: { isRead: true },
    });
    return result.count;
  }

  async deleteMessage(messageId: string): Promise<Message> {
    return prisma.message.update({
      where: { id: messageId },
      data: { isDeleted: true, deletedByAdmin: true },
    });
  }

  async getAllConversations(): Promise<any[]> {
    return prisma.conversation.findMany({
      include: {
        relation: {
          include: {
            senior: { select: { id: true, firstName: true, lastName: true, email: true, profilePhoto: true } },
            junior: { select: { id: true, firstName: true, lastName: true, email: true, profilePhoto: true } },
          },
        },
        messages: {
          orderBy: { createdAt: "desc" },
          take: 1,
        },
        _count: { select: { messages: true } },
      },
      orderBy: { updatedAt: "desc" },
    });
  }

  async getUnreadMessageCountForUser(userId: string): Promise<number> {
    const relations = await prisma.relation.findMany({
      where: {
        OR: [{ seniorId: userId }, { juniorId: userId }],
        status: "ACTIVE",
      },
      include: { conversation: { select: { id: true } } },
    });
    const conversationIds = relations
      .map((r) => r.conversation?.id)
      .filter(Boolean) as string[];
    if (conversationIds.length === 0) return 0;

    return prisma.message.count({
      where: {
        conversationId: { in: conversationIds },
        senderId: { not: userId },
        isRead: false,
        isDeleted: false,
      },
    });
  }

  async createPushSubscription(userId: string, endpoint: string, p256dh: string, auth: string): Promise<PushSubscription> {
    return prisma.pushSubscription.upsert({
      where: { endpoint },
      update: { userId, p256dh, auth },
      create: { userId, endpoint, p256dh, auth },
    });
  }

  async getPushSubscriptions(userId: string): Promise<PushSubscription[]> {
    return prisma.pushSubscription.findMany({ where: { userId } });
  }

  async deletePushSubscription(endpoint: string): Promise<void> {
    await prisma.pushSubscription.deleteMany({ where: { endpoint } });
  }

  async createReport(data: { reporterId: string; targetId?: string; relationId?: string; reason: string; message: string }): Promise<Report> {
    return prisma.report.create({ data });
  }

  async getReports(): Promise<(Report & { reporter: User | null; target: User | null })[]> {
    return prisma.report.findMany({
      include: { reporter: true, target: true },
      orderBy: { createdAt: "desc" },
    }) as any;
  }

  async createReportOnce(data: { reporterId: string; reason: string; message: string }): Promise<{ report: Report; created: boolean }> {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`report:${data.reporterId}:${data.reason}`}))`;
      const existing = await tx.report.findFirst({ where: { reporterId: data.reporterId, reason: data.reason, status: "OPEN" } });
      if (existing) return { report: existing, created: false };
      return { report: await tx.report.create({ data }), created: true };
    });
  }

  async createReportOnceForKey(key: string, data: { reporterId: string; reason: string; message: string }): Promise<boolean> {
    return prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`report-key:${key}`}))`;
      const existing = await tx.report.findFirst({ where: { reason: data.reason, message: { contains: key } } });
      if (existing) return false;
      await tx.report.create({ data });
      return true;
    });
  }

  async findOpenReportByReason(reporterId: string, reason: string): Promise<Report | null> {
    return prisma.report.findFirst({ where: { reporterId, reason, status: "OPEN" } });
  }

  async getOpenReportCount(): Promise<number> {
    return prisma.report.count({ where: { status: "OPEN" } });
  }

  async updateReportStatus(id: string, status: string, handledNote: string): Promise<Report | null> {
    const { count } = await prisma.report.updateMany({
      where: { id },
      data: { status, handledNote, handledAt: new Date() },
    });
    return count ? prisma.report.findUnique({ where: { id } }) : null;
  }

  async getNpsIneligibility(user: NpsRespondent): Promise<NpsIneligibleReason | null> {
    return findNpsIneligibility(prisma, user);
  }

  async createNpsResponse(
    user: NpsRespondent,
    data: { score: number; reason?: string | null }
  ): Promise<{ response: NpsResponse } | { ineligible: NpsIneligibleReason }> {
    return prisma.$transaction(async (tx) => {
      // Blocking lock (not "try"): the second request waits for the first to
      // commit, then sees the cooldown and gets a clean 409 instead of an error.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`nps:${user.id}`}))`;

      const ineligible = await findNpsIneligibility(tx, user);
      if (ineligible) return { ineligible };

      const response = await tx.npsResponse.create({
        data: {
          userId: user.id,
          role: user.role as NpsSegment,
          score: data.score,
          reason: data.reason || null,
        },
      });
      return { response };
    });
  }

  async getNpsResponses(filters: { from?: Date; to?: Date } = {}): Promise<(NpsResponse & { user: Pick<User, "firstName" | "lastName"> | null })[]> {
    return prisma.npsResponse.findMany({
      where: {
        createdAt: {
          ...(filters.from && { gte: filters.from }),
          ...(filters.to && { lte: filters.to }),
        },
      },
      include: { user: { select: { firstName: true, lastName: true } } },
      orderBy: { createdAt: "desc" },
    });
  }

  async getAdmins(): Promise<User[]> {
    return prisma.user.findMany({ where: { role: "ADMIN", status: "ACTIVE" } });
  }

  async getRelationsBySeniorId(seniorId: string): Promise<(Relation & { senior: User; junior: User; interventions: Intervention[] })[]> {
    return prisma.relation.findMany({
      where: { seniorId },
      include: { senior: true, junior: true, interventions: { orderBy: { scheduledDate: "desc" } } },
      orderBy: { createdAt: "desc" },
    });
  }

  async getSeniorsByStatus(status: string): Promise<User[]> {
    return prisma.user.findMany({
      where: { role: "SENIOR", status: status as any },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
    });
  }

  // ==================== TEACHER ====================

  async getTeacherStudents(teacherId: string): Promise<(TeacherStudent & { student: User })[]> {
    return prisma.teacherStudent.findMany({
      where: { teacherId },
      include: { student: true },
      orderBy: { createdAt: "asc" },
    });
  }

  async addTeacherStudent(teacherId: string, studentId: string): Promise<TeacherStudent> {
    return prisma.teacherStudent.create({ data: { teacherId, studentId } });
  }

  async removeTeacherStudent(teacherId: string, studentId: string): Promise<void> {
    await prisma.teacherStudent.deleteMany({ where: { teacherId, studentId } });
  }

  async isTeacherOfStudent(teacherId: string, studentId: string): Promise<boolean> {
    const link = await prisma.teacherStudent.findUnique({
      where: { teacherId_studentId: { teacherId, studentId } },
    });
    return link !== null;
  }

  async getTeacherComments(studentId: string): Promise<(TeacherComment & { teacher: User })[]> {
    return prisma.teacherComment.findMany({
      where: { studentId },
      include: { teacher: true },
      orderBy: { createdAt: "desc" },
    });
  }

  async createTeacherComment(teacherId: string, studentId: string, content: string): Promise<TeacherComment> {
    return prisma.teacherComment.create({ data: { teacherId, studentId, content } });
  }

  async updateTeacherComment(id: string, teacherId: string, content: string): Promise<TeacherComment | null> {
    const { count } = await prisma.teacherComment.updateMany({ where: { id, teacherId }, data: { content } });
    return count ? prisma.teacherComment.findUnique({ where: { id } }) : null;
  }

  async deleteTeacherComment(id: string, teacherId: string): Promise<boolean> {
    const { count } = await prisma.teacherComment.deleteMany({ where: { id, teacherId } });
    return count > 0;
  }

  async getAllTeacherComments(): Promise<(TeacherComment & { teacher: User; student: User })[]> {
    return prisma.teacherComment.findMany({
      include: { teacher: true, student: true },
      orderBy: { createdAt: "desc" },
    });
  }

  async getAllTeachers(): Promise<User[]> {
    return prisma.user.findMany({
      where: { role: "TEACHER" },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
    });
  }
}

export const storage = new DatabaseStorage();
