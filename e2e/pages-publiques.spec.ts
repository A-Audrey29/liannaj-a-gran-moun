/**
 * Pages accessibles sans compte : elles s'affichent, ont un titre, ne
 * jettent pas d'erreur JavaScript et ne debordent pas sur mobile.
 */
import { test, expect } from "@playwright/test";
import { surveillerErreurs, verifierPasDeDebordement } from "./aide";

const PAGES = [
  "/",
  "/login",
  "/register",
  "/mot-de-passe-oublie",
  "/forfaits",
  "/cgu",
  "/cgv",
  "/mentions-legales",
  "/politique-confidentialite",
];

for (const chemin of PAGES) {
  test(`page publique ${chemin}`, async ({ page }) => {
    const erreurs = surveillerErreurs(page);

    const reponse = await page.goto(chemin);

    expect(reponse?.status()).toBeLessThan(400);
    await expect(page.locator("h1").first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    await verifierPasDeDebordement(page);
    expect(erreurs).toEqual([]);
  });
}

test("une adresse inconnue affiche la page introuvable", async ({ page }) => {
  await page.goto("/cette-page-n-existe-pas");
  await expect(page.getByText(/introuvable|404/i).first()).toBeVisible();
});

for (const chemin of ["/mon-espace", "/admin", "/espace-professeur", "/espace-referent", "/notifications"]) {
  test(`${chemin} sans connexion renvoie vers la connexion`, async ({ page }) => {
    await page.goto(chemin);
    await expect(page).toHaveURL(/\/login/);
  });
}
