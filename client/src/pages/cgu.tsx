import { LegalPage, LegalSection } from "@/components/legal-page";
import { PLATFORM_NAME, ORGANIZATION_NAME, ORGANIZATION_LEGAL, CONTACT_EMAIL } from "@shared/branding";
import { INACTIVITY_THRESHOLD_YEARS } from "@shared/inactivity";

/**
 * Conditions générales d'utilisation.
 *
 * Modération : articles 14, 16 et 17 du règlement (UE) 2022/2065 (DSA). Les
 * règles décrites ici doivent rester alignées sur le code : annulation d'un
 * atelier par le senior ou l'admin seulement (PATCH /api/interventions/:id/cancel),
 * suppression de compte manuelle. Statut des jeunes : salariés de FEVES en
 * CDI intermittent (confirmé le 2026-11-30).
 */
export default function CGU() {
  return (
    <LegalPage title="Conditions générales d'utilisation" lastUpdated="30 novembre 2026">
      <LegalSection title="Objet">
        <p>
          {PLATFORM_NAME} est une plateforme de la {ORGANIZATION_LEGAL.fullName}{" "}
          ({ORGANIZATION_NAME}). Elle met en relation des personnes âgées et des
          lycéens en Guadeloupe autour d'ateliers partagés. Les présentes
          conditions s'appliquent à toute personne qui crée un compte. En créant
          votre compte, vous les acceptez.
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
            <strong>Professeurs</strong> : enseignants qui suivent les jeunes de
            leur établissement.
          </li>
        </ul>
        <p>
          L'inscription est gratuite. Chaque compte est validé avant d'être
          utilisable : par son professeur pour un jeune, par la personne
          indiquée lors de l'inscription pour un senior. {ORGANIZATION_NAME} peut
          refuser une inscription incomplète, inexacte ou qui ne correspond pas
          à l'objet de la plateforme.
        </p>
        <p>
          Les jeunes qui animent les ateliers sont salariés de{" "}
          {ORGANIZATION_NAME}, en contrat à durée indéterminée intermittent. Ce
          contrat de travail est conclu en dehors de la plateforme ; pour un
          jeune mineur, il est signé avec l'autorisation d'un titulaire de
          l'autorité parentale. Les présentes conditions ne règlent que
          l'utilisation de la plateforme.
        </p>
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
          dans les locaux de {ORGANIZATION_NAME}. Le senior ou son aidant
          demande un atelier, le jeune l'accepte. Seul le senior ou l'équipe de{" "}
          {ORGANIZATION_NAME} peut annuler un atelier depuis la plateforme ; un
          aidant ou un jeune empêché prévient l'équipe.
        </p>
        <p>
          Pour la sécurité de tous : aucun échange d'argent entre membres,
          aucune demande de service hors de l'atelier prévu, et tout incident
          est signalé sans attendre à l'équipe.
        </p>
      </LegalSection>

      <LegalSection title="Signalement et modération">
        <p>
          Tout membre peut signaler un contenu ou un comportement depuis la
          plateforme ou par e-mail à {CONTACT_EMAIL}. L'équipe de{" "}
          {ORGANIZATION_NAME} examine chaque signalement et peut, selon la
          gravité : retirer un contenu, adresser un avertissement, suspendre ou
          fermer un compte. En cas de danger, {ORGANIZATION_NAME} peut alerter
          les autorités.
        </p>
        <p>
          Le membre concerné reçoit une explication de la décision et de ses
          motifs. Il peut la contester en écrivant à {CONTACT_EMAIL} ; la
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
        <p>
          Un compte resté sans connexion pendant {INACTIVITY_THRESHOLD_YEARS} ans
          est supprimé, après un e-mail d'avertissement (voir la politique de
          confidentialité).
        </p>
      </LegalSection>

      <LegalSection title="Responsabilité">
        <p>
          {ORGANIZATION_NAME} organise la mise en relation et le suivi des
          binômes. Chaque membre reste responsable des contenus qu'il publie.{" "}
          {ORGANIZATION_NAME} retire tout contenu illicite dès qu'elle en a
          connaissance. La plateforme peut être momentanément indisponible pour
          maintenance.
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
          écrivez d'abord à {CONTACT_EMAIL} pour trouver une solution amiable. À
          défaut, le litige est porté devant les tribunaux de Pointe-à-Pitre ;
          si vous êtes un consommateur, vous pouvez aussi saisir le tribunal de
          votre domicile.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
