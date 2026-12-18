import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";
import { ALLOW_FLAG, drizzleCommand, remoteChangeRefusal } from "./lib/db-guard";

// Read before .env.local is loaded, so only a value typed for this one run counts.
const allowRemote = process.env[ALLOW_FLAG];

config({ path: ".env.local" });

// drizzle-kit needs the DIRECT (unpooled) connection. Falls back to DATABASE_URL for local Postgres.
const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) throw new Error("Set DATABASE_URL_UNPOOLED (or DATABASE_URL) in .env.local");

// push / migrate / drop may only touch a database on this computer, unless ALLOW_REMOTE_DB_CHANGES=yes for this run.
const refusal = remoteChangeRefusal(drizzleCommand(process.argv), url, allowRemote);
if (refusal) {
  console.error(`\n${refusal}\n`);
  process.exit(1);
}

export default defineConfig({
  // The Payment Desk tables (pa_*), the Approvals tables, the Attendance tables (att_*, hr_notifications) and the Recruitment tables (rec_*) each live in
  // their own file so they never collide with the core schema. hr_notifications (shared by the HR modules) is defined in schema-attendance.ts only.
  schema: ["./db/schema.ts", "./db/schema-payadv.ts", "./db/schema-approvals.ts", "./db/schema-attendance.ts", "./db/schema-recruitment.ts"],
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: { url },
});
