import { prisma } from "../prisma";
import { NPS_RETENTION_MONTHS, REPORT_RETENTION_MONTHS, retentionCutoff } from "../../shared/retention";

/**
 * Signalements dont la trace sert à retrouver de l'argent : jamais purgés ici
 * (l'achat lui-même est gardé 10 ans dans PaymentRecord).
 */
const KEPT_REPORT_REASONS = ["PAYMENT_NOT_CREDITED"];

const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const FIRST_RUN_DELAY_MS = 2 * 60 * 1000;

/**
 * Supprime ce que la politique de confidentialité promet de ne pas garder :
 * - signalements traités (HANDLED) depuis plus de REPORT_RETENTION_MONTHS ;
 *   un signalement encore ouvert n'est jamais supprimé ;
 * - réponses NPS de plus de NPS_RETENTION_MONTHS.
 * Idempotent : relancer ne supprime rien de plus.
 */
export async function purgeExpiredData(now: Date = new Date()): Promise<{ reports: number; nps: number }> {
  const reports = await prisma.report.deleteMany({
    where: {
      status: "HANDLED",
      handledAt: { lt: retentionCutoff(REPORT_RETENTION_MONTHS, now) },
      reason: { notIn: KEPT_REPORT_REASONS },
    },
  });
  const nps = await prisma.npsResponse.deleteMany({
    where: { createdAt: { lt: retentionCutoff(NPS_RETENTION_MONTHS, now) } },
  });
  if (reports.count || nps.count) {
    console.log(`[RETENTION] Supprimés : ${reports.count} signalement(s), ${nps.count} réponse(s) NPS.`);
  }
  return { reports: reports.count, nps: nps.count };
}

/** Une passe 2 min après le démarrage, puis toutes les 24 h. Jamais en test. */
export function startRetentionScheduler(): void {
  if (process.env.NODE_ENV === "test") return;
  const run = () => {
    purgeExpiredData().catch((err) => console.error("[RETENTION] Erreur de purge:", err));
  };
  setTimeout(run, FIRST_RUN_DELAY_MS).unref();
  setInterval(run, ONE_DAY_MS).unref();
}
