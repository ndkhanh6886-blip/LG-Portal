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
});

function loadEnv() {
  if (isProd) {
    if (!process.env.DATABASE_URL) {
      throw new Error("FATAL: DATABASE_URL must be explicitly set in production.");
    }
    if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 32) {
      throw new Error(
        "FATAL: SESSION_SECRET must be explicitly set (>= 32 chars) in production."
      );
    }
  }
  return envSchema.parse(process.env);
}

export const env = loadEnv();
