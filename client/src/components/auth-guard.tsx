import { useAuth } from "@/hooks/use-auth";
import { Redirect } from "wouter";
import { Loader2 } from "lucide-react";
import { safeNextPath } from "@shared/safe-redirect";

export default function AuthGuard({ children }: { children: React.ReactNode }) {
  const { isLoading, isAuthenticated } = useAuth();

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-full" data-testid="loading-spinner">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!isAuthenticated) {
    // Lien d'e-mail ouvert sans être connecté : on revient sur cette page après la connexion.
    const here = `${window.location.pathname}${window.location.search}`;
    const next = safeNextPath(here);
    return <Redirect to={next && next !== "/" ? `/login?next=${encodeURIComponent(next)}` : "/login"} />;
  }

  return <>{children}</>;
}
