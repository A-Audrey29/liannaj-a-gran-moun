/**
 * Garde-fous du travail des mineurs (16-17 ans, CDI intermittent).
 *
 * Fonctions pures, partagées client/serveur. Toutes les heures sont des heures
 * de Guadeloupe (cf. shared/dates.ts).
 *
 * Règles appliquées (Code du travail, à faire confirmer par la DEETS) :
 *  - pas de travail le dimanche ni les jours fériés (L.3164-3, L.3164-6)
 *  - rien avant 6 h ni après 22 h (L.3163-2)
 *  - 8 h par jour et 35 h par semaine au maximum (L.3162-1)
 *
 * Non couvert : 2 jours de repos consécutifs (L.3164-2), repos de 12 h entre
 * deux journées, pause de 30 min. Le dimanche étant interdit, le repos
 * hebdomadaire est déjà d'un jour.
 */
import { addDaysISO, gpDateTimeToUtc, gpDayISO, gpParts, partsFromISO, startOfWeekISO } from "./dates";
import type { Interval } from "./availability";

export const MINEUR_AGE = 18;
export const MINEUR_HEURE_DEBUT = 6;
export const MINEUR_HEURE_FIN = 22;
export const MINEUR_MAX_MINUTES_JOUR = 8 * 60;
export const MINEUR_MAX_MINUTES_SEMAINE = 35 * 60;

const pad = (n: number) => String(n).padStart(2, "0");

/** Dimanche de Pâques (algorithme de Meeus/Jones/Butcher), en ISO "YYYY-MM-DD". */
function paquesISO(year: number): string {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return `${year}-${pad(month)}-${pad(day)}`;
}

/**
 * Jours fériés légaux en Guadeloupe pour une année : les 11 jours de métropole
 * plus l'abolition de l'esclavage (27 mai). Le Vendredi saint, le Carnaval et
 * le Mercredi des cendres ne sont pas légaux : pour les ajouter, il suffit
 * d'ajouter une entrée ici.
 */
export function joursFeries(year: number): Set<string> {
  const paques = paquesISO(year);
  return new Set([
    `${year}-01-01`,
    `${year}-05-01`,
    `${year}-05-08`,
    `${year}-05-27`,
    `${year}-07-14`,
    `${year}-08-15`,
    `${year}-11-01`,
    `${year}-11-11`,
    `${year}-12-25`,
    addDaysISO(paques, 1), // lundi de Pâques
    addDaysISO(paques, 39), // Ascension
    addDaysISO(paques, 50), // lundi de Pentecôte
  ]);
}

export function estJourFerie(iso: string): boolean {
  return joursFeries(partsFromISO(iso).y).has(iso);
}

/**
 * Le jeune a-t-il moins de 18 ans à la date de la rencontre ?
 * Date de naissance inconnue : on traite le jeune comme mineur (le plus
 * protecteur), l'admin peut la renseigner pour lever la contrainte.
 */
export function estMineur(birthDate: Date | null | undefined, at: Date): boolean {
  if (!birthDate) return true;
  const b = gpParts(birthDate);
  const n = gpParts(at);
  let age = n.y - b.y;
  if (n.mo < b.mo || (n.mo === b.mo && n.d < b.d)) age--;
  return age < MINEUR_AGE;
}

/** Dimanche ou jour férié : aucun travail possible pour un mineur. */
export function jourInterdit(iso: string): boolean {
  return partsFromISO(iso).dow === 0 || estJourFerie(iso);
}

/**
 * Ne garde des intervalles que les zones où un mineur peut travailler :
 * hors dimanche et jours fériés, entre 6 h et 22 h (heure de Guadeloupe).
 * Sert à griser, côté écran, ce que le serveur refuserait de toute façon.
 */
export function zonesAutoriseesMineur(intervalles: Interval[]): Interval[] {
  const out: Interval[] = [];
  for (const { startAt, endAt } of intervalles) {
    const dernier = gpDayISO(new Date(endAt.getTime() - 1));
    for (let j = gpDayISO(startAt); j <= dernier; j = addDaysISO(j, 1)) {
      if (jourInterdit(j)) continue;
      const debut = new Date(Math.max(startAt.getTime(), gpDateTimeToUtc(j, MINEUR_HEURE_DEBUT, 0).getTime()));
      const fin = new Date(Math.min(endAt.getTime(), gpDateTimeToUtc(j, MINEUR_HEURE_FIN, 0).getTime()));
      if (fin > debut) out.push({ startAt: debut, endAt: fin });
    }
  }
  return out;
}

interface Rencontre {
  scheduledDate: Date;
  durationMinutes: number;
}

function minutesDuJour(rencontres: Rencontre[], jourISO: string): number {
  return rencontres
    .filter((r) => gpDayISO(r.scheduledDate) === jourISO)
    .reduce((s, r) => s + r.durationMinutes, 0);
}

/**
 * Message d'erreur FR si la rencontre ne respecte pas les règles des mineurs,
 * sinon null. `existantes` = rencontres déjà prévues ou tenues du jeune (hors
 * annulées) sur la semaine de la rencontre.
 */
export function verifierRencontreMineur(
  debut: Date,
  durationMinutes: number,
  existantes: Rencontre[]
): string | null {
  const fin = new Date(debut.getTime() + durationMinutes * 60_000);
  const p = gpParts(debut);
  const jour = gpDayISO(debut);

  if (p.dow === 0) return "Ce jeune est mineur : pas de rencontre le dimanche.";
  if (estJourFerie(jour)) return "Ce jeune est mineur : pas de rencontre un jour férié.";

  const debutMin = p.h * 60 + p.mi;
  const finMin = debutMin + durationMinutes;
  if (gpDayISO(fin) !== jour || debutMin < MINEUR_HEURE_DEBUT * 60 || finMin > MINEUR_HEURE_FIN * 60) {
    return `Ce jeune est mineur : la rencontre doit se tenir entre ${MINEUR_HEURE_DEBUT} h et ${MINEUR_HEURE_FIN} h (heure de Guadeloupe).`;
  }

  if (minutesDuJour(existantes, jour) + durationMinutes > MINEUR_MAX_MINUTES_JOUR) {
    return "Ce jeune est mineur : 8 h de travail maximum par jour.";
  }

  const lundi = startOfWeekISO(jour);
  const dimancheSuivant = addDaysISO(lundi, 7);
  const semaine = existantes
    .filter((r) => {
      const j = gpDayISO(r.scheduledDate);
      return j >= lundi && j < dimancheSuivant;
    })
    .reduce((s, r) => s + r.durationMinutes, 0);
  if (semaine + durationMinutes > MINEUR_MAX_MINUTES_SEMAINE) {
    return "Ce jeune est mineur : 35 h de travail maximum par semaine.";
  }

  return null;
}
