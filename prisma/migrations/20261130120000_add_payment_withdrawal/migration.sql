-- Right of withdrawal on credit purchases (Code de la consommation L221-21,
-- L221-25, D221-5). Nullable columns only: existing rows are untouched.
ALTER TABLE "PaymentRecord" ADD COLUMN "earlyStartRequestedAt" TIMESTAMP(3);
ALTER TABLE "PaymentRecord" ADD COLUMN "withdrawnAt" TIMESTAMP(3);
ALTER TABLE "PaymentRecord" ADD COLUMN "withdrawalName" TEXT;
ALTER TABLE "PaymentRecord" ADD COLUMN "withdrawalEmail" TEXT;
ALTER TABLE "PaymentRecord" ADD COLUMN "withdrawalCreditsRemoved" INTEGER;
ALTER TABLE "PaymentRecord" ADD COLUMN "withdrawalRefundEuros" DOUBLE PRECISION;
