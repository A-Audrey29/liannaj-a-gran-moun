/**
 * Source unique des noms affichés.
 *
 * Deux entités distinctes, à ne pas confondre :
 *   - Lyannaj : la plateforme (le logiciel). C'est elle qui s'adresse à
 *     l'utilisateur — interface, objets d'e-mail, notifications.
 *   - FEVES : l'association qui porte la plateforme. Elle apparaît en
 *     attribution (pied de page des e-mails, mentions légales), pas comme
 *     émetteur des messages.
 *
 * Toujours importer depuis ce fichier plutôt que d'écrire le nom en dur : le
 * premier renommage a laissé "FEVES" dans une trentaine d'e-mails parce que la
 * chaîne était dupliquée partout.
 */

/** Nom de la plateforme. À utiliser par défaut dans tout texte utilisateur. */
export const PLATFORM_NAME = "Lyannaj";

/** Devise créole de la plateforme. */
export const PLATFORM_TAGLINE = "lyannaj a gran moun";

/** Nom de la plateforme avec sa devise. En-têtes, page d'accueil. */
export const PLATFORM_FULL_NAME = `${PLATFORM_NAME} - ${PLATFORM_TAGLINE}`;

/** Association porteuse du projet. Attribution uniquement. */
export const ORGANIZATION_NAME = "FEVES";

/** Domaine Google Workspace de l'association (Drive des pièces des jeunes). */
export const ORGANIZATION_GOOGLE_DOMAIN = "feves971.fr";

/**
 * Identité légale de l'association, affichée dans les pages légales.
 * Source : avis de situation SIRENE (Insee) du 21/10/2026.
 */
export const ORGANIZATION_LEGAL = {
  fullName:
    "Fédération des Espaces de Vie et Centres Sociaux de Guadeloupe et Saint-Martin",
  legalForm: "association déclarée régie par la loi du 1er juillet 1901",
  siren: "921 972 592",
  rna: "W9G2016351",
  // Établissement SIRET 921 972 592 00023 (avis SIRENE, confirmé le 2026-11-05).
  address: "28 rue Léon Blum, 97111 Morne-à-l'Eau, Guadeloupe",
  publicationDirector: "Françoise Gace, présidente",
  /**
   * Téléphone de l'association, obligatoire dans les mentions légales (LCEN,
   * art. 1-1 III). Ligne de l'association, jamais un numéro personnel.
   * null = pas encore fourni : la page affiche un encadré « À compléter ».
   */
  phone: null as string | null,
};

/**
 * Médiateur de la consommation (Code de la consommation L612-1), obligatoire
 * avant toute vente en ligne réelle. null = pas encore de convention signée :
 * les CGV affichent un encadré « À compléter ».
 */
export const CONSUMER_MEDIATOR: { name: string; address: string; website: string } | null = null;

/** Ligne d'attribution, pour les pieds de page d'e-mail. */
export const PLATFORM_ATTRIBUTION = `${PLATFORM_NAME} est une plateforme de l'association ${ORGANIZATION_NAME}.`;

/**
 * Adresse de contact affichée au public (pied de page, page d'accueil).
 * Adresse réelle de l'association (domaine lyannaj971.fr).
 */
export const CONTACT_EMAIL = "contact@lyannaj971.fr";
