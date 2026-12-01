-- Rollback manuel (Prisma ne supporte pas les migrations down nativement)
-- A executer avec `psql $DATABASE_URL -f down.sql`, puis supprimer la ligne
-- correspondante dans "_prisma_migrations".
-- ATTENTION : echoue si des paiements ou signalements n'ont plus d'auteur
-- (compte supprime entre-temps). Ils doivent alors etre traites a la main
-- avant le retour arriere (NOT NULL). Perte : buyerName / buyerEmail.

ALTER TABLE "AdminRecommendation" DROP CONSTRAINT "AdminRecommendation_juniorId_fkey";
ALTER TABLE "AdminRecommendation" DROP CONSTRAINT "AdminRecommendation_seniorId_fkey";
ALTER TABLE "PaymentRecord" DROP CONSTRAINT "PaymentRecord_userId_fkey";
ALTER TABLE "Report" DROP CONSTRAINT "Report_reporterId_fkey";

ALTER TABLE "PaymentRecord" DROP COLUMN "buyerEmail", DROP COLUMN "buyerName", ALTER COLUMN "userId" SET NOT NULL;
ALTER TABLE "Report" ALTER COLUMN "reporterId" SET NOT NULL;

ALTER TABLE "AdminRecommendation" ADD CONSTRAINT "AdminRecommendation_seniorId_fkey" FOREIGN KEY ("seniorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AdminRecommendation" ADD CONSTRAINT "AdminRecommendation_juniorId_fkey" FOREIGN KEY ("juniorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PaymentRecord" ADD CONSTRAINT "PaymentRecord_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Report" ADD CONSTRAINT "Report_reporterId_fkey" FOREIGN KEY ("reporterId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
