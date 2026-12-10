-- Pièces demandées par la paie de FEVES (2026-12-09).
-- Une colonne facultative sur "User" (lieu de naissance, vide pour les comptes
-- existants) et une table neuve. Aucune donnée existante n'est modifiée :
-- migration sans risque sur une base avec données. Retour arrière : down.sql.

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "birthPlace" TEXT;

-- CreateTable
CREATE TABLE "JuniorPieceWaiver" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JuniorPieceWaiver_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "JuniorPieceWaiver_userId_type_key" ON "JuniorPieceWaiver"("userId", "type");

-- AddForeignKey
ALTER TABLE "JuniorPieceWaiver" ADD CONSTRAINT "JuniorPieceWaiver_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
