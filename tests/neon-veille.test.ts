/**
 * Panne du 2026-12-20 : Neon (offre gratuite) a épuisé son quota de calcul,
 * puis le serveur a planté en boucle et Render l'a suspendu.
 *
 * - La sonde /api/health ne doit pas toucher la base : appelée toutes les
 *   quelques secondes par Render, elle empêchait Neon de se mettre en veille.
 * - Une tâche de fond en échec ne doit jamais arrêter le processus.
 */
import { describe, it, expect, vi, afterEach, afterAll } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import request from "supertest";
import { getApp } from "./helpers";
import { pool } from "../server/db";
import { prisma } from "../server/prisma";
import { scheduleJob } from "../server/lib/schedule-job";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("sonde de santé", () => {
  it("/api/health répond 200 sans aucune requête à la base", async () => {
    const app = await getApp();
    const query = vi.spyOn(pool, "query");
    const connect = vi.spyOn(pool, "connect");

    const res = await request(app).get("/api/health");

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
    expect(query).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  it("/api/health reste à 200 même si la base refuse les connexions", async () => {
    const app = await getApp();
    vi.spyOn(pool, "query").mockRejectedValue(new Error("quota exceeded") as never);

    const res = await request(app).get("/api/health");

    expect(res.status).toBe(200);
  });

  it("/api/health/db vérifie vraiment la base", async () => {
    const app = await getApp();
    const ok = await request(app).get("/api/health/db");
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ status: "ok", database: "up" });

    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(pool, "query").mockRejectedValue(new Error("quota exceeded") as never);
    const down = await request(app).get("/api/health/db");
    expect(down.status).toBe(503);
    expect(down.body).toEqual({ status: "error", database: "down" });
  });
});

describe("scheduleJob", () => {
  it("une tâche qui rejette est journalisée, sans rejet non géré", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const timer = scheduleJob("TEST", () => Promise.reject(new Error("quota exceeded")), 60_000);
      clearInterval(timer);
      // Laisse passer le tour de boucle où Node signalerait un rejet non géré.
      await new Promise((r) => setTimeout(r, 20));

      expect(unhandled).not.toHaveBeenCalled();
      expect(errors).toHaveBeenCalledWith("[TEST] Échec de la tâche :", expect.any(Error));
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });

  it("une tâche qui lève avant sa promesse ne remonte pas", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const job = () => {
      throw new Error("boom");
    };
    expect(() => clearInterval(scheduleJob("TEST", job as never, 60_000))).not.toThrow();
  });

  it("lance la tâche tout de suite, puis à chaque intervalle", () => {
    vi.useFakeTimers();
    const job = vi.fn().mockResolvedValue(undefined);

    const timer = scheduleJob("TEST", job, 1000);
    expect(job).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(2000);
    expect(job).toHaveBeenCalledTimes(3);
    clearInterval(timer);
  });

  it("server/index.ts ne lance aucune tâche sans scheduleJob", () => {
    const source = readFileSync(join(__dirname, "..", "server", "index.ts"), "utf8");
    expect(source).not.toMatch(/setInterval\(/);
    expect(source).not.toMatch(/^\s*check\w+\(\);?\s*$/m);
  });
});
