import { describe, it, expect } from "vitest";
import { insertUserSchema } from "../shared/schema";

// Pure schema test (no database): the contact who validates the account
// (aidant for a senior, teacher for a junior) is mandatory, and each missing
// piece is reported on its own field.

const base = {
  email: "eleve@test.local",
  password: "secret123",
  firstName: "Eve",
  lastName: "Test",
  validatorEmail: "contact@test.local",
  acceptTerms: true,
};

function errorsOf(data: Record<string, unknown>) {
  const r = insertUserSchema.safeParse(data);
  return r.success ? {} : r.error.flatten().fieldErrors;
}

describe("contact obligatoire à l'inscription", () => {
  it("senior sans aidant : erreurs sur le nom et l'e-mail de l'aidant", () => {
    const errs = errorsOf({ ...base, role: "SENIOR" });
    expect(errs.trustedPersonName?.[0]).toMatch(/obligatoire/);
    expect(errs.trustedPersonEmail?.[0]).toMatch(/obligatoire/);
  });

  it("jeune sans professeur : erreurs sur le nom et l'e-mail du professeur", () => {
    const errs = errorsOf({ ...base, role: "JUNIOR" });
    expect(errs.referentLastName?.[0]).toMatch(/obligatoire/);
    expect(errs.referentEmail?.[0]).toMatch(/obligatoire/);
  });

  it("e-mail de contact invalide : message en français sur le bon champ", () => {
    const errs = errorsOf({
      ...base,
      role: "SENIOR",
      trustedPersonName: "Marie",
      trustedPersonEmail: "pas-un-email",
    });
    expect(errs.trustedPersonEmail?.[0]).toBe("Adresse e-mail invalide");
  });

  it("contact avec sa propre adresse : refusé sur le champ du contact", () => {
    const errs = errorsOf({
      ...base,
      role: "JUNIOR",
      referentLastName: "Dupont",
      referentEmail: "Eleve@test.local",
      validatorEmail: "Eleve@test.local",
    });
    expect(errs.referentEmail?.[0]).toMatch(/différente/);
  });

  it("contact complet : accepté", () => {
    const senior = insertUserSchema.safeParse({
      ...base,
      role: "SENIOR",
      trustedPersonName: "Marie",
      trustedPersonEmail: "contact@test.local",
    });
    expect(senior.success).toBe(true);
    const junior = insertUserSchema.safeParse({
      ...base,
      role: "JUNIOR",
      birthDate: "2009-03-02",
      birthPlace: "Pointe-à-Pitre",
      referentLastName: "Dupont",
      referentEmail: "contact@test.local",
    });
    expect(junior.success).toBe(true);
  });
});

describe("lieu de naissance à l'inscription (déclaration d'embauche)", () => {
  const jeune = {
    ...base,
    role: "JUNIOR",
    birthDate: "2009-03-02",
    referentLastName: "Dupont",
    referentEmail: "contact@test.local",
  };

  it("jeune sans lieu de naissance (absent ou espaces) : erreur sur le champ", () => {
    expect(errorsOf(jeune).birthPlace?.[0]).toMatch(/Lieu de naissance requis/);
    expect(errorsOf({ ...jeune, birthPlace: "   " }).birthPlace?.[0]).toMatch(/Lieu de naissance requis/);
  });

  it("senior : lieu de naissance non demandé", () => {
    const errs = errorsOf({ ...base, role: "SENIOR", trustedPersonName: "Marie", trustedPersonEmail: "contact@test.local" });
    expect(errs.birthPlace).toBeUndefined();
  });
});

describe("acceptation des CGU à l'inscription", () => {
  const complet = { ...base, role: "SENIOR", trustedPersonName: "Marie", trustedPersonEmail: "contact@test.local" };

  it("refuse une inscription sans la case cochée, avec l'erreur sur la case", () => {
    for (const acceptTerms of [undefined, false]) {
      const errs = errorsOf({ ...complet, acceptTerms });
      expect(errs.acceptTerms?.[0]).toMatch(/conditions d'utilisation/);
    }
  });

  it("montre aussi les autres erreurs quand la case n'est pas cochée", () => {
    const errs = errorsOf({ ...base, role: "SENIOR", acceptTerms: false });
    expect(errs.acceptTerms).toBeDefined();
    expect(errs.trustedPersonName).toBeDefined();
  });
});
