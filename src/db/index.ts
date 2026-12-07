import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema";
import { env } from "@/lib/env";

declare global {
  var __locgiangPool: Pool | undefined;
}

export const pool =
  globalThis.__locgiangPool ??
  new Pool({
    connectionString: env.DATABASE_URL,
    ssl: /render\.com|sslmode=require/i.test(env.DATABASE_URL)
      ? { rejectUnauthorized: false }
      : undefined,
    max: 20,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });

if (process.env.NODE_ENV !== "production") {
  globalThis.__locgiangPool = pool;
}

export const db = drizzle(pool, { schema });
export type DbClient = typeof db;
export type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
