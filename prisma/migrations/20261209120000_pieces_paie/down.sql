-- Rollback manuel (Prisma ne supporte pas les migrations down nativement)
-- A executer avec `psql $DATABASE_URL -f down.sql`, puis supprimer la ligne
-- correspondante dans "_prisma_migrations".
-- PERTE : les lieux de naissance saisis et les déclarations « Je n'ai pas
-- cette pièce ». Les pièces déposées (JuniorDocument) ne sont pas touchées.

-- DropForeignKey
ALTER TABLE "JuniorPieceWaiver" DROP CONSTRAINT "JuniorPieceWaiver_userId_fkey";

-- DropTable (l'index unique part avec la table)
DROP TABLE "JuniorPieceWaiver";

-- AlterTable
ALTER TABLE "User" DROP COLUMN "birthPlace";
