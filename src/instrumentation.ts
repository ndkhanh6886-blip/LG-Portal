/**
 * Next.js instrumentation hook. The Node-only scheduler lives in instrumentation-node.ts and is
 * imported inside a NEXT_RUNTIME === "nodejs" branch, which the bundler resolves at compile time,
 * so the database driver is never bundled for the edge runtime.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startAlertScheduler } = await import("./instrumentation-node");
    startAlertScheduler();
  }
}
