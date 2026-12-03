-- Pièces justificatives des jeunes (2026-12-03).
-- Deux tables neuves + un type enum. Aucune table existante n'est modifiée,
-- aucune donnée n'est touchée : migration sans risque sur une base avec
-- données. Retour arrière : down.sql.

-- CreateEnum
CREATE TYPE "JuniorDocumentStatus" AS ENUM ('RECEIVED', 'VERIFIED', 'REJECTED');

-- CreateTable
CREATE TABLE "JuniorDocument" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "driveFileId" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "status" "JuniorDocumentStatus" NOT NULL DEFAULT 'RECEIVED',
    "reviewedAt" TIMESTAMP(3),
    "reviewedById" TEXT,
    "rejectionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JuniorDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "JuniorDocumentFolder" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "driveFolderId" TEXT NOT NULL,
    "folderName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "JuniorDocumentFolder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "JuniorDocument_driveFileId_key" ON "JuniorDocument"("driveFileId");

-- CreateIndex
CREATE INDEX "JuniorDocument_userId_type_createdAt_idx" ON "JuniorDocument"("userId", "type", "createdAt");

-- CreateIndex
CREATE INDEX "JuniorDocument_status_idx" ON "JuniorDocument"("status");

-- CreateIndex
CREATE INDEX "JuniorDocument_reviewedById_idx" ON "JuniorDocument"("reviewedById");

-- CreateIndex
CREATE UNIQUE INDEX "JuniorDocumentFolder_userId_key" ON "JuniorDocumentFolder"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "JuniorDocumentFolder_driveFolderId_key" ON "JuniorDocumentFolder"("driveFolderId");

-- AddForeignKey
ALTER TABLE "JuniorDocument" ADD CONSTRAINT "JuniorDocument_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JuniorDocument" ADD CONSTRAINT "JuniorDocument_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "JuniorDocumentFolder" ADD CONSTRAINT "JuniorDocumentFolder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
