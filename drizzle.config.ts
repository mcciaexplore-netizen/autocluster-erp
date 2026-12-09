import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

config({ path: ".env.local" });

// drizzle-kit needs the DIRECT (unpooled) connection. Falls back to DATABASE_URL for local Postgres.
const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) throw new Error("Set DATABASE_URL_UNPOOLED (or DATABASE_URL) in .env.local");

export default defineConfig({
  // The Payment Desk tables (pa_*) live in their own file so they never collide with the core schema.
  schema: ["./db/schema.ts", "./db/schema-payadv.ts"],
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: { url },
});
