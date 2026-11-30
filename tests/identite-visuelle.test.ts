/**
 * Identité visible dans le navigateur : l'onglet affiche « Lyannaj » (pas
 * « FEVES », qui est l'association) et le favicon n'est pas celui de Replit
 * (3 carrés orange, resté en place depuis le gabarit de départ).
 */
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import sharp from "sharp";
import { PLATFORM_NAME } from "../shared/branding";

const read = (p: string) => fs.readFileSync(path.join(__dirname, "..", p), "utf8");

describe("nom affiché dans l'onglet et à l'installation de la PWA", () => {
  it("le titre de la page commence par le nom de la plateforme", () => {
    const html = read("client/index.html");
    expect(html).toMatch(new RegExp(`<title>${PLATFORM_NAME}\\b`));
    expect(html).toContain(`name="apple-mobile-web-app-title" content="${PLATFORM_NAME}"`);
  });

  it("le manifest installe l'appli sous le nom Lyannaj", () => {
    const manifest = JSON.parse(read("client/public/manifest.json"));
    expect(manifest.name).toMatch(new RegExp(`^${PLATFORM_NAME}\\b`));
    expect(manifest.short_name).toBe(PLATFORM_NAME);
  });

  it("le service worker ne parle plus de FEVES (notifications, page hors ligne)", () => {
    expect(read("client/public/sw.js")).not.toMatch(/feves/i);
  });
});

describe("favicon", () => {
  it("n'est pas le logo Replit (orange) : l'icône est rouge, opaque, et carrée", async () => {
    const { data, info } = await sharp(path.join(__dirname, "../client/public/favicon.png"))
      .raw()
      .toBuffer({ resolveWithObject: true });
    // A point inside the rounded square, above the ring. In the Replit logo the
    // same point is orange (242, 98, 1): its blue channel is ~0, the brand red has ~86.
    const i = (30 * info.width + 32) * info.channels;
    const [r, , b, a] = [data[i], data[i + 1], data[i + 2], data[i + 3]];
    expect(a).toBe(255);
    expect(r).toBeGreaterThan(150);
    expect(b).toBeGreaterThan(40);
    expect(info.width).toBe(info.height);
  });

  it("le lien <link rel=icon> pointe un fichier qui existe", () => {
    const href = read("client/index.html").match(/rel="icon"[^>]*href="([^"?]+)/)?.[1];
    expect(href).toBe("/favicon.png");
    expect(fs.existsSync(path.join(__dirname, "../client/public", href!))).toBe(true);
  });
});
