-- Vérification de l'adresse e-mail (non bloquante) : date à laquelle la
-- personne a prouvé recevoir les e-mails à cette adresse. Colonne nullable :
-- aucune donnée existante n'est modifiée (les comptes existants verront un
-- bandeau les invitant à confirmer).

-- AlterTable
ALTER TABLE "User" ADD COLUMN "emailVerifiedAt" TIMESTAMP(3);

-- Rollback : voir down.sql dans ce dossier.
