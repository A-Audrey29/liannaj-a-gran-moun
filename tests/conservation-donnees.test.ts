/**
 * Purge automatique promise par la politique de confidentialité :
 * signalements traités et réponses NPS supprimés après 24 mois.
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { resetDatabase, createUser } from "./helpers";
import { prisma } from "../server/prisma";
import { purgeExpiredData } from "../server/lib/retention";
import { retentionCutoff } from "../shared/retention";

beforeEach(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await prisma.$disconnect();
});

const NOW = new Date("2026-11-30T12:00:00Z");
const monthsAgo = (m: number) => {
  const d = new Date(NOW);
  d.setUTCMonth(d.getUTCMonth() - m);
  return d;
};

describe("purgeExpiredData", () => {
  it("supprime les signalements traités il y a plus de 24 mois, garde les autres", async () => {
    const user = await createUser("SENIOR");
    const base = { reporterId: user.id, reason: "INAPPROPRIATE", message: "test" };
    const ancien = await prisma.report.create({ data: { ...base, status: "HANDLED", handledAt: monthsAgo(25) } });
    const recent = await prisma.report.create({ data: { ...base, status: "HANDLED", handledAt: monthsAgo(23) } });
    // Still open, even if very old: a human has not looked at it yet.
    const ouvert = await prisma.report.create({ data: { ...base, createdAt: monthsAgo(36) } });
    // Money trail: never purged here.
    const paiement = await prisma.report.create({
      data: { ...base, reason: "PAYMENT_NOT_CREDITED", status: "HANDLED", handledAt: monthsAgo(30) },
    });

    const result = await purgeExpiredData(NOW);

    expect(result.reports).toBe(1);
    const restants = (await prisma.report.findMany()).map((r) => r.id).sort();
    expect(restants).toEqual([recent.id, ouvert.id, paiement.id].sort());
    expect(restants).not.toContain(ancien.id);
  });

  it("supprime les réponses NPS de plus de 24 mois, et une note 0 récente reste", async () => {
    const user = await createUser("SENIOR");
    await prisma.npsResponse.create({ data: { userId: user.id, role: "SENIOR", score: 9, createdAt: monthsAgo(25) } });
    const recente = await prisma.npsResponse.create({ data: { userId: user.id, role: "SENIOR", score: 0, createdAt: monthsAgo(1) } });

    const result = await purgeExpiredData(NOW);

    expect(result.nps).toBe(1);
    expect((await prisma.npsResponse.findMany()).map((r) => r.id)).toEqual([recente.id]);
  });

  it("ne supprime rien de plus à la deuxième passe", async () => {
    const user = await createUser("SENIOR");
    await prisma.report.create({
      data: { reporterId: user.id, reason: "X", message: "", status: "HANDLED", handledAt: monthsAgo(25) },
    });
    await purgeExpiredData(NOW);
    expect(await purgeExpiredData(NOW)).toEqual({ reports: 0, nps: 0 });
  });

  it("calcule la date limite en mois calendaires", () => {
    expect(retentionCutoff(24, NOW).toISOString()).toBe("2024-11-30T12:00:00.000Z");
  });
});
