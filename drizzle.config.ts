import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: "./src/db/schema/index.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    url: process.env.DATABASE_URL ?? "postgresql://locgiang:locgiang_dev_pass@localhost:5432/locgiang_erp",
  },
  strict: true,
  verbose: true,
});
