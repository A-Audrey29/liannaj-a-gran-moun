import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CONTACT_EMAIL, ORGANIZATION_LEGAL, ORGANIZATION_NAME, PLATFORM_NAME } from "@shared/branding";

/**
 * Modèle d'autorisation parentale de travail d'un mineur, à imprimer (ou à
 * enregistrer en PDF), remplir à la main, signer, puis déposer dans « Mes
 * pièces ». Page publique : un parent peut l'ouvrir sans compte.
 *
 * Base : l'employeur d'un mineur non émancipé de 16 ou 17 ans doit avoir
 * l'accord écrit de son représentant légal ; le Code du travail n'impose pas
 * de forme. Limites de temps de travail : C. trav. L3162-1 à L3162-3 et
 * L3164-1 à L3164-5, cités par Service-public F2216 ; nuit 22 h - 6 h pour
 * les 16-17 ans (préfecture du Vaucluse, Legisocial, article non relu).
 * Texte rédigé le 2026-12-09, à faire valider par la RH de FEVES.
 */

/** Ligne à remplir à la main. */
function Blank({ label, wide = false }: { label: string; wide?: boolean }) {
  return (
    <div className={`flex items-end gap-2 ${wide ? "col-span-2" : ""}`}>
      <span className="shrink-0">{label} :</span>
      <span className="flex-1 border-b border-dotted border-foreground/60 min-h-[1.75rem]" aria-hidden="true" />
    </div>
  );
}

function Tick({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-2 mr-6">
      <span className="inline-block h-4 w-4 border border-foreground" aria-hidden="true" />
      {label}
    </span>
  );
}

export default function AutorisationParentale() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-8 print:p-0 print:max-w-none text-base leading-relaxed">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-md bg-muted p-4 print:hidden">
        <p className="text-sm">
          Imprimez ce modèle (ou enregistrez-le en PDF), faites-le remplir et signer par le responsable légal, puis
          déposez une photo ou un scan dans « Mes pièces ».
        </p>
        <Button type="button" className="min-h-11" onClick={() => window.print()} data-testid="button-print-autorisation">
          <Printer className="mr-2 h-4 w-4" aria-hidden="true" />
          Imprimer ou enregistrer en PDF
        </Button>
      </div>

      <h1 className="text-2xl font-bold text-center mb-1" data-testid="text-autorisation-title">
        Autorisation parentale de travail d'un mineur
      </h1>
      <p className="text-center text-sm mb-8">
        À remettre à l'association {ORGANIZATION_NAME}, employeur
      </p>

      <section className="space-y-3 mb-6">
        <h2 className="font-semibold">Le ou la responsable légal(e)</h2>
        <div className="grid grid-cols-2 gap-x-6 gap-y-3">
          <Blank label="Nom" />
          <Blank label="Prénom" />
          <Blank label="Adresse" wide />
          <Blank label="Téléphone" />
          <Blank label="E-mail" />
        </div>
        <p>
          Agissant en qualité de : <Tick label="mère" /> <Tick label="père" /> <Tick label="tuteur ou tutrice" />
        </p>
      </section>

      <section className="space-y-3 mb-6">
        <h2 className="font-semibold">L'enfant mineur(e)</h2>
        <div className="grid grid-cols-2 gap-x-6 gap-y-3">
          <Blank label="Nom" />
          <Blank label="Prénom" />
          <Blank label="Né(e) le" />
          <Blank label="À (lieu de naissance)" />
          <Blank label="Adresse" wide />
        </div>
      </section>

      <section className="space-y-3 mb-6">
        <h2 className="font-semibold">Autorisation</h2>
        <p>
          J'autorise mon enfant à signer avec l'association {ORGANIZATION_NAME} ({ORGANIZATION_LEGAL.fullName}, SIREN{" "}
          {ORGANIZATION_LEGAL.siren}, {ORGANIZATION_LEGAL.address}) un ou plusieurs contrats de travail à durée
          déterminée, pendant et en dehors des périodes scolaires, jusqu'à ses 18 ans.
        </p>
        <p>
          Mission : animer des ateliers auprès de seniors, au domicile de ceux-ci, proposés par l'association sur la
          plateforme {PLATFORM_NAME}.
        </p>
        <p>
          Je sais que, parce qu'il ou elle est mineur(e), mon enfant est protégé(e) par le Code du travail : au plus
          8 heures de travail par jour et 35 heures par semaine, aucun travail entre 22 h et 6 h, au moins 12 heures
          de repos d'affilée chaque jour et 2 jours de repos d'affilée chaque semaine, une pause de 30 minutes dès
          4 h 30 de travail.
        </p>
        <p>
          Je joins une copie de ma pièce d'identité. Pour retirer cette autorisation, je préviens l'association par
          écrit ({CONTACT_EMAIL}).
        </p>
      </section>

      <section className="space-y-6 mb-8">
        <div className="grid grid-cols-2 gap-x-6 gap-y-3">
          <Blank label="Fait à" />
          <Blank label="Le" />
        </div>
        <p>Signature du ou de la responsable légal(e), précédée de la mention « Lu et approuvé » :</p>
        <div className="h-28 border border-dashed border-foreground/40" aria-hidden="true" />
      </section>

      <p className="text-xs text-muted-foreground print:text-foreground">
        Les informations de ce document servent uniquement à l'embauche de votre enfant par {ORGANIZATION_NAME}. Elles
        sont traitées comme décrit dans la politique de confidentialité de {PLATFORM_NAME}.
      </p>
    </div>
  );
}
