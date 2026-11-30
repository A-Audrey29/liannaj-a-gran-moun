-- Trace des annulations de rencontre : qui (sénior, aidant, admin, ou le jeune
-- quand il refuse), quand et pourquoi. Nouvelle table : aucune donnée
-- existante n'est modifiée. Le motif du jeune est réservé à l'admin et au
-- professeur, d'où une table à part plutôt qu'une colonne d'Intervention.

-- CreateTable
CREATE TABLE "InterventionCancellation" (
    "id" TEXT NOT NULL,
    "interventionId" TEXT NOT NULL,
    "cancelledById" TEXT,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InterventionCancellation_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "InterventionCancellation_interventionId_key" ON "InterventionCancellation"("interventionId");

-- AddForeignKey
ALTER TABLE "InterventionCancellation" ADD CONSTRAINT "InterventionCancellation_interventionId_fkey" FOREIGN KEY ("interventionId") REFERENCES "Intervention"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InterventionCancellation" ADD CONSTRAINT "InterventionCancellation_cancelledById_fkey" FOREIGN KEY ("cancelledById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Rollback : voir down.sql dans ce dossier.
