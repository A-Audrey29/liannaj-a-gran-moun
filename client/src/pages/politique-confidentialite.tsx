import { LegalPage, LegalSection, ARediger } from "@/components/legal-page";
import { PLATFORM_NAME, ORGANIZATION_NAME, ORGANIZATION_LEGAL } from "@shared/branding";

/**
 * Politique de confidentialité — articles 12 à 14 du RGPD.
 *
 * L'inventaire des données suit prisma/schema.prisma : le mettre à jour à
 * chaque nouveau champ personnel. Durées de conservation : référentiels CNIL
 * (comptes inactifs : 2 ans) et article L123-22 du Code de commerce
 * (pièces comptables : 10 ans).
 */
export default function PolitiqueConfidentialite() {
  return (
    <LegalPage title="Politique de confidentialité" lastUpdated="4 novembre 2026">
      <LegalSection title="Responsable du traitement">
        <p>
          La {ORGANIZATION_LEGAL.fullName} ({ORGANIZATION_NAME}),{" "}
          {ORGANIZATION_LEGAL.address}, éditrice de {PLATFORM_NAME}, est
          responsable du traitement des données décrites ci-dessous.
        </p>
        <ARediger>
          Adresse e-mail à laquelle écrire pour toute question sur vos données
          (en attente du nom de domaine), et coordonnées du délégué à la
          protection des données (DPO) une fois désigné auprès de la CNIL.
        </ARediger>
      </LegalSection>

      <LegalSection title="Données collectées">
        <p>Selon votre rôle sur la plateforme, nous collectons :</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <strong>Identité et contact</strong> : nom, prénom, adresse e-mail,
            téléphone, date de naissance, mot de passe (chiffré).
          </li>
          <li>
            <strong>Localisation</strong> : adresse postale, ville, code postal —
            pour proposer des rencontres de proximité.
          </li>
          <li>
            <strong>Profil</strong> : photo, présentation, ateliers d'intérêt,
            disponibilités.
          </li>
          <li>
            <strong>Pour les jeunes</strong> : lycée, identité et e-mail du
            référent qui valide l'inscription et de la personne de confiance.
          </li>
          <li>
            <strong>Pour les aidants</strong> : lien avec le senior accompagné.
          </li>
          <li>
            <strong>Activité</strong> : rencontres, messages échangés avec votre
            binôme, appréciations après une rencontre, réponses au questionnaire
            de satisfaction, signalements, notifications.
          </li>
          <li>
            <strong>Achats</strong> : offres achetées, montants, dates, solde de
            crédits. Nous ne recevons jamais vos numéros de carte bancaire.
          </li>
        </ul>
        <p>
          Les métadonnées des photos (dont la géolocalisation) sont supprimées
          dès leur envoi.
        </p>
      </LegalSection>

      <LegalSection title="Pourquoi et sur quelle base">
        <ul className="list-disc space-y-1 pl-5">
          <li>
            Créer votre compte, proposer des binômes, organiser les rencontres,
            échanger des messages, envoyer les e-mails de service :{" "}
            <strong>exécution des conditions d'utilisation</strong>.
          </li>
          <li>
            Vendre et décompter les crédits d'ateliers :{" "}
            <strong>exécution du contrat de vente</strong>, puis{" "}
            <strong>obligation légale</strong> (comptabilité).
          </li>
          <li>
            Valider les inscriptions, protéger les mineurs et les personnes
            âgées, traiter les signalements :{" "}
            <strong>intérêt légitime</strong> de {ORGANIZATION_NAME} à garantir
            la sécurité des rencontres, et <strong>obligation légale</strong>{" "}
            pour les contenus illicites.
          </li>
          <li>
            Mesurer la satisfaction et rendre compte aux financeurs (sans nom ni
            e-mail) : <strong>intérêt légitime</strong>.
          </li>
          <li>
            Notifications sur votre téléphone : <strong>consentement</strong>,
            que vous pouvez retirer à tout moment dans votre navigateur.
          </li>
        </ul>
        <p>
          Aucune décision automatisée n'est prise à votre sujet. Les binômes
          sont proposés par l'équipe de {ORGANIZATION_NAME}.
        </p>
      </LegalSection>

      <LegalSection title="Données concernant les mineurs">
        <p>
          Les jeunes inscrits sont des lycéens, de la seconde à la terminale,
          dont certains ont moins de 15 ans. Leur inscription est validée par un
          référent de leur établissement. Leurs appréciations après une
          rencontre ne sont jamais visibles du senior. Un titulaire de
          l'autorité parentale peut à tout moment exercer les droits du jeune ou
          demander la suppression de son compte.
        </p>
        <p>
          Pour chaque jeune mineur, l'accord d'un titulaire de l'autorité
          parentale est recueilli par écrit, sur papier, avec la convention de
          stage.
        </p>
      </LegalSection>

      <LegalSection title="Qui voit vos données">
        <p>
          Vos données ne sont ni vendues ni cédées. Elles sont accessibles à
          l'équipe de {ORGANIZATION_NAME}, à votre binôme (prénom, photo,
          présentation, rencontres et messages communs) et aux encadrants
          concernés (aidant d'un senior, référent d'un jeune) dans la limite de
          leur rôle.
        </p>
        <p>Prestataires techniques :</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <strong>Render</strong> (hébergement de l'application) et{" "}
            <strong>Neon</strong> (base de données) — serveurs à Francfort
            (Allemagne). Ces sociétés sont américaines : un accès depuis les
            États-Unis reste possible, encadré par le cadre de protection des
            données UE–États-Unis (Data Privacy Framework) ou par les clauses
            contractuelles types de la Commission européenne.
          </li>
          <li>
            <strong>Brevo</strong> (France) — envoi des e-mails.
          </li>
          <li>
            <strong>Services de notification</strong> de votre navigateur
            (Google, Apple, Mozilla) — ils transmettent les notifications sans
            pouvoir en lire le contenu, qui est chiffré.
          </li>
        </ul>
        <ARediger>
          Prestataire de paiement retenu (nom et pays).
        </ARediger>
      </LegalSection>

      <LegalSection title="Durée de conservation">
        <ul className="list-disc space-y-1 pl-5">
          <li>
            Compte, profil, messages et historique des rencontres : tant que le
            compte est utilisé. Après 2 ans sans connexion, le compte est
            supprimé, après un e-mail d'avertissement.
          </li>
          <li>
            Compte dont vous demandez la suppression : supprimé par l'équipe dès
            le traitement de votre demande.
          </li>
          <li>
            Achats et paiements : 10 ans (obligation comptable).
          </li>
          <li>
            Signalements : classés sans suite, supprimés 2 mois après leur
            clôture ; suivis d'une sanction ou d'une procédure, conservés
            jusqu'à la fin de celle-ci, délais de recours compris.
          </li>
          <li>
            Réponses au questionnaire de satisfaction : 24 mois, pour établir
            les bilans demandés par nos financeurs. Seules des statistiques
            anonymes sont gardées ensuite.
          </li>
          <li>Cookie de connexion : 7 jours.</li>
        </ul>
      </LegalSection>

      <LegalSection title="Vos droits">
        <p>
          Vous pouvez accéder à vos données, les corriger, les effacer, les
          récupérer dans un format lisible, vous opposer à leur utilisation ou
          en demander la limitation. Pour un jeune mineur, ces droits peuvent
          aussi être exercés par un titulaire de l'autorité parentale. Écrivez à{" "}
          {ORGANIZATION_NAME} à l'adresse indiquée plus haut ; nous répondons
          sous un mois.
        </p>
        <p>
          Si vous estimez que vos droits ne sont pas respectés, vous pouvez
          déposer une réclamation auprès de la CNIL (cnil.fr, 3 place de
          Fontenoy, TSA 80715, 75334 Paris Cedex 07).
        </p>
      </LegalSection>

      <LegalSection title="Sécurité">
        <p>
          Les mots de passe sont chiffrés et ne sont lisibles par personne, y
          compris l'équipe technique. Les échanges avec la plateforme sont
          chiffrés, l'accès aux données est limité selon le rôle, et les photos
          ne sont visibles que par les personnes connectées.
        </p>
      </LegalSection>

      <LegalSection title="Cookies">
        <p>
          La plateforme utilise un seul cookie, nécessaire pour rester connecté,
          et garde sur votre appareil quelques préférences d'affichage. Aucun
          cookie publicitaire ni de mesure d'audience n'est utilisé : aucun
          consentement n'est donc demandé.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
