/**
 * Lien « Ouvrir le dossier » de l'onglet admin Pièces : ouvre Drive avec le
 * compte de l'association quand l'admin s'y connecte avec cette adresse.
 */
import { describe, it, expect } from "vitest";
import { driveLinkForAdmin } from "../shared/pieces";

const FOLDER = "https://drive.google.com/drive/folders/1AbC";
const DOMAIN = "feves971.fr";

describe("driveLinkForAdmin", () => {
  it("adds authuser for an address of the association domain", () => {
    expect(driveLinkForAdmin(FOLDER, " Marie.RH@Feves971.fr ", DOMAIN)).toBe(
      "https://drive.google.com/drive/folders/1AbC?authuser=marie.rh%40feves971.fr",
    );
  });

  it("leaves the link unchanged for any other address", () => {
    expect(driveLinkForAdmin(FOLDER, "marie@gmail.com", DOMAIN)).toBe(FOLDER);
    // Look-alike domain must not count as the association's.
    expect(driveLinkForAdmin(FOLDER, "marie@notfeves971.fr", DOMAIN)).toBe(FOLDER);
  });

  it("leaves the link unchanged without an address", () => {
    expect(driveLinkForAdmin(FOLDER, null, DOMAIN)).toBe(FOLDER);
    expect(driveLinkForAdmin(FOLDER, undefined, DOMAIN)).toBe(FOLDER);
  });
});
