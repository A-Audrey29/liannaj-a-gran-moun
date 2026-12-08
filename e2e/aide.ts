import { expect, type Page } from "@playwright/test";
import { COMPTES, MOT_DE_PASSE, type NomCompte } from "./comptes";

/**
 * Collecte les erreurs JavaScript de la page et les erreurs console.
 * Une page qui « s'affiche » mais jette une erreur React est cassee pour
 * l'utilisateur suivant qui clique au mauvais endroit.
 */
export function surveillerErreurs(page: Page): string[] {
  const erreurs: string[] = [];
  page.on("pageerror", (err) => erreurs.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const texte = msg.text();
    // 401 attendu sur /api/auth/me pour un visiteur non connecte.
    if (/401|Failed to load resource/.test(texte)) return;
    erreurs.push(`console: ${texte}`);
  });
  return erreurs;
}

/** Connexion par le vrai formulaire, puis attente de l'espace du role. */
export async function seConnecter(page: Page, nom: NomCompte) {
  const compte = COMPTES[nom];
  await page.goto("/login");
  await page.getByTestId("input-email").fill(compte.email);
  await page.getByTestId("input-password").fill(MOT_DE_PASSE);
  await page.getByTestId("button-login").click();
  await expect(page).toHaveURL(new RegExp(`${compte.accueil}(\\?|$)`));
}

/** Aucun defilement horizontal : la page tient dans la largeur de l'ecran. */
export async function verifierPasDeDebordement(page: Page) {
  const deborde = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(deborde, "la page deborde horizontalement").toBeLessThanOrEqual(1);
}
