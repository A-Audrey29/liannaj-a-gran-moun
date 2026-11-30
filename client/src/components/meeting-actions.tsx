import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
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
import { apiRequest, apiErrorMessage, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { fmtDayLongMonth, fmtTime } from "@shared/dates";
import {
  canHouseholdCancel,
  canJuniorDecline,
  isMeetingEnded,
  CANCEL_REASON_MAX,
  HOUSEHOLD_CANCEL_DEADLINE_HOURS,
} from "@shared/meeting-check";

/**
 * Accepter / refuser (jeune) et annuler (sénior, aidant). Règles :
 * shared/meeting-check.ts, décision du 2026-11-30. Le serveur vérifie les
 * mêmes règles ; ces boutons n'apparaissent que là où l'action est permise.
 */

type Meeting = { id: string; status: string; scheduledDate: Date | string; durationMinutes: number };

const MIN_REASON = 3;

function refreshMeetings() {
  for (const key of ["/api/relations", "/api/meetings/history", "/api/referent/relations", "/api/credits/balance"]) {
    queryClient.invalidateQueries({ queryKey: [key] });
  }
}

function slotLabel(meeting: Meeting): string {
  const start = new Date(meeting.scheduledDate);
  const end = new Date(start.getTime() + meeting.durationMinutes * 60_000);
  return `le ${fmtDayLongMonth(start)}, de ${fmtTime(start)} à ${fmtTime(end)}`;
}

/**
 * Jeune : une demande en attente s'accepte après une seconde confirmation
 * (il ne pourra plus l'annuler, il est payé pour ces heures), ou se refuse
 * avec un motif lu par l'équipe FEVES et son professeur seulement.
 */
export function JuniorMeetingActions({ meeting, seniorName }: { meeting: Meeting; seniorName: string }) {
  const { toast } = useToast();
  const [reason, setReason] = useState("");

  const confirmMutation = useMutation({
    mutationFn: async () => {
      await apiRequest("PATCH", `/api/interventions/${meeting.id}/confirm`);
    },
    onSuccess: () => {
      refreshMeetings();
      toast({ title: "Atelier accepté", description: `Nous prévenons ${seniorName}.` });
    },
    onError: (err) => toast({ title: "Impossible d'accepter", description: apiErrorMessage(err, "Réessayez plus tard."), variant: "destructive" }),
  });

  const declineMutation = useMutation({
    mutationFn: async () => {
      await apiRequest("PATCH", `/api/interventions/${meeting.id}/decline`, { reason: reason.trim() });
    },
    onSuccess: () => {
      refreshMeetings();
      setReason("");
      toast({ title: "Demande refusée", description: `Nous prévenons ${seniorName}, qui pourra proposer une autre date.` });
    },
    onError: (err) => toast({ title: "Impossible de refuser", description: apiErrorMessage(err, "Réessayez plus tard."), variant: "destructive" }),
  });

  if (meeting.status === "CONFIRMED" && !isMeetingEnded(meeting, new Date())) {
    return (
      <p className="text-xs text-muted-foreground" data-testid={`text-junior-engaged-${meeting.id}`}>
        Vous avez accepté cet atelier. En cas d'empêchement exceptionnel, prévenez l'équipe FEVES : elle seule peut
        l'annuler.
      </p>
    );
  }
  if (!canJuniorDecline(meeting)) return null;

  const reasonOk = reason.trim().length >= MIN_REASON;
  const busy = confirmMutation.isPending || declineMutation.isPending;

  return (
    <div className="space-y-2">
      <p className="text-sm text-orange-700">Cette demande attend votre réponse.</p>
      <div className="flex flex-col sm:flex-row gap-2">
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <Button
              className="min-h-11 flex-1 bg-primary hover:bg-primary/90 text-white"
              disabled={busy}
              data-testid={`button-accept-meeting-${meeting.id}`}
            >
              <Check className="w-4 h-4 mr-1.5" /> Accepter
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Accepter cet atelier ?</AlertDialogTitle>
              <AlertDialogDescription asChild>
                <div className="space-y-2 text-sm">
                  <p>
                    Avec {seniorName}, {slotLabel(meeting)}.
                  </p>
                  <p className="font-semibold text-foreground">
                    Une fois accepté, vous ne pourrez plus l'annuler vous-même. En cas d'empêchement exceptionnel,
                    seule l'équipe FEVES pourra l'annuler.
                  </p>
                </div>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className="min-h-11">Retour</AlertDialogCancel>
              <AlertDialogAction
                className="min-h-11"
                onClick={() => confirmMutation.mutate()}
                data-testid={`button-accept-meeting-confirm-${meeting.id}`}
              >
                Oui, j'accepte
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <AlertDialog onOpenChange={(open) => !open && setReason("")}>
          <AlertDialogTrigger asChild>
            <Button
              variant="outline"
              className="min-h-11 flex-1"
              disabled={busy}
              data-testid={`button-decline-meeting-${meeting.id}`}
            >
              <X className="w-4 h-4 mr-1.5" /> Je ne peux pas
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Refuser cette demande ?</AlertDialogTitle>
              <AlertDialogDescription>
                Nous prévenons {seniorName} que vous ne pouvez pas, pour qu'une autre date vous soit proposée. Votre
                motif est lu seulement par l'équipe FEVES et votre professeur.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor={`decline-reason-${meeting.id}`}>Pourquoi ne pouvez-vous pas ?</Label>
              <Textarea
                id={`decline-reason-${meeting.id}`}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={CANCEL_REASON_MAX}
                placeholder="Ex. : examen ce jour-là, je suis libre le samedi matin"
                data-testid={`input-decline-reason-${meeting.id}`}
              />
            </div>
            <AlertDialogFooter>
              <AlertDialogCancel className="min-h-11">Retour</AlertDialogCancel>
              <AlertDialogAction
                className="min-h-11"
                disabled={!reasonOk}
                onClick={() => declineMutation.mutate()}
                data-testid={`button-decline-meeting-confirm-${meeting.id}`}
              >
                Refuser la demande
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
    </div>
  );
}

/**
 * Sénior ou aidant : annuler une demande pas encore acceptée, ou acceptée
 * jusqu'à HOUSEHOLD_CANCEL_DEADLINE_HOURS avant le début. Après, l'équipe.
 */
export function HouseholdCancelButton({ meeting, juniorName }: { meeting: Meeting; juniorName: string }) {
  const { toast } = useToast();
  const [reason, setReason] = useState("");

  const mutation = useMutation({
    mutationFn: async () => {
      const trimmed = reason.trim();
      await apiRequest("PATCH", `/api/interventions/${meeting.id}/cancel`, trimmed ? { reason: trimmed } : {});
    },
    onSuccess: () => {
      refreshMeetings();
      setReason("");
      toast({ title: "Rencontre annulée", description: `Nous prévenons ${juniorName}. Le crédit mis de côté est rendu.` });
    },
    onError: (err) => toast({ title: "Impossible d'annuler", description: apiErrorMessage(err, "Réessayez plus tard."), variant: "destructive" }),
  });

  const now = new Date();
  if (!canHouseholdCancel(meeting, now)) {
    if (meeting.status === "CONFIRMED" && !isMeetingEnded(meeting, now) && new Date(meeting.scheduledDate) > now) {
      return (
        <p className="text-xs text-muted-foreground" data-testid={`text-cancel-too-late-${meeting.id}`}>
          L'atelier commence dans moins de {HOUSEHOLD_CANCEL_DEADLINE_HOURS} h : pour l'annuler, contactez l'équipe FEVES.
        </p>
      );
    }
    return null;
  }
  // Une demande jamais acceptée et déjà passée : c'est à l'équipe de la traiter.
  if (new Date(meeting.scheduledDate) <= now) return null;

  return (
    <AlertDialog onOpenChange={(open) => !open && setReason("")}>
      <AlertDialogTrigger asChild>
        <Button
          variant="outline"
          className="w-full min-h-11"
          disabled={mutation.isPending}
          data-testid={`button-cancel-meeting-${meeting.id}`}
        >
          <X className="w-4 h-4 mr-1.5" /> Annuler cette rencontre
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Annuler cette rencontre ?</AlertDialogTitle>
          <AlertDialogDescription>
            Avec {juniorName}, {slotLabel(meeting)}. Nous prévenons {juniorName} et le crédit mis de côté est rendu.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor={`cancel-reason-${meeting.id}`}>Motif (facultatif, lu par l'équipe FEVES)</Label>
          <Textarea
            id={`cancel-reason-${meeting.id}`}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={CANCEL_REASON_MAX}
            data-testid={`input-cancel-reason-${meeting.id}`}
          />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11">Retour</AlertDialogCancel>
          <AlertDialogAction
            className="min-h-11"
            onClick={() => mutation.mutate()}
            data-testid={`button-cancel-meeting-confirm-${meeting.id}`}
          >
            Oui, annuler
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
