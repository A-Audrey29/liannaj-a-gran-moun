import { useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { CheckCircle2, Clock, Download, FileUp, Loader2, ShieldCheck, TriangleAlert } from "lucide-react";
import { apiErrorMessage, apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { ContactButton } from "@/components/contact-button";
import {
  PIECE_ACCEPT,
  PIECE_MAX_BYTES,
  PIECE_STATUS_LABELS,
  type MyPiecesResponse,
  type PieceStatus,
} from "@shared/pieces";
import { PLATFORM_NAME, ORGANIZATION_NAME } from "@shared/branding";
import { PIECE_STATUS_CLASSES, fmtPieceDate } from "@/lib/pieces-ui";

export const MY_PIECES_KEY = "/api/documents";

const STATUS_ICONS: Record<PieceStatus, typeof Clock> = {
  RECEIVED: Clock,
  VERIFIED: CheckCircle2,
  REJECTED: TriangleAlert,
};

/**
 * Espace du jeune : les pièces demandées par FEVES et leur état. Le fichier
 * part dans le Drive de FEVES ; il n'est ni gardé ni réaffiché par Lyannaj.
 */
export default function PiecesTab() {
  const { data, isLoading, isError } = useQuery<MyPiecesResponse>({
    queryKey: [MY_PIECES_KEY],
    staleTime: 0,
    refetchOnMount: "always",
  });

  if (isLoading) {
    return <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>;
  }
  if (isError || !data) {
    return <p className="text-sm text-primary py-8 text-center">Impossible de charger vos pièces. Rechargez la page.</p>;
  }

  return (
    <div className="space-y-5 pb-24" data-testid="tab-content-pieces">
      <ContactButton />
      <div>
        <h2 className="text-xl font-bold">Mes pièces</h2>
        <p className="text-sm text-muted-foreground mt-1">
          L'équipe {ORGANIZATION_NAME} a besoin de ces documents pour valider votre participation. Envoyez une photo bien
          nette ou un PDF ({PIECE_MAX_BYTES / 1024 / 1024} Mo maximum). Une pièce vous manque ? Cochez « Je n'ai
          pas cette pièce » quand c'est proposé, sinon écrivez-nous avec le bouton « Nous contacter ».
        </p>
      </div>

      {!data.available && (
        <p className="rounded-md bg-muted p-3 text-sm" data-testid="text-pieces-unavailable">
          Le dépôt des pièces n'est pas encore ouvert. Revenez dans quelques jours.
        </p>
      )}

      <div className="space-y-3">
        {data.items.map((item) => (
          <PieceCard key={item.type} item={item} canUpload={data.available} />
        ))}
      </div>

      <p className="flex gap-2 text-xs text-muted-foreground">
        <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>
          Vos documents sont envoyés directement dans l'espace sécurisé de l'association {ORGANIZATION_NAME},
          consultable seulement par son équipe. {PLATFORM_NAME} n'en garde aucune copie. Détails dans la{" "}
          <Link href="/politique-confidentialite" className="underline">
            politique de confidentialité
          </Link>
          .
        </span>
      </p>
    </div>
  );
}

function PieceCard({ item, canUpload }: { item: MyPiecesResponse["items"][number]; canUpload: boolean }) {
  const { toast } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);

  const upload = useMutation({
    mutationFn: async (file: File) => {
      const form = new FormData();
      form.append("type", item.type);
      form.append("file", file);
      const res = await fetch(MY_PIECES_KEY, { method: "POST", body: form, credentials: "include" });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(body?.message || "Le dépôt n'a pas abouti. Réessayez.");
      }
      return res.json() as Promise<MyPiecesResponse>;
    },
    onSuccess: (fresh) => {
      setError(null);
      queryClient.setQueryData([MY_PIECES_KEY], fresh);
      toast({ title: "Pièce envoyée", description: `${item.label} : l'équipe va la vérifier.` });
    },
    onError: (e: Error) => setError(e.message),
    onSettled: () => {
      if (inputRef.current) inputRef.current.value = "";
    },
  });

  const waiver = useMutation({
    mutationFn: async (waived: boolean) => {
      const res = await apiRequest("PUT", `/api/documents/waivers/${item.type}`, { waived });
      return res.json() as Promise<MyPiecesResponse>;
    },
    onSuccess: (fresh) => {
      setError(null);
      queryClient.setQueryData([MY_PIECES_KEY], fresh);
    },
    onError: (e: Error) => setError(apiErrorMessage(e, "L'enregistrement n'a pas abouti. Réessayez.")),
  });

  function onFile(file: File | undefined) {
    if (!file) return;
    if (file.size > PIECE_MAX_BYTES) {
      setError(`Fichier trop lourd (maximum ${PIECE_MAX_BYTES / 1024 / 1024} Mo).`);
      return;
    }
    upload.mutate(file);
  }

  const latest = item.latest;
  const StatusIcon = latest ? STATUS_ICONS[latest.status] : null;
  const buttonLabel = !latest ? "Déposer" : "Déposer à nouveau";
  const waived = !!item.waivedAt;
  // « Je n'ai pas » : pièce facultative, et rien de déposé qui attende ou soit vérifié.
  const canWaive = item.optional && (!latest || latest.status === "REJECTED");

  return (
    <Card data-testid={`card-piece-${item.type}`}>
      <CardContent className="p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="font-semibold">{item.label}</p>
            <p className="text-sm text-muted-foreground">{item.hint}</p>
          </div>
          {latest && StatusIcon ? (
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${PIECE_STATUS_CLASSES[latest.status]}`}
              data-testid={`status-piece-${item.type}`}
            >
              <StatusIcon className="w-3.5 h-3.5" aria-hidden="true" />
              {PIECE_STATUS_LABELS[latest.status]}
            </span>
          ) : (
            <span className="inline-flex rounded-full bg-muted px-2.5 py-1 text-xs font-medium" data-testid={`status-piece-${item.type}`}>
              {waived ? "Vous ne l'avez pas" : "À déposer"}
            </span>
          )}
        </div>

        {item.templateUrl && latest?.status !== "VERIFIED" && (
          <a
            href={item.templateUrl}
            target="_blank"
            rel="noopener"
            className="inline-flex min-h-11 items-center gap-2 text-sm font-medium text-primary underline"
            data-testid={`link-template-${item.type}`}
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            Télécharger le modèle à imprimer
          </a>
        )}

        {latest && (
          <p className="text-xs text-muted-foreground">Envoyée le {fmtPieceDate(latest.uploadedAt)}</p>
        )}
        {latest?.status === "REJECTED" && latest.rejectionReason && (
          <p className="rounded-md bg-red-50 p-3 text-sm text-red-800" data-testid={`reason-piece-${item.type}`}>
            {latest.rejectionReason}
          </p>
        )}

        {canUpload && latest?.status !== "VERIFIED" && (
          <div>
            {/* Champ caché : le bouton l'ouvre (le champ natif est illisible sur mobile). */}
            <input
              ref={inputRef}
              type="file"
              accept={PIECE_ACCEPT}
              className="hidden"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(e) => onFile(e.target.files?.[0])}
              data-testid={`input-piece-${item.type}`}
            />
            <Button
              type="button"
              variant={latest?.status === "REJECTED" || !latest ? "default" : "outline"}
              className="min-h-[44px]"
              disabled={upload.isPending}
              onClick={() => inputRef.current?.click()}
              aria-label={upload.isPending ? `Envoi en cours : ${item.label}` : `${buttonLabel} : ${item.label}`}
              aria-busy={upload.isPending}
              data-testid={`button-piece-${item.type}`}
            >
              {upload.isPending ? (
                <Loader2 className="w-4 h-4 mr-2 animate-spin" aria-hidden="true" />
              ) : (
                <FileUp className="w-4 h-4 mr-2" aria-hidden="true" />
              )}
              {upload.isPending ? "Envoi en cours…" : buttonLabel}
            </Button>
          </div>
        )}

        {canWaive && (
          <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm" data-testid={`label-waive-${item.type}`}>
            <Checkbox
              checked={waived}
              disabled={waiver.isPending}
              onCheckedChange={(v) => waiver.mutate(v === true)}
              data-testid={`checkbox-waive-${item.type}`}
            />
            Je n'ai pas cette pièce
          </label>
        )}

        {error && (
          <p role="alert" className="text-sm text-primary" data-testid={`error-piece-${item.type}`}>
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
