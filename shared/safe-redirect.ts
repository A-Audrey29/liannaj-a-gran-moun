/**
 * Page où renvoyer après la connexion (`/login?next=...`), quand quelqu'un
 * arrive par le lien d'un e-mail sans être connecté.
 *
 * Seulement un chemin de CE site : jamais une adresse complète ni « //site »
 * (que le navigateur lit comme un autre site), sinon un lien piégé pourrait
 * envoyer la personne, juste après sa connexion, sur une fausse page.
 */
export function safeNextPath(raw: string | null | undefined): string | null {
  if (!raw || raw.length > 500) return null;
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return null;
  // Caractères de contrôle (ex. tabulation, que les navigateurs ignorent dans « /\t/site »).
  if (/[\u0000-\u001f\u007f\\]/.test(raw)) return null;
  if (raw === "/login" || raw.startsWith("/login?")) return null;
  return raw;
}
