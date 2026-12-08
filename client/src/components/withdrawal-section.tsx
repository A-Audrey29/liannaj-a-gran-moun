import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { apiRequest, apiErrorMessage, queryClient } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuth } from "@/hooks/use-auth";
import { useToast } from "@/hooks/use-toast";
import { fmtDayLongMonthYear } from "@shared/dates";
import type { WithdrawablePurchaseResponse, WithdrawalResponse } from "@shared/withdrawal";

function euros(n: number): string {
  return n.toFixed(2).replace(".", ",");
}

/**
 * "Renoncer au contrat ici" (Code de la consommation L221-21, D221-5): one
 * button per online purchase still inside its withdrawal period, then a
 * declaration (name, contract, e-mail for the receipt) and a "Confirmer la
 * rétractation" button. Shows nothing when there is nothing to withdraw.
 */
export function WithdrawalSection() {
  const { data: purchases } = useQuery<WithdrawablePurchaseResponse[]>({
    queryKey: ["/api/credits/withdrawable"],
    staleTime: 0,
  });
  const [selected, setSelected] = useState<WithdrawablePurchaseResponse | null>(null);

  if (!purchases || purchases.length === 0) return null;

  return (
    <section className="mb-8" data-testid="section-withdrawal">
      <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">
        Changer d'avis sur un achat
      </h2>
      <div className="space-y-2">
        {purchases.map((p) => (
          <div
            key={p.id}
            className="flex flex-col gap-3 rounded-xl border bg-background px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
            data-testid={`row-withdrawable-${p.id}`}
          >
            <div>
              <p className="text-sm font-medium">{p.label}</p>
              <p className="text-xs text-muted-foreground">
                Acheté le {fmtDayLongMonthYear(new Date(p.purchasedAt))} — vous pouvez y renoncer jusqu'au{" "}
                {fmtDayLongMonthYear(new Date(p.deadline))} inclus.
              </p>
            </div>
            <Button
              variant="outline"
              className="h-11 shrink-0"
              onClick={() => setSelected(p)}
              data-testid={`button-withdraw-${p.id}`}
            >
              Renoncer au contrat ici
            </Button>
          </div>
        ))}
      </div>
      {selected && <WithdrawalDialog purchase={selected} onClose={() => setSelected(null)} />}
    </section>
  );
}

function WithdrawalDialog({ purchase, onClose }: { purchase: WithdrawablePurchaseResponse; onClose: () => void }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const [firstName, setFirstName] = useState(user?.firstName ?? "");
  const [lastName, setLastName] = useState(user?.lastName ?? "");
  const [email, setEmail] = useState(user?.email ?? "");

  const mutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/credits/purchases/${purchase.id}/withdraw`, {
        firstName,
        lastName,
        email,
      });
      return res.json() as Promise<WithdrawalResponse>;
    },
    onSuccess: (data) => {
      for (const key of ["/api/credits/withdrawable", "/api/credits/balance", "/api/credits/history"]) {
        queryClient.invalidateQueries({ queryKey: [key] });
      }
      toast({
        title: "Rétractation enregistrée",
        description: data.receiptSent
          ? `Un accusé de réception a été envoyé à ${email}. Remboursement prévu : ${euros(data.refundEuros)} €.`
          : `L'équipe vous enverra l'accusé de réception à ${email}. Remboursement prévu : ${euros(data.refundEuros)} €.`,
      });
      onClose();
    },
    onError: (err) => {
      toast({
        variant: "destructive",
        title: "Erreur",
        description: apiErrorMessage(err, "Impossible d'enregistrer la rétractation. Réessayez."),
      });
    },
  });

  const { creditsRemoved, refundEuros } = purchase.estimate;
  const canSubmit = firstName.trim() && lastName.trim() && email.trim() && !mutation.isPending;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-testid="dialog-withdrawal">
        <DialogHeader>
          <DialogTitle>Renoncer à votre achat</DialogTitle>
          <DialogDescription>
            {purchase.label}, acheté le {fmtDayLongMonthYear(new Date(purchase.purchasedAt))}.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-sm">
          <p data-testid="text-withdrawal-estimate">
            {creditsRemoved} crédit{creditsRemoved > 1 ? "s" : ""} non utilisé{creditsRemoved > 1 ? "s" : ""} retiré
            {creditsRemoved > 1 ? "s" : ""} de votre solde. Remboursement : <strong>{euros(refundEuros)} €</strong>, sous
            14 jours, par le même moyen de paiement.
          </p>
          <p className="text-muted-foreground">
            Pensez à annuler les ateliers déjà prévus si vous ne souhaitez plus y participer.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="withdrawal-first-name">Prénom</Label>
              <Input
                id="withdrawal-first-name"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                autoComplete="given-name"
                data-testid="input-withdrawal-first-name"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="withdrawal-last-name">Nom</Label>
              <Input
                id="withdrawal-last-name"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                autoComplete="family-name"
                data-testid="input-withdrawal-last-name"
              />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="withdrawal-email">Adresse e-mail pour recevoir l'accusé de réception</Label>
            <Input
              id="withdrawal-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
              data-testid="input-withdrawal-email"
            />
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" className="h-11" onClick={onClose}>
            Annuler
          </Button>
          <Button
            className="h-11"
            disabled={!canSubmit}
            onClick={() => mutation.mutate()}
            data-testid="button-confirm-withdrawal"
          >
            {mutation.isPending ? "Envoi…" : "Confirmer la rétractation"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
