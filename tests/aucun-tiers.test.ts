/**
 * La politique de confidentialité dit : aucun cookie ni service tiers de
 * mesure d'audience ou de police. Garde-fou : la page ne charge rien depuis
 * un autre domaine (Google Fonts envoyait l'IP de chaque visiteur à Google).
 */
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

describe("aucun service tiers chargé par la page", () => {
  it("client/index.html ne référence aucun domaine externe", () => {
    const html = fs.readFileSync(path.join(__dirname, "../client/index.html"), "utf8");
    const externes = html.match(/(?:href|src)="https?:\/\/[^"]+"/g) ?? [];
    expect(externes).toEqual([]);
  });
});
