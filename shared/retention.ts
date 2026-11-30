/**
 * Durées de conservation (RGPD) appliquées automatiquement par
 * server/lib/retention.ts, et affichées dans la politique de confidentialité.
 * Seul endroit où vivent ces durées : changer ici change le texte et la purge.
 *
 * Choix du 2026-11-30 : 24 mois pour les signalements traités (repérer un
 * comportement qui se répète envers des mineurs ou des personnes âgées), et
 * 24 mois pour le questionnaire de satisfaction (bilans du financeur).
 * Purge automatique pour ne dépendre d'aucune action manuelle de l'équipe.
 */
export const REPORT_RETENTION_MONTHS = 24;
export const NPS_RETENTION_MONTHS = 24;

/** Date avant laquelle une donnée de `months` mois est expirée. */
export function retentionCutoff(months: number, now: Date = new Date()): Date {
  const cutoff = new Date(now);
  cutoff.setUTCMonth(cutoff.getUTCMonth() - months);
  return cutoff;
}
