-- Rollback manuel (Prisma ne supporte pas les migrations down nativement)
-- A executer avec `psql $DATABASE_URL -f down.sql` si besoin de revenir en arriere.
ALTER TABLE "PaymentRecord" DROP COLUMN "withdrawalRefundEuros";
ALTER TABLE "PaymentRecord" DROP COLUMN "withdrawalCreditsRemoved";
ALTER TABLE "PaymentRecord" DROP COLUMN "withdrawalEmail";
ALTER TABLE "PaymentRecord" DROP COLUMN "withdrawalName";
ALTER TABLE "PaymentRecord" DROP COLUMN "withdrawnAt";
ALTER TABLE "PaymentRecord" DROP COLUMN "earlyStartRequestedAt";
