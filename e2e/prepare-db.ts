/**
 * Prepare la base des tests navigateur, juste avant le demarrage du serveur
 * (lance par la commande webServer de playwright.config.ts).
 *
 * 1. Garde-fou : base LOCALE dont le nom finit par "_test", sinon refus —
 *    ce script efface toutes les donnees.
 * 2. Cree la base si elle n'existe pas, applique les migrations.
 * 3. Vide tout et cree un jeu minimal : un compte par role, une relation
 *    ACTIVE senior/jeune, des credits, un lien prof/eleve.
 */
import { execSync } from "child_process";
import pg from "pg";
import bcrypt from "bcryptjs";
import { COMPTES, E2E_DATABASE_URL, E2E_SESSION_SECRET, MOT_DE_PASSE, RELATION_ID } from "./comptes";

function assertBaseSure(url: string) {
  const host = url.match(/@([^/:]+)/)?.[1] ?? "";
  const dbName = url.split("/").pop()?.split("?")[0] ?? "";
  if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) {
    throw new Error(`[E2E] Base non locale (${host}) — refus. Ce script efface toutes les donnees.`);
  }
  if (!dbName.endsWith("_test")) {
    throw new Error(`[E2E] La base "${dbName}" ne finit pas par "_test" — refus.`);
  }
  return dbName;
}

async function creerBaseSiAbsente(dbName: string) {
  const admin = new pg.Client({ connectionString: E2E_DATABASE_URL.replace(/\/[^/?]+(\?|$)/, "/postgres$1") });
  await admin.connect();
  const { rowCount } = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
  if (!rowCount) await admin.query(`CREATE DATABASE "${dbName}"`);
  await admin.end();
}

async function main() {
  const dbName = assertBaseSure(E2E_DATABASE_URL);
  await creerBaseSiAbsente(dbName);

  execSync("npx prisma migrate deploy", {
    stdio: "ignore",
    env: { ...process.env, DATABASE_URL: E2E_DATABASE_URL },
  });

  // Importe apres avoir pose l'environnement : server/env.ts le valide au chargement.
  process.env.DATABASE_URL = E2E_DATABASE_URL;
  process.env.SESSION_SECRET = E2E_SESSION_SECRET;
  const { prisma } = await import("../server/prisma");

  const tables = await prisma.$queryRawUnsafe<{ tablename: string }[]>(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`
  );
  await prisma.$executeRawUnsafe(
    `TRUNCATE TABLE ${tables.map((t) => `"${t.tablename}"`).join(", ")} RESTART IDENTITY CASCADE`
  );

  const password = await bcrypt.hash(MOT_DE_PASSE, 10);
  const creer = (c: (typeof COMPTES)[keyof typeof COMPTES], extra: Record<string, unknown> = {}) =>
    prisma.user.create({
      data: {
        email: c.email,
        password,
        firstName: c.firstName,
        lastName: c.lastName,
        role: c.role,
        status: "ACTIVE",
        city: "Les Abymes",
        emailVerifiedAt: new Date(),
        ...extra,
      },
    });

  await creer(COMPTES.admin);
  const senior = await creer(COMPTES.senior, { birthDate: new Date("1948-02-10") });
  await creer(COMPTES.aidant, { linkedSeniorId: senior.id });
  const jeune = await creer(COMPTES.jeune, { birthDate: new Date("2005-09-01"), bio: "J'aime le jardinage." });
  const prof = await creer(COMPTES.prof);

  await prisma.relation.create({
    data: { id: RELATION_ID, seniorId: senior.id, juniorId: jeune.id, status: "ACTIVE" },
  });
  await prisma.teacherStudent.create({ data: { teacherId: prof.id, studentId: jeune.id } });
  await prisma.creditLedger.create({
    data: { seniorId: senior.id, type: "PURCHASE", amount: 5, reason: "Credits E2E" },
  });

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
