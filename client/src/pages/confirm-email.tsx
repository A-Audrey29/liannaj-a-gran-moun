import { useMutation } from "@tanstack/react-query";
import { Link, useSearch } from "wouter";
import { CheckCircle2, MailCheck } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { apiRequest, apiErrorMessage, queryClient } from "@/lib/queryClient";

/**
 * Opened from the "Confirmer mon adresse e-mail" link. The confirmation is a
 * click here (POST), never the opening of the link: mail scanners pre-open
 * links, and would otherwise confirm the address in the person's place.
 */
export default function ConfirmEmailPage() {
  const token = new URLSearchParams(useSearch()).get("token") ?? "";
  const { isAuthenticated } = useAuth();

  const mutation = useMutation({
    mutationFn: async () =>
      (await apiRequest("POST", "/api/auth/verify-email", { token })).json() as Promise<{ accountActive: boolean }>,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] }),
  });

  const done = mutation.isSuccess;

  return (
    <div className="min-h-[70dvh] flex items-center justify-center p-4">
      <Card className="w-full max-w-md text-center">
        <CardHeader>
          <div className="mx-auto mb-4 flex items-center justify-center w-12 h-12 rounded-md bg-primary/10">
            {done ? <CheckCircle2 className="w-6 h-6 text-primary" /> : <MailCheck className="w-6 h-6 text-primary" />}
          </div>
          <CardTitle as="h1" data-testid="text-confirm-email-title">
            {done ? "Adresse e-mail confirmée" : "Confirmer mon adresse e-mail"}
          </CardTitle>
          {!done && token && (
            <CardDescription>Un clic pour confirmer que cette adresse est bien la vôtre.</CardDescription>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          {done ? (
            <>
              <p className="text-sm text-muted-foreground" data-testid="text-confirm-email-success">
                {mutation.data?.accountActive
                  ? "Merci ! Vous recevrez ici les nouvelles de vos rencontres."
                  : "Merci ! Votre inscription doit encore être validée : vous recevrez un e-mail dès que votre compte sera ouvert."}
              </p>
              {mutation.data?.accountActive && (
                <Link href={isAuthenticated ? "/mon-espace" : "/login"} className="block">
                  <Button className="w-full min-h-11" data-testid="button-confirm-email-continue">
                    {isAuthenticated ? "Aller à mon espace" : "Me connecter"}
                  </Button>
                </Link>
              )}
            </>
          ) : !token ? (
            <p className="text-sm text-muted-foreground" data-testid="text-confirm-email-no-token">
              Ce lien est incomplet. Ouvrez le lien reçu par e-mail, ou connectez-vous pour en recevoir un nouveau.
            </p>
          ) : (
            <>
              {mutation.isError && (
                <p className="text-sm text-destructive" role="alert" data-testid="text-confirm-email-error">
                  {apiErrorMessage(mutation.error, "Une erreur est survenue. Réessayez dans quelques instants.")}
                </p>
              )}
              <Button
                className="w-full min-h-11"
                onClick={() => mutation.mutate()}
                disabled={mutation.isPending}
                data-testid="button-confirm-email"
              >
                {mutation.isPending ? "Confirmation…" : "Confirmer mon adresse e-mail"}
              </Button>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
