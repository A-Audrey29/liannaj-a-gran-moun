-- Suppression de compte (audit du 2026-12-01).
--  1. Les paiements restent 10 ans (preuve comptable) : userId devient
--     nullable (SET NULL a la suppression du compte) et l'identite de
--     l'acheteur est figee dans buyerName / buyerEmail.
--  2. Les signalements restent, anonymises : reporterId SET NULL.
--  3. Les recommandations de l'admin partent avec le compte (CASCADE).
-- Avant : supprimer un compte ayant signale, demande sa suppression ou ete
-- recommande echouait (contraintes RESTRICT) ; et un compte supprime
-- emportait ses paiements.
-- Aucune donnee existante n'est supprimee. La table "session" (hors Prisma)
-- n'est pas touchee.

-- DropForeignKey
ALTER TABLE "AdminRecommendation" DROP CONSTRAINT "AdminRecommendation_juniorId_fkey";
ALTER TABLE "AdminRecommendation" DROP CONSTRAINT "AdminRecommendation_seniorId_fkey";
ALTER TABLE "PaymentRecord" DROP CONSTRAINT "PaymentRecord_userId_fkey";
ALTER TABLE "Report" DROP CONSTRAINT "Report_reporterId_fkey";

-- AlterTable
ALTER TABLE "PaymentRecord" ADD COLUMN "buyerEmail" TEXT,
ADD COLUMN "buyerName" TEXT,
ALTER COLUMN "userId" DROP NOT NULL;
ALTER TABLE "Report" ALTER COLUMN "reporterId" DROP NOT NULL;

-- Identite des acheteurs deja enregistres
UPDATE "PaymentRecord" p
SET "buyerName" = u."firstName" || ' ' || u."lastName", "buyerEmail" = u."email"
FROM "User" u
WHERE u."id" = p."userId";

-- AddForeignKey
ALTER TABLE "AdminRecommendation" ADD CONSTRAINT "AdminRecommendation_seniorId_fkey" FOREIGN KEY ("seniorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AdminRecommendation" ADD CONSTRAINT "AdminRecommendation_juniorId_fkey" FOREIGN KEY ("juniorId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PaymentRecord" ADD CONSTRAINT "PaymentRecord_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "Report" ADD CONSTRAINT "Report_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Rollback : voir down.sql dans ce dossier.
