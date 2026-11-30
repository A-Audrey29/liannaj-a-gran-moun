-- Rollback manuel (Prisma ne supporte pas les migrations down nativement)
-- A executer avec `psql $DATABASE_URL -f down.sql` si besoin de revenir en arriere,
-- puis supprimer la ligne correspondante dans "_prisma_migrations".
-- Perte : qui a annule chaque rencontre et le motif (les rencontres et leur
-- statut CANCELLED restent).

DROP TABLE IF EXISTS "InterventionCancellation";
