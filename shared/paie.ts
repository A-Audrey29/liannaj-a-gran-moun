/**
 * Export mensuel des heures des jeunes pour la paie (décision du 2026-12-09).
 *
 * Les jeunes sont salariés : chaque rencontre tenue est une heure payée.
 * FEVES télécharge l'export à la main, à partir du 1er du mois, et l'envoie à
 * son gestionnaire de paie. Une rencontre se clôture automatiquement 48 h
 * après sa fin (AUTO_COMPLETE_HOURS) : en début de mois, celles des derniers
 * jours du mois précédent peuvent ne pas l'être encore. Elles sont listées
 * (`notClosed`) pour que l'équipe les traite avant d'exporter.
 *
 * Comptée = rencontre clôturée (COMPLETED / COMPLETED_PENDING_FEEDBACK).
 * Une rencontre annulée, ou déclarée « N'a pas eu lieu » par l'admin (elle
 * repasse alors CANCELLED), n'est jamais comptée.
 *
 * Fonctions pures, partagées client/serveur. Mois = mois de Guadeloupe.
 */
import { z } from "zod";
import { gpDateTimeToUtc } from "./dates";

/** "2026-11" : mois au format de `<input type="month">`. */
export const MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

export const payrollQuerySchema = z.object({
  month: z.string().regex(MONTH_REGEX, "Mois attendu au format AAAA-MM"),
});

/** Bornes UTC du mois de Guadeloupe : [from, toExclusive). */
export function gpMonthRange(month: string): { from: Date; toExclusive: Date } {
  if (!MONTH_REGEX.test(month)) throw new Error(`Mois invalide : ${month}`);
  const [y, m] = month.split("-").map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  return {
    from: gpDateTimeToUtc(`${month}-01`, 0, 0),
    toExclusive: gpDateTimeToUtc(`${next}-01`, 0, 0),
  };
}

/** Mois précédent celui du jour ISO donné ("2026-12-03" → "2026-11"). */
export function previousMonth(dayISO: string): string {
  const [y, m] = dayISO.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/** Minutes → heures décimales à la française : 90 → "1,5", 60 → "1", 50 → "0,83". */
export function formatHours(minutes: number): string {
  const hours = Math.round((minutes / 60) * 100) / 100;
  return String(hours).replace(".", ",");
}

export interface PayrollMeeting {
  id: string;
  scheduledDate: string; // ISO
  durationMinutes: number;
  tasks: string[];
  seniorName: string;
}

export interface PayrollNotClosedMeeting {
  id: string;
  scheduledDate: string; // ISO
  durationMinutes: number;
  juniorName: string;
  seniorName: string;
}

export interface PayrollJunior {
  juniorId: string;
  juniorName: string;
  totalMinutes: number;
  meetings: PayrollMeeting[]; // ordre chronologique
}

export interface PayrollReport {
  month: string;
  juniors: PayrollJunior[]; // ordre alphabétique (nom puis prénom)
  /**
   * Rencontres du mois terminées mais pas encore clôturées (CONFIRMED) : non
   * comptées. À traiter dans l'onglet Rencontres avant d'exporter.
   */
  notClosed: PayrollNotClosedMeeting[]; // ordre chronologique
}

export interface PayrollSourceRow extends PayrollMeeting {
  juniorId: string;
  juniorFirstName: string;
  juniorLastName: string;
}

/** Regroupe les rencontres tenues par jeune. */
export function groupPayrollByJunior(rows: PayrollSourceRow[]): PayrollJunior[] {
  const byJunior = new Map<string, PayrollJunior & { sortKey: string }>();
  for (const row of rows) {
    let junior = byJunior.get(row.juniorId);
    if (!junior) {
      junior = {
        juniorId: row.juniorId,
        juniorName: `${row.juniorFirstName} ${row.juniorLastName}`,
        sortKey: `${row.juniorLastName} ${row.juniorFirstName}`,
        totalMinutes: 0,
        meetings: [],
      };
      byJunior.set(row.juniorId, junior);
    }
    junior.totalMinutes += row.durationMinutes;
    junior.meetings.push({
      id: row.id,
      scheduledDate: row.scheduledDate,
      durationMinutes: row.durationMinutes,
      tasks: row.tasks,
      seniorName: row.seniorName,
    });
  }
  return [...byJunior.values()]
    .sort((a, b) => a.sortKey.localeCompare(b.sortKey, "fr", { sensitivity: "base" }))
    .map(({ sortKey: _sortKey, ...junior }) => ({
      ...junior,
      meetings: junior.meetings.sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate)),
    }));
}
