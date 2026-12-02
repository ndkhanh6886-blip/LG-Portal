import { env } from "@/lib/env";
import { runAlertEvaluationSweep } from "@/lib/alerts/alert-engine";
import { logEvent } from "@/lib/http";

/**
 * Node.js-only part of the instrumentation hook: periodic alert sweep.
 * Interval from ALERT_SWEEP_INTERVAL_MIN (0 disables it, e.g. when an external cron runs
 * `npm run alerts:sweep`). Multiple instances are safe thanks to the sweep's advisory lock.
 */
export function startAlertScheduler() {
  if (process.env.NODE_ENV === "test") return;
  const minutes = env.ALERT_SWEEP_INTERVAL_MIN;
  if (!minutes || minutes <= 0) return;

  const globalKey = "__locgiangAlertSweepTimer";
  const g = globalThis as unknown as Record<string, ReturnType<typeof setInterval> | undefined>;
  if (g[globalKey]) return; // dev hot-reload: keep a single timer

  const tick = async () => {
    try {
      const summary = await runAlertEvaluationSweep();
      logEvent("info", "alerts.sweep", summary);
    } catch (err) {
      logEvent("error", "alerts.sweep_failed", { message: (err as Error).message });
    }
  };
  g[globalKey] = setInterval(() => void tick(), minutes * 60_000);
  g[globalKey]?.unref?.();
}
