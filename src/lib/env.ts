import { z } from "zod";

const isBuildPhase = process.env.NEXT_PHASE === "phase-production-build";
const isProd = process.env.NODE_ENV === "production" && !isBuildPhase;

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_TIMEZONE: z.string().default("Asia/Ho_Chi_Minh"),
  DATABASE_URL: z
    .string()
    .min(1, "DATABASE_URL is required")
    .default("postgresql://locgiang:locgiang_dev_password_change_me@localhost:5432/locgiang_erp"),
  SESSION_SECRET: z
    .string()
    .min(32, "SESSION_SECRET must be at least 32 characters")
    .default("dev-only-insecure-session-secret-change-in-production-64chars"),
  UPLOAD_STORAGE_DIR: z.string().default("./storage/private_uploads"),
  MAX_UPLOAD_SIZE_MB: z.coerce.number().int().min(1).max(100).default(25),
  /** Minutes between automatic alert sweeps (0 disables the in-process scheduler). */
  ALERT_SWEEP_INTERVAL_MIN: z.coerce.number().int().min(0).max(1440).default(15),
});

/** Placeholder / known-dev values that must never reach production. */
const FORBIDDEN_SECRET_PATTERNS = [/REPLACE_WITH/i, /CHANGE_ME/i, /dev-only/i, /insecure/i, /^(.)\1+$/];

function loadEnv() {
  if (isProd) {
    if (!process.env.DATABASE_URL) {
      throw new Error("FATAL: DATABASE_URL must be explicitly set in production.");
    }
    if (/CHANGE_ME|locgiang_dev_password/i.test(process.env.DATABASE_URL)) {
      throw new Error("FATAL: DATABASE_URL still uses the example/dev password in production.");
    }
    const secret = process.env.SESSION_SECRET ?? "";
    if (secret.length < 32) {
      throw new Error(
        "FATAL: SESSION_SECRET must be explicitly set (>= 32 chars) in production."
      );
    }
    if (FORBIDDEN_SECRET_PATTERNS.some((re) => re.test(secret))) {
      throw new Error(
        "FATAL: SESSION_SECRET is a placeholder/dev value. Generate one with: openssl rand -hex 32"
      );
    }
  }
  return envSchema.parse(process.env);
}

export const env = loadEnv();
