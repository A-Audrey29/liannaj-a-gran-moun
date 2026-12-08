/**
 * Tests en vrai navigateur (Chromium), lances par `npm run test:e2e`.
 *
 * Le serveur de dev est demarre sur un port dedie (5055) avec une base
 * locale dediee (lyannaj_e2e_test), preparee a chaque lancement par
 * e2e/prepare-db.ts. Les variables sont passees explicitement : dotenv ne
 * remplace pas une variable deja definie, donc un .env pointant sur Neon
 * n'est jamais utilise ici.
 */
import { defineConfig, devices } from "@playwright/test";
import { E2E_BASE_URL, E2E_DATABASE_URL, E2E_PORT, E2E_SESSION_SECRET } from "./e2e/comptes";

export default defineConfig({
  testDir: "./e2e",
  // Les tests partagent une base : en serie, comme la suite Vitest.
  workers: 1,
  fullyParallel: false,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  reporter: [["list"]],
  use: {
    baseURL: E2E_BASE_URL,
    locale: "fr-FR",
    timezoneId: "America/Guadeloupe",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "ordinateur", use: { ...devices["Desktop Chrome"] } },
    // Mobile : la plupart des seniors et des jeunes utilisent un telephone.
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    command: "npx tsx e2e/prepare-db.ts && npx tsx server/index.ts",
    url: `${E2E_BASE_URL}/api/health`,
    timeout: 120_000,
    reuseExistingServer: false,
    env: {
      NODE_ENV: "development",
      PORT: String(E2E_PORT),
      DATABASE_URL: E2E_DATABASE_URL,
      SESSION_SECRET: E2E_SESSION_SECRET,
      BASE_URL: E2E_BASE_URL,
      // Aucun .env lu (fichier inexistant) : meme lance depuis le dossier
      // principal, ni la base Neon ni les cles Brevo/Mollie/Drive ne sont
      // chargees. Pas d'e-mail, de push, de paiement ni de Drive.
      DOTENV_CONFIG_PATH: "e2e/aucun-fichier.env",
    },
  },
});
