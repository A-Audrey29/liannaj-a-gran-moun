/**
 * Connexion de chaque role par le vrai formulaire, puis deux parcours
 * complets : messagerie senior -> jeune, et cloisonnement (un compte ne
 * voit pas l'espace d'un autre role).
 */
import { test, expect } from "@playwright/test";
import { COMPTES, RELATION_ID, type NomCompte } from "./comptes";
import { seConnecter, surveillerErreurs, verifierPasDeDebordement } from "./aide";

const ROLES = Object.keys(COMPTES) as NomCompte[];

for (const nom of ROLES) {
  test(`connexion ${nom} : arrive dans son espace, sans erreur`, async ({ page }) => {
    const erreurs = surveillerErreurs(page);

    await seConnecter(page, nom);

    await page.waitForLoadState("networkidle");
    await expect(page.getByText(COMPTES[nom].firstName).first()).toBeVisible();
    await verifierPasDeDebordement(page);
    expect(erreurs).toEqual([]);
  });
}

test("mauvais mot de passe : message d'erreur, reste sur la connexion", async ({ page }) => {
  await page.goto("/login");
  await page.getByTestId("input-email").fill(COMPTES.senior.email);
  await page.getByTestId("input-password").fill("MauvaisMotDePasse1!");
  await page.getByTestId("button-login").click();

  await expect(page.getByText(/incorrect|invalide/i).first()).toBeVisible();
  await expect(page).toHaveURL(/\/login/);
});

test("un senior qui tape /admin n'obtient pas l'espace admin", async ({ page }) => {
  await seConnecter(page, "senior");
  await page.goto("/admin");
  await page.waitForLoadState("networkidle");
  // Aucun onglet de l'administration ne s'affiche.
  await expect(page.getByRole("tab", { name: /utilisateurs/i })).toHaveCount(0);
  await expect(page.getByText(/Signalements/)).toHaveCount(0);
});

test("messagerie : le senior ecrit, le jeune lit le message", async ({ browser }) => {
  const texte = `Bonjour Lucas, a samedi ! ${Date.now()}`;

  const contexteSenior = await browser.newContext();
  const senior = await contexteSenior.newPage();
  await seConnecter(senior, "senior");
  await senior.goto(`/relations/${RELATION_ID}`);
  await senior.getByTestId("button-send-message-detail").click();
  await expect(senior.getByTestId("chat-view")).toBeVisible();
  await senior.getByTestId("input-message").fill(texte);
  await senior.getByTestId("button-send-message").click();
  await expect(senior.getByText(texte)).toBeVisible();
  await contexteSenior.close();

  const contexteJeune = await browser.newContext();
  const jeune = await contexteJeune.newPage();
  await seConnecter(jeune, "jeune");
  await jeune.goto(`/mon-espace?tab=messages&relation=${RELATION_ID}`);
  await expect(jeune.getByText(texte)).toBeVisible();
  await contexteJeune.close();
});

test("le professeur voit la fiche de son eleve", async ({ page }) => {
  const erreurs = surveillerErreurs(page);
  await seConnecter(page, "prof");

  await expect(page.getByText(COMPTES.jeune.firstName).first()).toBeVisible();
  expect(erreurs).toEqual([]);
});

test("deconnexion : l'espace n'est plus accessible", async ({ page }) => {
  await seConnecter(page, "senior");
  const res = await page.request.post("/api/auth/logout");
  expect(res.ok()).toBe(true);
  await page.goto("/mon-espace");
  await expect(page).toHaveURL(/\/login/);
});
