import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { JOB_LOCK_IDS } from "../server/lib/job-locks";

describe("verrous des tâches planifiées", () => {
  it("chaque tâche a son propre numéro de verrou", () => {
    const ids = Object.values(JOB_LOCK_IDS);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("aucune tâche ne déclare un numéro de verrou en dur", () => {
    const dir = join(__dirname, "..", "server", "lib");
    const enDur = readdirSync(dir)
      .filter((f) => f.endsWith(".ts") && f !== "job-locks.ts")
      .filter((f) => /_LOCK_ID\s*=\s*\d/.test(readFileSync(join(dir, f), "utf8")));
    expect(enDur).toEqual([]);
  });
});
