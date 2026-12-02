import "dotenv/config";
import { pool } from "./index";
import { runAlertEvaluationSweep } from "@/lib/alerts/alert-engine";

/**
 * One-shot alert sweep for cron / systemd timers (npm run alerts:sweep).
 * Safe to run concurrently with the in-process scheduler: the sweep takes an advisory lock.
 */
async function main() {
  const summary = await runAlertEvaluationSweep();
  console.log(JSON.stringify({ level: "info", event: "alerts.sweep", ...summary }));
}

main()
  .then(() => pool.end())
  .catch(async (err) => {
    console.error(JSON.stringify({ level: "error", event: "alerts.sweep_failed", message: (err as Error).message }));
    await pool.end();
    process.exit(1);
  });
