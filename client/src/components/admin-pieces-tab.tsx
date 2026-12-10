import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CheckCircle2, ChevronDown, ExternalLink, FolderX, Loader2, TriangleAlert } from "lucide-react";
import { apiRequest, apiErrorMessage, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  PIECE_REJECTION_MAX,
  PIECE_REJECTION_MIN,
  PIECE_STATUS_LABELS,
  driveLinkForAdmin,
  type AdminPiecesResponse,
} from "@shared/pieces";
import { ORGANIZATION_GOOGLE_DOMAIN, ORGANIZATION_NAME } from "@shared/branding";
import { useAuth } from "@/hooks/use-auth";
import { PIECE_STATUS_CLASSES, fmtPieceDate } from "@/lib/pieces-ui";

export const ADMIN_PIECES_KEY = "/api/admin/documents";
export const ADMIN_PIECES_COUNT_KEY = "/api/admin/documents/count";

type Doc = AdminPiecesResponse["juniors"][number]["documents"][number];

function refresh() {
  queryClient.invalidateQueries({ queryKey: [ADMIN_PIECES_KEY] });
  queryClient.invalidateQueries({ queryKey: [ADMIN_PIECES_COUNT_KEY] });
}

/**
 * Onglet « Pièces » : la RH ouvre le dossier Drive du jeune, regarde la pièce
 * dans Drive, puis la marque vérifiée ou à redéposer. Lyannaj n'affiche
 * jamais la pièce elle-même.
 */
export default function AdminPiecesTab() {
  const { toast } = useToast();
  const { user } = useAuth();
  const driveLink = (url: string) => driveLinkForAdmin(url, user?.email, ORGANIZATION_GOOGLE_DOMAIN);
  const [rejecting, setRejecting] = useState<{ doc: Doc; name: string } | null>(null);
  const [reason, setReason] = useState("");
  // Fiches dépliées (toutes repliées au départ : on voit seulement les noms).
  const [openJuniors, setOpenJuniors] = useState<Set<string>>(new Set());
  const toggleJunior = (id: string, open: boolean) =>
    setOpenJuniors((prev) => {
      const next = new Set(prev);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });

  const { data, isLoading, isError } = useQuery<AdminPiecesResponse>({
    queryKey: [ADMIN_PIECES_KEY],
    staleTime: 0,
    refetchOnMount: "always",
  });

  const review = useMutation({
    mutationFn: (p: { id: string; body: { status: "VERIFIED" } | { status: "REJECTED"; reason: string } }) =>
      apiRequest("POST", `${ADMIN_PIECES_KEY}/${p.id}/review`, p.body),
    onSuccess: (_r, p) => {
      refresh();
      setRejecting(null);
      setReason("");
      toast({ title: p.body.status === "VERIFIED" ? "Pièce vérifiée" : "Le jeune va devoir la redéposer" });
    },
    onError: (err) => toast({ title: "Enregistrement impossible", description: apiErrorMessage(err, "Une erreur est survenue"), variant: "destructive" }),
  });

  const forgetFolder = useMutation({
    mutationFn: (id: string) => apiRequest("DELETE", `/api/admin/document-folders/${id}`),
    onSuccess: () => {
      refresh();
      toast({ title: "Dossier retiré de la liste" });
    },
    onError: (err) => toast({ title: "Impossible", description: apiErrorMessage(err, "Une erreur est survenue"), variant: "destructive" }),
  });

  if (isLoading) {
    return <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>;
  }
  if (isError || !data) return <p className="text-sm text-primary">Impossible de charger les pièces.</p>;

  // Jeunes ayant une pièce à vérifier d'abord.
  const juniors = [...data.juniors].sort(
    (a, b) =>
      Number(b.documents.some((d) => d.status === "RECEIVED")) - Number(a.documents.some((d) => d.status === "RECEIVED"))
  );

  return (
    <div className="space-y-6" data-testid="tab-content-pieces">
      <div>
        <h2 className="text-xl font-bold">Pièces des jeunes</h2>
        <p className="text-sm text-muted-foreground mt-2">
          Les pièces sont uniquement dans le Drive de {ORGANIZATION_NAME}. Cliquez sur le nom d'un jeune, puis « Ouvrir le
          dossier ». Si besoin, changez de compte Google pour vous connecter avec votre compte @{ORGANIZATION_GOOGLE_DOMAIN}.
        </p>
      </div>

      {data.foldersToDelete.length > 0 && (
        <section className="space-y-3" aria-labelledby="pieces-folders-to-delete">
          <h3 id="pieces-folders-to-delete" className="font-semibold flex items-center gap-2">
            <FolderX className="w-5 h-5 text-primary" aria-hidden="true" />
            Dossiers à effacer du Drive
          </h3>
          <p className="text-sm text-muted-foreground">
            Ces comptes ont été supprimés. Leurs pièces sont encore dans le Drive : effacez chaque dossier dans le Drive,
            puis cliquez « C'est fait ».
          </p>
          {data.foldersToDelete.map((f) => (
            <Card key={f.id} data-testid={`card-folder-to-delete-${f.id}`}>
              <CardContent className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium break-words">{f.folderName}</p>
                  <p className="text-xs text-muted-foreground">Dossier créé le {fmtPieceDate(f.createdAt)}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button asChild variant="outline" className="min-h-[44px]">
                    <a href={driveLink(f.folderUrl)} target="_blank" rel="noopener noreferrer">
                      <ExternalLink className="w-4 h-4 mr-2" aria-hidden="true" />
                      Ouvrir le dossier
                    </a>
                  </Button>
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button className="min-h-[44px]" data-testid={`button-folder-done-${f.id}`}>C'est fait</Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Le dossier est effacé du Drive ?</AlertDialogTitle>
                        <AlertDialogDescription>
                          « {f.folderName} » disparaîtra de cette liste. Lyannaj ne vérifie pas le Drive : confirmez
                          seulement si vous l'avez bien effacé.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel className="min-h-[44px]">Annuler</AlertDialogCancel>
                        <AlertDialogAction className="min-h-[44px]" onClick={() => forgetFolder.mutate(f.id)}>
                          Oui, c'est effacé
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </div>
              </CardContent>
            </Card>
          ))}
        </section>
      )}

      {juniors.length === 0 ? (
        <p className="text-muted-foreground text-center py-12" data-testid="text-no-pieces">
          Aucun jeune n'a encore déposé de pièce ni déclaré de pièce absente.
        </p>
      ) : (
        <div className="space-y-3">
          {juniors.map((j) => {
            const name = `${j.firstName} ${j.lastName}`;
            // Documents arrive newest first: only the latest of each type can
            // still be acted on (the server refuses the others), older ones are history.
            const latestIds = new Set(
              j.documents.filter((d, i) => j.documents.findIndex((o) => o.type === d.type) === i).map((d) => d.id)
            );
            const toVerify = j.documents.filter((d) => d.status === "RECEIVED").length;
            const isOpen = openJuniors.has(j.userId);
            return (
              <Card key={j.userId} data-testid={`card-pieces-${j.userId}`}>
                <Collapsible open={isOpen} onOpenChange={(open) => toggleJunior(j.userId, open)}>
                  <CardContent className="p-4">
                    <CollapsibleTrigger asChild>
                      <button
                        type="button"
                        className="w-full min-h-[44px] flex items-center justify-between gap-3 text-left"
                        data-testid={`toggle-pieces-${j.userId}`}
                      >
                        <span className="font-semibold break-words">{name}</span>
                        <span className="flex items-center gap-2 shrink-0">
                          {toVerify > 0 && (
                            <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${PIECE_STATUS_CLASSES.RECEIVED}`}>
                              {toVerify} à vérifier
                            </span>
                          )}
                          <ChevronDown
                            className={`w-5 h-5 transition-transform ${isOpen ? "rotate-180" : ""}`}
                            aria-hidden="true"
                          />
                        </span>
                      </button>
                    </CollapsibleTrigger>
                    <CollapsibleContent className="space-y-3 pt-3">
                      <p className="text-sm" data-testid={`text-birthplace-${j.userId}`}>
                        Lieu de naissance : {j.birthPlace || <span className="text-muted-foreground">non renseigné</span>}
                      </p>
                      {j.folderUrl && (
                        <Button asChild variant="outline" className="min-h-[44px]">
                          <a href={driveLink(j.folderUrl)} target="_blank" rel="noopener noreferrer" data-testid={`link-folder-${j.userId}`}>
                            <ExternalLink className="w-4 h-4 mr-2" aria-hidden="true" />
                            Ouvrir le dossier
                          </a>
                        </Button>
                      )}
                      <ul className="divide-y">
                        {j.documents.map((d) => (
                          <li key={d.id} className="py-3 flex flex-wrap items-center justify-between gap-3" data-testid={`row-piece-${d.id}`}>
                            <div className="min-w-0 space-y-1">
                              <p className="font-medium">{d.label}</p>
                              <p className="text-xs text-muted-foreground">
                                Déposée le {fmtPieceDate(d.uploadedAt)}
                                {d.reviewedAt && d.reviewedByName && ` · traitée le ${fmtPieceDate(d.reviewedAt)} par ${d.reviewedByName}`}
                              </p>
                              <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${PIECE_STATUS_CLASSES[d.status]}`}>
                                {PIECE_STATUS_LABELS[d.status]}
                              </span>
                              {d.status === "REJECTED" && d.rejectionReason && (
                                <p className="text-sm text-muted-foreground">Motif : {d.rejectionReason}</p>
                              )}
                            </div>
                            {d.status !== "REJECTED" && latestIds.has(d.id) && (
                              <div className="flex flex-wrap gap-2">
                                {d.status === "RECEIVED" && (
                                  <Button
                                    className="min-h-[44px]"
                                    disabled={review.isPending}
                                    onClick={() => review.mutate({ id: d.id, body: { status: "VERIFIED" } })}
                                    aria-label={`Vérifiée : ${d.label} de ${name}`}
                                    data-testid={`button-verify-${d.id}`}
                                  >
                                    <CheckCircle2 className="w-4 h-4 mr-2" aria-hidden="true" />
                                    Vérifiée
                                  </Button>
                                )}
                                <Button
                                  variant="outline"
                                  className="min-h-[44px]"
                                  disabled={review.isPending}
                                  onClick={() => setRejecting({ doc: d, name })}
                                  aria-label={`À redéposer : ${d.label} de ${name}`}
                                  data-testid={`button-reject-${d.id}`}
                                >
                                  <TriangleAlert className="w-4 h-4 mr-2" aria-hidden="true" />
                                  À redéposer
                                </Button>
                              </div>
                            )}
                          </li>
                        ))}
                      </ul>
                      {j.waived.length > 0 && (
                        <div className="rounded-md bg-muted p-3 text-sm" data-testid={`waived-pieces-${j.userId}`}>
                          <p className="font-medium">Le jeune déclare ne pas avoir :</p>
                          <ul className="mt-1 list-disc pl-5">
                            {j.waived.map((w) => (
                              <li key={w.type}>
                                {w.label} <span className="text-xs text-muted-foreground">(le {fmtPieceDate(w.declaredAt)})</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </CollapsibleContent>
                  </CardContent>
                </Collapsible>
              </Card>
            );
          })}
        </div>
      )}

      <Dialog open={!!rejecting} onOpenChange={(open) => { if (!open) { setRejecting(null); setReason(""); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Pièce à redéposer</DialogTitle>
            <DialogDescription>
              {rejecting && `${rejecting.doc.label} de ${rejecting.name}. Le jeune lira votre message dans son espace.`}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="piece-reject-reason">Ce qui ne va pas</Label>
            <Textarea
              id="piece-reject-reason"
              value={reason}
              maxLength={PIECE_REJECTION_MAX}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Ex. : photo floue, le numéro de la carte est illisible."
              aria-describedby="piece-reject-reason-help"
              data-testid="input-reject-reason"
            />
            <p id="piece-reject-reason-help" className="text-xs text-muted-foreground">
              Au moins {PIECE_REJECTION_MIN} caractères. Le jeune lira ce message tel quel.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" className="min-h-[44px]" onClick={() => { setRejecting(null); setReason(""); }}>
              Annuler
            </Button>
            <Button
              className="min-h-[44px]"
              disabled={reason.trim().length < PIECE_REJECTION_MIN || review.isPending}
              onClick={() => rejecting && review.mutate({ id: rejecting.doc.id, body: { status: "REJECTED", reason: reason.trim() } })}
              data-testid="button-confirm-reject"
            >
              Envoyer au jeune
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
