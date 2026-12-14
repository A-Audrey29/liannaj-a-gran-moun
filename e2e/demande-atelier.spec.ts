/**
 * Demande d'atelier par le sénior, dans un vrai navigateur :
 * 1 atelier = 1 crédit = 1 h = 1 service (décision du 2026-12-14).
 *
 * Le formulaire n'a plus de champ « durée », impose un seul atelier, et la
 * grille ne propose pas un créneau de moins d'1 h.
 */
import { test, expect } from "@playwright/test";
import pg from "pg";
import { COMPTES, E2E_DATABASE_URL, RELATION_ID } from "./comptes";
import { seConnecter, surveillerErreurs, verifierPasDeDebordement } from "./aide";
import { ATELIERS } from "../shared/ateliers";
import { addDaysISO, gpDateTimeToUtc, startOfWeekISO, todayISO } from "../shared/dates";

const DEMAIN = addDaysISO(todayISO(), 1);

// Les projets « ordinateur » et « mobile » partagent la base : chacun a ses
// propres créneaux (heures de Guadeloupe) pour ne pas se gêner. Le créneau
// « court » fait 30 min : trop court pour un atelier d'1 h.
const CRENEAUX = {
  ordinateur: { long: { debut: 10, fin: 12 }, court: { debut: 8, fin: 8.5 } },
  mobile: { long: { debut: 15, fin: 17 }, court: { debut: 13, fin: 13.5 } },
} as const;
type Projet = keyof typeof CRENEAUX;

/** Heure décimale de Guadeloupe de DEMAIN -> instant ISO (UTC). */
const instant = (heure: number) =>
  gpDateTimeToUtc(DEMAIN, Math.floor(heure), Math.round((heure % 1) * 60)).toISOString();

/** 10 -> « 10h00 », 8.5 -> « 8h30 » (format de fmtTime). */
const hhmm = (heure: number) => `${Math.floor(heure)}h${String(Math.round((heure % 1) * 60)).padStart(2, "0")}`;

test.beforeAll(async ({}, testInfo) => {
  const c = CRENEAUX[testInfo.project.name as Projet];
  const db = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await db.connect();
  try {
    const jeune = await db.query(`SELECT id FROM "User" WHERE email = $1`, [COMPTES.jeune.email]);
    const userId = jeune.rows[0].id;
    // Chaînes ISO (UTC) : un objet Date serait converti à l'heure locale du
    // Mac par le pilote pg, et la colonne n'a pas de fuseau.
    await db.query(
      `INSERT INTO "Availability" (id, "userId", "startAt", "endAt", kind, "updatedAt")
       VALUES ($1, $2, $3, $4, 'AVAILABLE', now()),
              ($5, $2, $6, $7, 'AVAILABLE', now())
       ON CONFLICT (id) DO NOTHING`,
      [
        `e2e-dispo-longue-${testInfo.project.name}`,
        userId,
        instant(c.long.debut),
        instant(c.long.fin),
        `e2e-dispo-courte-${testInfo.project.name}`,
        instant(c.court.debut),
        instant(c.court.fin),
      ]
    );
  } finally {
    await db.end();
  }
});

test("le sénior demande un atelier : 1 h, 1 seul service", async ({ page }, testInfo) => {
  const c = CRENEAUX[testInfo.project.name as Projet];
  const longTxt = `${hhmm(c.long.debut)} – ${hhmm(c.long.fin)}`;
  const courtTxt = `${hhmm(c.court.debut)} – ${hhmm(c.court.fin)}`;
  const erreurs = surveillerErreurs(page);
  await seConnecter(page, "senior");
  await page.goto(`/relations/${RELATION_ID}`);

  // Demain est peut-être dans la semaine suivante (dimanche).
  if (startOfWeekISO(DEMAIN) !== startOfWeekISO(todayISO())) {
    await page.getByTestId("button-next-week").click();
  }

  // Le créneau de 30 min n'est pas proposé, celui de 2 h l'est.
  const creneaux = page.locator('[data-testid^="slot-free-"]');
  await expect(creneaux.filter({ hasText: longTxt })).toHaveCount(1);
  await expect(creneaux.filter({ hasText: courtTxt })).toHaveCount(0);
  await creneaux.filter({ hasText: longTxt }).click();

  // Début = début du créneau. Plus de champ « durée » ; la durée est annoncée.
  await expect(page.getByTestId("text-picked-slot")).toContainText(longTxt);
  await expect(page.getByTestId("select-intervention-start-time")).toContainText(hhmm(c.long.debut));
  await expect(page.getByTestId("input-intervention-duration")).toHaveCount(0);
  await expect(page.getByTestId("text-atelier-duration")).toContainText("1 h");

  // Aucun atelier choisi : pas d'envoi possible.
  const envoyer = page.getByTestId("button-submit-intervention");
  await expect(envoyer).toBeDisabled();

  // Un seul atelier à la fois : en toucher un second remplace le premier.
  await page.getByTestId(`task-${ATELIERS[0]}`).click();
  await expect(envoyer).toBeEnabled();
  await page.getByTestId(`task-${ATELIERS[4]}`).click();
  await expect(page.locator('[aria-pressed="true"][data-testid^="task-"]')).toHaveCount(1);
  await expect(page.getByTestId(`task-${ATELIERS[4]}`)).toHaveAttribute("aria-pressed", "true");
  await verifierPasDeDebordement(page);

  await envoyer.click();
  const confirmation = page.getByTestId("text-atelier-requested");
  await expect(confirmation).toBeVisible();
  await expect(confirmation).toContainText(`de ${hhmm(c.long.debut)} à ${hhmm(c.long.debut + 1)}`);
  await expect(confirmation).toContainText(`Atelier : ${ATELIERS[4]}`);
  await expect(confirmation).toContainText("Un atelier dure 1 h");
  expect(erreurs).toEqual([]);
});
