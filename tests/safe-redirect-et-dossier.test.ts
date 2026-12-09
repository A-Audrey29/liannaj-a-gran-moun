import { describe, it, expect } from "vitest";
import { safeNextPath } from "../shared/safe-redirect";
import { piecesToDeposit, dossierComplete } from "../shared/pieces";

// Pure tests (no database).

describe("retour après connexion (lien d'un e-mail)", () => {
  it("accepte un chemin du site, avec ses paramètres", () => {
    expect(safeNextPath("/mon-espace?tab=pieces")).toBe("/mon-espace?tab=pieces");
    expect(safeNextPath("/relations/abc")).toBe("/relations/abc");
  });

  it.each([
    ["adresse complète", "https://faux-site.example/login"],
    ["« //site » (lu comme un autre site)", "//faux-site.example"],
    ["barre inverse", "/\\faux-site.example"],
    ["tabulation cachée", "/\t/faux-site.example"],
    ["javascript:", "javascript:alert(1)"],
    ["boucle sur la connexion", "/login?next=/admin"],
    ["vide", ""],
  ])("refuse : %s", (_cas, raw) => {
    expect(safeNextPath(raw)).toBeNull();
  });
});

describe("état du dossier de pièces", () => {
  const item = (latest: "RECEIVED" | "VERIFIED" | "REJECTED" | null, waived = false) => ({
    latest: latest ? { status: latest, uploadedAt: "2026-12-09T10:00:00Z", rejectionReason: null } : null,
    waivedAt: waived ? "2026-12-09T10:00:00Z" : null,
  });

  it("compte les pièces jamais déposées et à redéposer, pas celles qui attendent la RH ni les absentes", () => {
    expect(piecesToDeposit([item(null), item("REJECTED"), item("RECEIVED"), item("VERIFIED"), item(null, true)])).toBe(2);
  });

  it("complet seulement si tout est vérifié ou déclaré absent", () => {
    expect(dossierComplete([item("VERIFIED"), item(null, true)])).toBe(true);
    expect(dossierComplete([item("VERIFIED"), item("RECEIVED")])).toBe(false);
    expect(dossierComplete([item("VERIFIED"), item(null)])).toBe(false);
    expect(dossierComplete([])).toBe(false);
  });
});
