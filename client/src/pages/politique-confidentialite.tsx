import { LegalPage, LegalSection } from "@/components/legal-page";
import { PLATFORM_NAME, ORGANIZATION_NAME, ORGANIZATION_LEGAL, CONTACT_EMAIL } from "@shared/branding";
import { INACTIVITY_THRESHOLD_YEARS, INACTIVITY_GRACE_DAYS } from "@shared/inactivity";
import { REPORT_RETENTION_MONTHS, NPS_RETENTION_MONTHS } from "@shared/retention";

/**
 * Politique de confidentialité — articles 12 à 14 du RGPD.
 *
 * L'inventaire des données suit prisma/schema.prisma : le mettre à jour à
 * chaque nouveau champ personnel. Durées de conservation : référentiels CNIL
 * (comptes inactifs : 2 ans) et article L123-22 du Code de commerce
 * (pièces comptables : 10 ans). Signalements et NPS : purge automatique
 * (server/lib/retention.ts), durées dans shared/retention.ts.
 * Hébergement : base Neon en us-east-1 (vérifié le 2026-11-30) ; Render et
 * Neon certifiés Data Privacy Framework. Pièces des jeunes : Drive partagé
 * Google Workspace de FEVES ; Google LLC certifié DPF (« Active », données RH
 * incluses, échéance 13/09/2027 — vérifié le 2026-12-03 sur
 * dataprivacyframework.gov/participant/5780). Liste des pièces : shared/pieces.ts.
 */
export default function PolitiqueConfidentialite() {
  return (
    <LegalPage title="Politique de confidentialité" lastUpdated="9 décembre 2026">
      <LegalSection title="Responsable du traitement">
        <p>
          La {ORGANIZATION_LEGAL.fullName} ({ORGANIZATION_NAME}),{" "}
          {ORGANIZATION_LEGAL.address}, éditrice de {PLATFORM_NAME}, est
          responsable du traitement des données décrites ci-dessous.
        </p>
        <p>
          Pour toute question sur vos données, écrivez à{" "}
          <a href={`mailto:${CONTACT_EMAIL}`} className="text-primary underline">
            {CONTACT_EMAIL}
          </a>{" "}
          ou par courrier à l'adresse ci-dessus.
        </p>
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
            <strong>Pour les jeunes</strong> : lieu de naissance, lycée, identité
            et e-mail du professeur qui valide l'inscription et de la personne de
            confiance ; pièces justificatives demandées par {ORGANIZATION_NAME}{" "}
            pour l'embauche (pièce d'identité, carte Vitale ou attestation de
            droits, et pour les mineurs : autorisation parentale et pièce
            d'identité du responsable légal).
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
          dès leur envoi. Les pièces justificatives ne sont pas conservées par{" "}
          {PLATFORM_NAME} : elles sont transmises directement à l'espace de
          stockage sécurisé de {ORGANIZATION_NAME} ; {PLATFORM_NAME} garde
          seulement la trace du dépôt (type de pièce, date, vérifiée ou non), ou
          le fait qu'une pièce facultative vous manque.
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
            Préparer l'embauche des jeunes par {ORGANIZATION_NAME} (lieu de
            naissance, pièces justificatives, déclaration préalable à
            l'embauche) : <strong>mesures précontractuelles</strong> et{" "}
            <strong>obligation légale</strong> de l'employeur.
          </li>
          <li>
            Valider les inscriptions, vérifier les pièces justificatives des
            jeunes, protéger les mineurs et les personnes âgées, traiter les
            signalements :{" "}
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
          Les jeunes qui animent les ateliers sont salariés de{" "}
          {ORGANIZATION_NAME}. L'historique de leurs ateliers sert aussi à
          établir leur temps de travail et leur paie :{" "}
          <strong>exécution du contrat de travail</strong> et{" "}
          <strong>obligation légale</strong> (droit du travail et déclarations
          sociales). Les autres données liées à l'emploi (contrat, bulletins de
          paie) sont gérées par {ORGANIZATION_NAME} en dehors de la plateforme.
        </p>
        <p>
          Aucune décision automatisée n'est prise à votre sujet. Les binômes
          sont proposés par l'équipe de {ORGANIZATION_NAME}.
        </p>
      </LegalSection>

      <LegalSection title="Données concernant les mineurs">
        <p>
          Les jeunes inscrits sont des lycéens, de la seconde à la terminale,
          dont certains ont moins de 15 ans. Leur inscription est validée par
          leur professeur. Leurs appréciations après une rencontre ne sont
          jamais visibles du senior. Un titulaire de l'autorité parentale peut à
          tout moment exercer les droits du jeune ou demander la suppression de
          son compte.
        </p>
        <p>
          Pour chaque jeune mineur, l'autorisation écrite d'un titulaire de
          l'autorité parentale est recueillie, sur papier avec son contrat de
          travail ou déposée par le jeune dans son espace.
        </p>
      </LegalSection>

      <LegalSection title="Qui voit vos données">
        <p>
          Vos données ne sont ni vendues ni cédées. Elles sont accessibles à
          l'équipe de {ORGANIZATION_NAME}, à votre binôme (prénom, photo,
          présentation, rencontres et messages communs) et aux encadrants
          concernés (aidant d'un senior, professeur d'un jeune) dans la limite
          de leur rôle.
        </p>
        <p>Prestataires techniques :</p>
        <ul className="list-disc space-y-1 pl-5">
          <li>
            <strong>Render</strong> (hébergement de l'application) et{" "}
            <strong>Neon</strong> (base de données) — sociétés américaines ; la
            base de données est hébergée aux États-Unis (Virginie). Ce transfert
            hors de l'Union européenne est encadré : les deux sociétés sont
            certifiées au cadre de protection des données UE–États-Unis (Data
            Privacy Framework), reconnu par la Commission européenne, et Render
            s'engage en plus par les clauses contractuelles types de la
            Commission.
          </li>
          <li>
            <strong>Brevo</strong> (France) — envoi des e-mails.
          </li>
          <li>
            <strong>Services de notification</strong> de votre navigateur
            (Google, Apple, Mozilla) — ils transmettent les notifications sans
            pouvoir en lire le contenu, qui est chiffré.
          </li>
          <li>
            <strong>Google</strong> (Google Workspace de {ORGANIZATION_NAME}) —
            stockage des pièces justificatives des jeunes, dans un espace
            réservé à l'équipe de {ORGANIZATION_NAME}. Google LLC est certifiée
            au Data Privacy Framework.
          </li>
          <li>
            <strong>Mollie</strong> (Pays-Bas) — paiement en ligne. Vos
            coordonnées bancaires sont saisies chez Mollie, jamais chez nous.
          </li>
        </ul>
      </LegalSection>

      <LegalSection title="Durée de conservation">
        <ul className="list-disc space-y-1 pl-5">
          <li>
            Compte, profil, messages et historique des rencontres : tant que le
            compte est utilisé. Après {INACTIVITY_THRESHOLD_YEARS} ans sans
            connexion, un e-mail d'avertissement est envoyé ; sans connexion dans
            les {INACTIVITY_GRACE_DAYS} jours qui suivent, le compte est
            supprimé par l'équipe.
          </li>
          <li>
            Compte dont vous demandez la suppression : supprimé par l'équipe dès
            le traitement de votre demande.
          </li>
          <li>
            Achats et paiements : 10 ans (obligation comptable).
          </li>
          <li>
            Signalements : {REPORT_RETENTION_MONTHS} mois après leur traitement,
            puis suppression automatique. Cette durée permet de repérer un
            comportement qui se répète envers des mineurs ou des personnes
            âgées.
          </li>
          <li>
            Réponses au questionnaire de satisfaction : {NPS_RETENTION_MONTHS}{" "}
            mois, pour établir les bilans demandés par nos financeurs, puis
            suppression automatique. Seules les statistiques déjà calculées, sans
            nom, sont gardées ensuite.
          </li>
          <li>
            Pièces justificatives des jeunes : jusqu'à leur vérification. Une
            fois la pièce vérifiée, l'équipe de {ORGANIZATION_NAME} l'efface de
            son espace de stockage ; seul le dossier du salarié, tenu par le
            service paie, garde ce que la loi impose à l'employeur. À la
            suppression du compte, ce qui reste est effacé aussi.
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
          {CONTACT_EMAIL} ; nous répondons sous un mois.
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
