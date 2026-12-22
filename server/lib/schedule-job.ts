/**
 * Lance une tâche de fond tout de suite, puis à intervalle régulier.
 *
 * Toute erreur est journalisée, jamais propagée : une promesse rejetée sans
 * `.catch` arrête Node (exit 1). Le 2026-12-20, la base Neon a refusé les
 * connexions (quota dépassé) ; les rappels lancés au démarrage ont planté le
 * processus à chaque redémarrage, et Render a suspendu le service. Une tâche
 * de fond en échec ne doit jamais faire tomber le site.
 */
export function scheduleJob(
  name: string,
  job: () => Promise<unknown>,
  intervalMs: number,
): NodeJS.Timeout {
  const run = () => {
    // try/catch en plus du .catch : couvre aussi une tâche qui lève avant
    // de renvoyer sa promesse.
    try {
      job().catch((err) => console.error(`[${name}] Échec de la tâche :`, err));
    } catch (err) {
      console.error(`[${name}] Échec de la tâche :`, err);
    }
  };
  run();
  return setInterval(run, intervalMs);
}
