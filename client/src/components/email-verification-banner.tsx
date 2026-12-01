import { useMutation } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { MailWarning } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { apiRequest, apiErrorMessage, queryClient } from "@/lib/queryClient";

/**
 * Reminder for a logged-in account whose address is not confirmed yet.
 * Non-blocking by decision (2026-11-30): it never stops anyone from using
 * the platform, it only offers to send the link again.
 */
export default function EmailVerificationBanner() {
  const { user } = useAuth();
  const [location] = useLocation();

  const resend = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/auth/verify-email/resend")).json(),
    onSuccess: (data: { alreadyVerified?: boolean }) => {
      if (data.alreadyVerified) queryClient.invalidateQueries({ queryKey: ["/api/auth/me"] });
    },
  });

  if (!user || user.role === "ADMIN" || user.emailVerifiedAt || location === "/confirmer-email") {
    return null;
  }

  return (
    <div className="border-b border-amber-200 bg-amber-50" data-testid="banner-email-verification">
      <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center">
        <MailWarning className="hidden h-5 w-5 shrink-0 text-amber-700 sm:block" aria-hidden="true" />
        <p className="flex-1 text-sm text-amber-900" role="status">
          {resend.isSuccess
            ? (resend.data as { message: string }).message + " Pensez à regarder dans les courriers indésirables."
            : resend.isError
              ? apiErrorMessage(resend.error, "L'e-mail n'a pas pu être envoyé. Réessayez plus tard.")
              : <>Confirmez votre adresse e-mail <strong className="break-all">{user.email}</strong> en cliquant sur le lien que nous vous avons envoyé.</>}
        </p>
        {!resend.isSuccess && (
          <Button
            variant="outline"
            className="min-h-11 shrink-0 border-amber-300 bg-white"
            onClick={() => resend.mutate()}
            disabled={resend.isPending}
            data-testid="button-resend-email-verification"
          >
            {resend.isPending ? "Envoi…" : "Recevoir un nouveau lien"}
          </Button>
        )}
      </div>
    </div>
  );
}
