-- Rollback manuel (Prisma ne supporte pas les migrations down nativement)
-- A executer avec `psql $DATABASE_URL -f down.sql`, puis supprimer la ligne
-- correspondante dans "_prisma_migrations".
-- PERTE : la trace des dépôts (statuts, vérifications) et le lien vers les
-- dossiers Drive. Les fichiers eux-mêmes restent dans le Drive.
-- Les index partent avec leurs tables (DROP TABLE).

-- DropForeignKey
ALTER TABLE "JuniorDocument" DROP CONSTRAINT "JuniorDocument_userId_fkey";

-- DropForeignKey
ALTER TABLE "JuniorDocument" DROP CONSTRAINT "JuniorDocument_reviewedById_fkey";

-- DropForeignKey
ALTER TABLE "JuniorDocumentFolder" DROP CONSTRAINT "JuniorDocumentFolder_userId_fkey";

-- DropTable
DROP TABLE "JuniorDocument";

-- DropTable
DROP TABLE "JuniorDocumentFolder";

-- DropEnum
DROP TYPE "JuniorDocumentStatus";
