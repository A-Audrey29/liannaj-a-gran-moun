import { Mail } from "lucide-react";
import { CONTACT_EMAIL } from "@shared/branding";

/**
 * Bouton « Nous contacter » fixé en bas à droite de l'écran, sur les pages où
 * quelqu'un peut rester bloqué seul (formulaires d'inscription, dépôt des
 * pièces). Ouvre un e-mail à l'association : ces pages sont aussi vues sans
 * compte, donc pas de messagerie interne.
 *
 * La page qui l'affiche garde une marge en bas (pb-24) pour que le bouton ne
 * cache jamais son dernier élément.
 */
export function ContactButton() {
  return (
    <a
      href={`mailto:${CONTACT_EMAIL}`}
      className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-4 z-40 inline-flex min-h-11 items-center gap-2 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-lg hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 print:hidden"
      aria-label={`Nous contacter par e-mail : ${CONTACT_EMAIL}`}
      data-testid="button-contact"
    >
      <Mail className="h-4 w-4" aria-hidden="true" />
      Nous contacter
    </a>
  );
}
