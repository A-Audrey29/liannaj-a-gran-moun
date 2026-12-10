/**
 * Export mensuel des heures des jeunes pour la paie (shared/paie.ts).
 *
 * What matters, in order:
 *  - only closed meetings are paid hours: cancelled / "N'a pas eu lieu"
 *    (CANCELLED) and not-yet-closed (CONFIRMED) are never counted;
 *  - the month is a Guadeloupe month (UTC-4), not a UTC month;
 *  - names and working hours of minors: admins only.
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { resetDatabase, createUser, loginAs, createRelation, anonymousAgent } from "./helpers";
import { prisma } from "../server/prisma";
import { formatHours, gpMonthRange, groupPayrollByJunior, previousMonth } from "../shared/paie";

describe("shared/paie - pure helpers", () => {
  it("bounds a Guadeloupe month in UTC (UTC-4)", () => {
    const { from, toExclusive } = gpMonthRange("2026-11");
    expect(from.toISOString()).toBe("2026-11-01T04:00:00.000Z");
    expect(toExclusive.toISOString()).toBe("2026-12-01T04:00:00.000Z");
  });

  it("rolls December over to January", () => {
    expect(gpMonthRange("2026-12").toExclusive.toISOString()).toBe("2027-01-01T04:00:00.000Z");
    expect(previousMonth("2027-01-03")).toBe("2026-12");
    expect(previousMonth("2026-12-03")).toBe("2026-11");
  });

  it("rejects a malformed month", () => {
    expect(() => gpMonthRange("2026-13")).toThrow();
  });

  it("formats hours as French decimals", () => {
    expect(formatHours(60)).toBe("1");
    expect(formatHours(90)).toBe("1,5");
    expect(formatHours(50)).toBe("0,83");
    expect(formatHours(0)).toBe("0");
  });

  it("groups by junior, sorted by last name, meetings in date order", () => {
    const base = { tasks: [], seniorName: "S", durationMinutes: 60 };
    const juniors = groupPayrollByJunior([
      { ...base, id: "a", scheduledDate: "2026-11-20T14:00:00.000Z", juniorId: "j2", juniorFirstName: "Léa", juniorLastName: "Zébulon" },
      { ...base, id: "b", scheduledDate: "2026-11-15T14:00:00.000Z", juniorId: "j1", juniorFirstName: "Marc", juniorLastName: "Éloi" },
      { ...base, id: "c", scheduledDate: "2026-11-05T14:00:00.000Z", juniorId: "j1", juniorFirstName: "Marc", juniorLastName: "Éloi", durationMinutes: 30 },
    ]);
    expect(juniors.map((j) => j.juniorName)).toEqual(["Marc Éloi", "Léa Zébulon"]);
    expect(juniors[0].totalMinutes).toBe(90);
    expect(juniors[0].meetings.map((m) => m.id)).toEqual(["c", "b"]);
  });
});

describe("GET /api/admin/payroll-hours", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function setup() {
    const admin = await createUser("ADMIN");
    const senior = await createUser("SENIOR", { firstName: "Rose", lastName: "Senior" });
    const junior = await createUser("JUNIOR", { firstName: "Kevin", lastName: "Jeune" });
    const relation = await createRelation(senior.id, junior.id);
    const meeting = (scheduledDate: string, status: string, durationMinutes = 60, tasks: string[] = []) =>
      prisma.intervention.create({
        data: { relationId: relation.id, scheduledDate: new Date(scheduledDate), status: status as any, durationMinutes, tasks },
      });
    return { admin, senior, junior, meeting };
  }

  it("is refused to anonymous users and non-admins", async () => {
    const { senior, junior } = await setup();
    const anon = await anonymousAgent();
    expect((await anon.get("/api/admin/payroll-hours?month=2026-11")).status).toBe(401);
    for (const user of [senior, junior]) {
      const agent = await loginAs(user);
      expect((await agent.get("/api/admin/payroll-hours?month=2026-11")).status).toBe(403);
    }
  });

  it.each(["", "2026-13", "2026-1", "nov"])("rejects month %j", async (month) => {
    const { admin } = await setup();
    const agent = await loginAs(admin);
    const res = await agent.get(`/api/admin/payroll-hours?month=${month}`);
    expect(res.status).toBe(400);
    expect(res.body.errors.month).toBeDefined();
  });

  it("counts closed meetings only, within the Guadeloupe month", async () => {
    const { admin, junior, meeting } = await setup();
    await meeting("2026-11-10T14:00:00Z", "COMPLETED", 60, ["Atelier de cuisine"]);
    await meeting("2026-11-12T14:00:00Z", "COMPLETED_PENDING_FEEDBACK", 30);
    // 30 Nov 23:30 in Guadeloupe = 1 Dec 03:30 UTC: still November.
    await meeting("2026-12-01T03:30:00Z", "COMPLETED", 60);
    // 1 Dec 00:30 in Guadeloupe: December, not counted.
    await meeting("2026-12-01T04:30:00Z", "COMPLETED", 60);
    // Not held, cancelled, never confirmed, not closed yet: not paid.
    await meeting("2026-11-14T14:00:00Z", "CANCELLED", 60);
    await meeting("2026-11-15T14:00:00Z", "PROPOSED", 60);
    await meeting("2026-11-16T14:00:00Z", "CONFIRMED", 60);

    const agent = await loginAs(admin);
    const res = await agent.get("/api/admin/payroll-hours?month=2026-11");
    expect(res.status).toBe(200);
    expect(res.body.month).toBe("2026-11");
    expect(res.body.juniors).toHaveLength(1);
    const row = res.body.juniors[0];
    expect(row.juniorId).toBe(junior.id);
    expect(row.juniorName).toBe("Kevin Jeune");
    expect(row.totalMinutes).toBe(150);
    expect(row.meetings).toHaveLength(3);
    expect(row.meetings[0]).toMatchObject({ seniorName: "Rose Senior", durationMinutes: 60, tasks: ["Atelier de cuisine"] });
    expect(res.body.notClosed).toEqual([
      expect.objectContaining({ juniorName: "Kevin Jeune", seniorName: "Rose Senior", durationMinutes: 60 }),
    ]);
    expect(res.body.notClosed[0].scheduledDate).toBe("2026-11-16T14:00:00.000Z");
  });

  it("drops a meeting the admin declares not held", async () => {
    const { admin, meeting } = await setup();
    const held = await meeting("2026-11-10T14:00:00Z", "COMPLETED", 60);
    const agent = await loginAs(admin);
    expect((await agent.patch(`/api/interventions/${held.id}/not-held`)).status).toBe(200);
    const res = await agent.get("/api/admin/payroll-hours?month=2026-11");
    expect(res.body.juniors).toEqual([]);
  });
});
