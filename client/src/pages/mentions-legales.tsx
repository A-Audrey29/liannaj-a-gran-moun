import { LegalPage, LegalSection, ARediger } from "@/components/legal-page";
import { PLATFORM_NAME, ORGANIZATION_NAME, ORGANIZATION_LEGAL, CONTACT_EMAIL } from "@shared/branding";

/**
 * Mentions légales — article 1-1 de la loi n° 2004-575 du 21 juin 2004 (LCEN)
 * et article 11 du règlement (UE) 2022/2065 (DSA, point de contact).
 *
 * Hébergeurs : adresses vérifiées le 2026-11-30 (render.com/terms ;
 * politique de confidentialité Databricks, maison mère de Neon). La base de
 * production est dans la région AWS us-east-1 (Virginie, États-Unis).
 */
export default function MentionsLegales() {
  return (
    <LegalPage title="Mentions légales" lastUpdated="30 novembre 2026">
      <LegalSection title="Éditeur du site">
        <p>
          La plateforme {PLATFORM_NAME} est éditée par la{" "}
          {ORGANIZATION_LEGAL.fullName} ({ORGANIZATION_NAME}),{" "}
          {ORGANIZATION_LEGAL.legalForm}.
        </p>
        <ul className="list-disc space-y-1 pl-5">
          <li>Adresse : {ORGANIZATION_LEGAL.address}</li>
          <li>SIREN : {ORGANIZATION_LEGAL.siren}</li>
          <li>Numéro RNA : {ORGANIZATION_LEGAL.rna}</li>
          <li>
            E-mail :{" "}
            <a href={`mailto:${CONTACT_EMAIL}`} className="text-primary underline">
              {CONTACT_EMAIL}
            </a>
          </li>
          {ORGANIZATION_LEGAL.phone && <li>Téléphone : {ORGANIZATION_LEGAL.phone}</li>}
        </ul>
        {!ORGANIZATION_LEGAL.phone && <ARediger>Numéro de téléphone de l'association.</ARediger>}
      </LegalSection>

      <LegalSection title="Directrice de la publication">
        <p>{ORGANIZATION_LEGAL.publicationDirector} de {ORGANIZATION_NAME}.</p>
      </LegalSection>

      <LegalSection title="Hébergement">
        <p>
          Application : Render Services, Inc., 525 Brannan Street, Suite 300,
          San Francisco, CA 94107, États-Unis — téléphone : +1 415 319 8186.
        </p>
        <p>
          Base de données : Neon, LLC (groupe Databricks, Inc.), 160 Spear
          Street, Suite 1300, San Francisco, CA 94105, États-Unis — téléphone :
          +1 866 330 0121. Serveurs situés aux États-Unis (Virginie).
        </p>
      </LegalSection>

      <LegalSection title="Propriété intellectuelle">
        <p>
          Les textes, logos et éléments graphiques de {PLATFORM_NAME}{" "}
          appartiennent à {ORGANIZATION_NAME}. Toute reproduction sans
          autorisation écrite est interdite. Les contenus publiés par les
          membres (présentation, photo, messages) restent leur propriété.
        </p>
      </LegalSection>

      <LegalSection title="Signaler un contenu illicite">
        <p>
          Tout contenu ou comportement illicite peut être signalé depuis la
          plateforme (bouton « Signaler ») ou par e-mail à {CONTACT_EMAIL}.
          Indiquez où se trouve le contenu, pourquoi il vous semble illicite, et
          vos nom et adresse e-mail. Chaque signalement est examiné par l'équipe
          de {ORGANIZATION_NAME} dans les meilleurs délais ; vous êtes informé de
          la décision prise.
        </p>
        <p>
          Ce point de contact sert aussi aux autorités et aux membres, en
          français.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
