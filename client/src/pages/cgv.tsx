import { LegalPage, LegalSection, ARediger } from "@/components/legal-page";
import { PLATFORM_NAME, ORGANIZATION_NAME, ORGANIZATION_LEGAL, CONTACT_EMAIL, CONSUMER_MEDIATOR } from "@shared/branding";
import { CREDIT_OFFERS } from "@shared/credit-offers";
import { FREE_FIRST_MEETING_MAX_MINUTES } from "@shared/credits";

/**
 * Conditions générales de vente : achat de crédits d'ateliers.
 *
 * Rétractation : FEVES accorde 14 jours sur les crédits non utilisés
 * (articles L221-18 et suivants du Code de la consommation), même si
 * l'exception L221-28 12° (loisirs à date déterminée) aurait pu être discutée.
 * Depuis le 19/06/2026 (art. D221-5, décret n° 2026-3), un bouton en ligne
 * « Renoncer au contrat ici » est obligatoire : client/src/components/
 * withdrawal-section.tsx. Calcul du remboursement (L221-25) et délai
 * (L221-19) : shared/withdrawal.ts — ce texte doit rester aligné dessus.
 * Les règles décrites ici doivent rester alignées sur le code : crédit
 * décompté quand l'atelier a eu lieu, annulation possible tant qu'il n'a pas
 * eu lieu.
 */
// Worked example of the pro-rata refund, built from the real offers.
const example = CREDIT_OFFERS.find((o) => o.credits > 2);
const fmt = (n: number) => (Math.round(n * 100) / 100).toString().replace(".", ",");
const exampleUnit = example ? fmt(example.priceEuros / example.credits) : "";
const exampleRefund = example ? fmt(((example.credits - 2) * example.priceEuros) / example.credits) : "";

export default function CGV() {
  return (
    <LegalPage title="Conditions générales de vente" lastUpdated="30 novembre 2026">
      <LegalSection title="Vendeur et objet">
        <p>
          Les crédits d'ateliers de {PLATFORM_NAME} sont vendus par la{" "}
          {ORGANIZATION_LEGAL.fullName} ({ORGANIZATION_NAME}),{" "}
          {ORGANIZATION_LEGAL.legalForm}, {ORGANIZATION_LEGAL.address}, SIREN{" "}
          {ORGANIZATION_LEGAL.siren}. Seuls les seniors et leurs aidants
          achètent des crédits ; la plateforme reste gratuite pour les jeunes.
        </p>
      </LegalSection>

      <LegalSection title="Offres et prix">
        <p>Un crédit donne droit à un atelier. Offres actuelles :</p>
        <ul className="list-disc space-y-1 pl-5">
          {CREDIT_OFFERS.map((offer) => (
            <li key={offer.id}>
              {offer.name} — {offer.label} : {offer.priceEuros} €
            </li>
          ))}
        </ul>
        <p>
          Les prix sont indiqués en euros, toutes taxes comprises : c'est le
          montant total que vous payez, sans frais supplémentaires. Le prix
          applicable est celui affiché au moment de la commande.
        </p>
      </LegalSection>

      <LegalSection title="Commande et paiement">
        <p>
          Vous choisissez une offre sur la page « Forfaits », puis vous payez en
          ligne sur la page sécurisée de notre prestataire de paiement, Mollie
          B.V. (Pays-Bas). Avant de payer, vous cochez la case qui demande à
          pouvoir utiliser vos crédits tout de suite (voir « Droit de
          rétractation »), puis vous confirmez le paiement sur la page de Mollie.
          En payant, vous acceptez les présentes conditions. La commande est définitive dès que le paiement est accepté :
          les crédits apparaissent alors sur votre compte et un récapitulatif
          vous est envoyé par e-mail. {ORGANIZATION_NAME} ne reçoit jamais vos
          numéros de carte.
        </p>
        <p>
          Un paiement peut aussi être enregistré par l'équipe de{" "}
          {ORGANIZATION_NAME} pour un règlement effectué hors ligne ; les crédits
          sont alors ajoutés à réception.
        </p>
      </LegalSection>

      <LegalSection title="Utilisation des crédits">
        <p>
          Un crédit correspond à un atelier d'une heure. Il est décompté
          seulement quand l'atelier a eu lieu, pas quand il est demandé. La
          première rencontre avec chaque nouveau jeune est offerte : elle dure{" "}
          {FREE_FIRST_MEETING_MAX_MINUTES} minutes. Les crédits n'ont pas de date d'expiration. Ils sont
          personnels : ils ne peuvent être ni revendus ni transférés à un autre
          compte.
        </p>
      </LegalSection>

      <LegalSection title="Annulation d'un atelier">
        <p>
          Le senior peut annuler un atelier depuis son espace tant qu'il n'a pas
          eu lieu ; un aidant demande l'annulation à l'équipe. Aucun crédit n'est
          alors décompté. Il en va de même si l'atelier est annulé par{" "}
          {ORGANIZATION_NAME}.
        </p>
      </LegalSection>

      <LegalSection title="Droit de rétractation">
        <p>
          Vous disposez de 14 jours pour renoncer à un achat fait en ligne, sans
          avoir à vous justifier. Le délai commence le lendemain de l'achat ;
          s'il se termine un samedi, un dimanche ou un jour férié, il est
          prolongé jusqu'au jour ouvré suivant.
        </p>
        <p>
          Avant de payer, vous demandez expressément à pouvoir utiliser vos
          crédits tout de suite, sans attendre la fin de ce délai (case à cocher
          sur la page « Forfaits »). Si vous renoncez ensuite à votre achat, les
          ateliers déjà réalisés restent dus, au prix de votre forfait
          {example && (
            <>
              {" "}: par exemple, pour un pack de {example.credits} ateliers à{" "}
              {example.priceEuros} € dont 2 ont été réalisés,{" "}
              {example.credits - 2} × {exampleUnit} € = {exampleRefund} € vous sont
              remboursés
            </>
          )}
          . Les ateliers prévus mais pas encore réalisés sont remboursés.
        </p>
        <p>
          Pour renoncer, utilisez le bouton « Renoncer au contrat ici » de la
          page « Mes achats », indiquez vos nom, prénom et adresse e-mail, puis
          cliquez sur « Confirmer la rétractation » : un accusé de réception
          daté vous est envoyé par e-mail. Vous pouvez aussi nous envoyer le
          formulaire ci-dessous, ou toute déclaration claire, à {CONTACT_EMAIL}{" "}
          ou par courrier à l'adresse ci-dessous.
        </p>
        <p className="rounded-md border p-3 italic">
          À l'attention de {ORGANIZATION_NAME}, {ORGANIZATION_LEGAL.address} :
          je vous notifie par la présente ma rétractation du contrat portant sur
          la prestation de services ci-dessous. Commandé le : … Nom du
          consommateur : … Adresse du consommateur : … Signature du
          consommateur (uniquement en cas d'envoi sur papier) : … Date : …
        </p>
        <p>
          Nous vous remboursons dans les 14 jours suivant votre rétractation, par
          le même moyen de paiement que celui utilisé pour l'achat. Les achats
          enregistrés par l'équipe pour un règlement hors ligne se rétractent en
          écrivant à {CONTACT_EMAIL}.
        </p>
      </LegalSection>

      <LegalSection title="Crédits non utilisés">
        <p>
          Passé le délai de rétractation de 14 jours, les crédits ne sont plus
          remboursables. Ils restent utilisables sans limite de durée tant que
          votre compte existe. Avant de demander la suppression de votre
          compte, pensez à utiliser vos crédits : ils seront perdus.
        </p>
      </LegalSection>

      <LegalSection title="Réclamations et médiation">
        <p>
          Pour toute réclamation, écrivez à {CONTACT_EMAIL}. Si aucune solution
          n'est trouvée, vous pouvez saisir gratuitement le médiateur de la
          consommation ci-dessous.
        </p>
        {CONSUMER_MEDIATOR ? (
          <p>
            {CONSUMER_MEDIATOR.name}, {CONSUMER_MEDIATOR.address} —{" "}
            <a href={CONSUMER_MEDIATOR.website} className="text-primary underline" target="_blank" rel="noreferrer">
              {CONSUMER_MEDIATOR.website}
            </a>
          </p>
        ) : (
          <ARediger>
            Nom, adresse et site du médiateur de la consommation (organisme
            référencé par la CECMC avec lequel {ORGANIZATION_NAME} a signé une
            convention).
          </ARediger>
        )}
      </LegalSection>

      <LegalSection title="Droit applicable">
        <p>
          Ces conditions sont soumises au droit français. À défaut d'accord
          amiable ou de médiation, le litige est porté devant les tribunaux de
          Pointe-à-Pitre ; en tant que consommateur, vous pouvez aussi saisir le
          tribunal de votre domicile.
        </p>
      </LegalSection>
    </LegalPage>
  );
}
