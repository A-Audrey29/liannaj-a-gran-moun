import { LegalPage, LegalSection, ARediger } from "@/components/legal-page";
import { PLATFORM_NAME, ORGANIZATION_NAME, ORGANIZATION_LEGAL } from "@shared/branding";

/**
 * Conditions générales d'utilisation.
 *
 * Modération : articles 14, 16 et 17 du règlement (UE) 2022/2065 (DSA). Les
 * règles décrites ici doivent rester alignées sur le code (annulation par le
 * senior ou l'admin seulement, suppression de compte manuelle).
 */
export default function CGU() {
  return (
    <LegalPage title="Conditions générales d'utilisation" lastUpdated="4 novembre 2026">
      <LegalSection title="Objet">
        <p>
          {PLATFORM_NAME} est une plateforme de la {ORGANIZATION_LEGAL.fullName}{" "}
          ({ORGANIZATION_NAME}). Elle met en relation des personnes âgées et des
          lycéens en Guadeloupe autour d'ateliers partagés. Les présentes
          conditions s'appliquent à toute personne qui crée un compte.
        </p>
      </LegalSection>

      <LegalSection title="Qui peut s'inscrire">
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <strong>Seniors</strong> : personnes âgées vivant en Guadeloupe.
          </li>
          <li>
            <strong>Aidants</strong> : proches qui accompagnent un senior. Le
            compte aidant est ouvert depuis le lien de validation reçu lors de
            l'inscription du senior.
          </li>
          <li>
            <strong>Jeunes</strong> : lycéens, de la seconde à la terminale.
          </li>
          <li>
            <strong>Référents</strong> : enseignants qui suivent les jeunes de
            leur établissement.
          </li>
        </ul>
        <p>
          L'inscription est gratuite. Chaque compte est validé avant d'être
          utilisable : par un référent de l'établissement pour un jeune, par la
          personne indiquée lors de l'inscription pour un senior.{" "}
          {ORGANIZATION_NAME} peut refuser une inscription incomplète, inexacte
          ou qui ne correspond pas à l'objet de la plateforme.
        </p>
        <p>
          Pour un jeune mineur, l'accord écrit d'un titulaire de l'autorité
          parentale est recueilli sur papier avec la convention de stage.
        </p>
        <ARediger>
          Statut des jeunes pendant les ateliers (stage rémunéré : à confirmer).
        </ARediger>
      </LegalSection>

      <LegalSection title="Vos engagements">
        <p>Chaque membre s'engage à :</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>donner des informations exactes ;</li>
          <li>ne pas se faire passer pour quelqu'un d'autre ;</li>
          <li>respecter les autres membres, en ligne comme pendant les rencontres ;</li>
          <li>ne pas utiliser la plateforme à des fins commerciales ;</li>
          <li>
            ne publier aucun contenu illicite, injurieux, discriminatoire ou à
            caractère sexuel ;
          </li>
          <li>signaler tout comportement inapproprié.</li>
        </ul>
      </LegalSection>

      <LegalSection title="Les rencontres">
        <p>
          Les ateliers ont lieu au domicile du senior, dans un lieu public ou
          dans les locaux de {ORGANIZATION_NAME}. Le senior (ou son aidant)
          demande un atelier, le jeune l'accepte. Seul le senior, son aidant ou
          l'équipe de {ORGANIZATION_NAME} peut annuler un atelier ; un jeune
          empêché prévient l'équipe.
        </p>
        <p>
          Pour la sécurité de tous : aucun échange d'argent entre membres,
          aucune demande de service hors de l'atelier prévu, et tout incident
          est signalé sans attendre à l'équipe.
        </p>
        <ARediger>
          Assurance qui couvre les rencontres (assureur et garanties).
        </ARediger>
      </LegalSection>

      <LegalSection title="Signalement et modération">
        <p>
          Tout membre peut signaler un contenu ou un comportement depuis la
          plateforme. L'équipe de {ORGANIZATION_NAME} examine chaque
          signalement et peut, selon la gravité : retirer un contenu, adresser
          un avertissement, suspendre ou fermer un compte. En cas de danger,{" "}
          {ORGANIZATION_NAME} peut alerter les autorités.
        </p>
        <p>
          Le membre concerné reçoit une explication de la décision et de ses
          motifs. Il peut la contester en écrivant à {ORGANIZATION_NAME} ; la
          décision est alors réexaminée.
        </p>
      </LegalSection>

      <LegalSection title="Suppression de votre compte">
        <p>
          Vous pouvez demander la suppression de votre compte à tout moment
          depuis votre espace. La demande est traitée par l'équipe de{" "}
          {ORGANIZATION_NAME}. Vos données sont alors effacées, sauf celles que
          la loi oblige à garder (achats : 10 ans). Les crédits non utilisés
          sont traités selon les conditions générales de vente.
        </p>
      </LegalSection>

      <LegalSection title="Responsabilité">
        <p>
          {ORGANIZATION_NAME} organise la mise en relation et le suivi des
          binômes. Chaque membre reste responsable des contenus qu'il publie et
          de son comportement. {ORGANIZATION_NAME} retire tout contenu illicite
          dès qu'elle en a connaissance. La plateforme peut être
          momentanément indisponible pour maintenance.
        </p>
      </LegalSection>

      <LegalSection title="Modification des conditions">
        <p>
          En cas de changement important, les membres sont prévenus par e-mail
          au moins 15 jours avant son entrée en vigueur. Un membre qui refuse
          les nouvelles conditions peut supprimer son compte.
        </p>
      </LegalSection>

      <LegalSection title="Droit applicable et litiges">
        <p>
          Ces conditions sont soumises au droit français. En cas de difficulté,
          écrivez d'abord à {ORGANIZATION_NAME} pour trouver une solution
          amiable. À défaut, le litige est porté devant les tribunaux de
          Pointe-à-Pitre ; si vous êtes un consommateur, vous pouvez aussi
          saisir le tribunal de votre domicile.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
