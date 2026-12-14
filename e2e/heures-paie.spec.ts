/**
 * Onglet admin « Heures (paie) » : l'admin télécharge le CSV des heures des
 * jeunes du mois précédent (shared/paie.ts), dans un vrai navigateur.
 */
import { test, expect } from "@playwright/test";
import fs from "fs";
import pg from "pg";
import { COMPTES, E2E_DATABASE_URL, RELATION_ID } from "./comptes";
import { seConnecter, surveillerErreurs, verifierPasDeDebordement } from "./aide";
import { previousMonth } from "../shared/paie";
import { todayISO } from "../shared/dates";

const MOIS = previousMonth(todayISO());

test.beforeAll(async () => {
  const db = new pg.Client({ connectionString: E2E_DATABASE_URL });
  await db.connect();
  try {
    // Le 15 à 10 h en Guadeloupe : une rencontre clôturée de 90 min, une
    // annulée et une confirmée pas encore clôturée, absentes du CSV. Ids
    // fixes : relançable.
    await db.query(
      `INSERT INTO "Intervention" (id, "relationId", "scheduledDate", "durationMinutes", status, tasks)
       VALUES ($1, $3, $4, 90, 'COMPLETED', ARRAY['Atelier de cuisine']),
              ($2, $3, $4, 60, 'CANCELLED', ARRAY[]::text[]),
              ($5, $3, $4, 60, 'CONFIRMED', ARRAY[]::text[])
       ON CONFLICT (id) DO NOTHING`,
      ["e2e-paie-tenue", "e2e-paie-annulee", RELATION_ID, `${MOIS}-15T14:00:00Z`, "e2e-paie-non-cloturee"]
    );
  } finally {
    await db.end();
  }
});

test("l'admin télécharge le CSV des heures du mois précédent", async ({ page }) => {
  const erreurs = surveillerErreurs(page);
  await seConnecter(page, "admin");
  await page.goto("/admin?tab=paie");

  const jeune = `${COMPTES.jeune.firstName} ${COMPTES.jeune.lastName}`;
  await expect(page.getByLabel("Mois")).toHaveValue(MOIS);
  await expect(page.getByText(jeune).first()).toBeVisible();
  await expect(page.getByText("1,5 h").first()).toBeVisible();
  const alerte = page.getByRole("alert").filter({ hasText: "pas encore clôturée" });
  await expect(alerte).toContainText("1 rencontre");
  await expect(alerte).toContainText("Avant d'exporter");
  await expect(alerte).toContainText("« Annuler » si le jeune n'est pas venu");
  // La rencontre à traiter est listée : date, jeune, sénior.
  const [a0, m0] = MOIS.split("-");
  await expect(page.getByTestId("list-paie-non-cloturees")).toContainText(
    `15/${m0}/${a0} à 10h00 · ${COMPTES.jeune.firstName} ${COMPTES.jeune.lastName} chez ${COMPTES.senior.firstName} ${COMPTES.senior.lastName} · 1 h`
  );
  await verifierPasDeDebordement(page);

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: /Télécharger le CSV/ }).click(),
  ]);
  expect(download.suggestedFilename()).toBe(`heures_jeunes_${MOIS}.csv`);
  const csv = fs.readFileSync(await download.path(), "utf-8").replace(/^﻿/, "");
  const lignes = csv.split("\n");
  const senior = `${COMPTES.senior.firstName} ${COMPTES.senior.lastName}`;
  const [a, m] = MOIS.split("-");

  const nomMois = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"][Number(m) - 1];
  expect(lignes).toEqual([
    `Heures des jeunes – ${nomMois} ${a}`,
    "",
    "Jeune;Total des heures;Nombre de rencontres",
    `${jeune};"1,5";1`,
    `TOTAL;"1,5";1`,
    "",
    "Détail des rencontres",
    "Jeune;Date;Service;Sénior;Temps (h)",
    `${jeune};15/${m}/${a};Atelier de cuisine;${senior};"1,5"`,
  ]);
  expect(erreurs).toEqual([]);
});
