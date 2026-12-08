/**
 * Comptes et donnees de la base E2E, partages entre la preparation
 * (prepare-db.ts) et les tests (*.spec.ts).
 */
export const E2E_PORT = 5055;
export const E2E_BASE_URL = `http://127.0.0.1:${E2E_PORT}`;

// 127.0.0.1 et non "localhost" : sur macOS, "localhost" resout d'abord en
// ::1 et le serveur Node peut se figer en attendant Postgres.
export const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ??
  `postgresql://${process.env.USER}@127.0.0.1:5432/lyannaj_e2e_test`;

export const E2E_SESSION_SECRET = "secret-e2e-uniquement-au-moins-32-caracteres-pour-la-validation";

export const MOT_DE_PASSE = "MotDePasseE2E123!";

export const COMPTES = {
  admin: { email: "admin@e2e.local", role: "ADMIN", firstName: "Ada", lastName: "Admin", accueil: "/admin" },
  senior: { email: "senior@e2e.local", role: "SENIOR", firstName: "Marie", lastName: "Bernard", accueil: "/mon-espace" },
  aidant: { email: "aidant@e2e.local", role: "REFERENT_SENIOR", firstName: "Monique", lastName: "Dupont", accueil: "/espace-referent" },
  jeune: { email: "jeune@e2e.local", role: "JUNIOR", firstName: "Lucas", lastName: "Deshayes", accueil: "/mon-espace" },
  prof: { email: "prof@e2e.local", role: "TEACHER", firstName: "Paul", lastName: "Prof", accueil: "/espace-professeur" },
} as const;

export type NomCompte = keyof typeof COMPTES;

/** Id fixe de la relation ACTIVE senior/jeune creee par prepare-db. */
export const RELATION_ID = "e2e-relation-active";
