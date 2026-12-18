/* eslint-disable */
/**
 * Runs while Vercel builds a PRODUCTION version of the live site (see "buildCommand" in vercel.json): gets the HR modules ready in the live
 * database so Attendance, Recruitment and HR Studio work without anyone running SQL by hand.
 *
 *   1. ERP tables (public schema): drizzle/attendance and drizzle/recruitment, and their permissions for the default roles. ADDITIVE and safe to
 *      run again: every statement says IF NOT EXISTS / duplicate_object / ON CONFLICT DO NOTHING; nothing is altered, dropped or overwritten.
 *      One transaction: all of it or none of it. The same transaction fills Attendance's office location (the geofence) with the Auto
 *      Cluster campus when none is set yet (lib/attendance/office-seed.ts); an office HR already chose is never touched.
 *   2. HR Studio's own schema ("hrstudio": its tables, only reachable by the server): lib/hrstudio/database/schema.sql, the same file
 *      `npm run hrstudio:setup-database` runs, but WITHOUT that command's fictional sample workspace. Also IF NOT EXISTS, one transaction.
 *   3. HR Studio's company workspace (named from the organisation profile; no account is created, the first ERP Admin who opens HR Studio
 *      becomes its owner) and, once, the AutoCluster website's Who's Who (15 departments, 42 people). See lib/hrstudio-import/live-setup.ts:
 *      it only imports into a workspace that is still empty and never again after that.
 * If a step fails the build stops with a plain message (no address, no password), so no half-working version is published.
 * The database address is read from the environment only (DATABASE_URL_UNPOOLED, else DATABASE_URL) and never printed.
 *
 * Skipped everywhere else: your computer and Vercel previews. Remove this file and its part of "buildCommand" once the database has it for good.
 * Roll back the ERP tables with drizzle/attendance/0001_attendance.rollback.sql and drizzle/recruitment/0001_recruitment.rollback.sql.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import pg from "pg";
import { seedOfficeIfUnset } from "../lib/attendance/office-seed";
import { upgradeEmployeeEmailIndex } from "../lib/hrstudio-import/schema-upgrade";

if (process.env.VERCEL_ENV !== "production") {
  console.log("HR database setup: skipped (not a production build).");
  process.exit(0);
}

const fail = (message: string): never => {
  console.error(`HR database setup failed, the build is stopped: ${message}`);
  process.exit(1);
};

let url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) fail("no database address is set, so nothing was changed.");
url = url!.replace(/([?&]sslmode=)(require|prefer|verify-ca)\b/, "$1verify-full");
const host = (() => {
  try {
    return new URL(url!).hostname;
  } catch {
    return fail("the database address is not a valid address.");
  }
})();
const local = ["localhost", "127.0.0.1", "::1", ""].includes(host);
const client = new pg.Client({ connectionString: url, ...(!local && !/[?&]sslmode=/.test(url!) ? { ssl: true } : {}), connectionTimeoutMillis: 20_000 });

const MODULE_FILES = [
  "drizzle/attendance/0001_attendance.sql",
  "drizzle/attendance/0002_attendance_permissions.sql",
  "drizzle/recruitment/0001_recruitment.sql",
  "drizzle/recruitment/0002_recruitment_permissions.sql",
];

let companyName = "";
try {
  await client.connect();

  // ---- 1. the ERP tables of Attendance and Recruitment ----------------------------------------------------------------------------
  const need = ["app_users", "roles", "role_permissions", "settings", "activity_log"];
  const have = await client.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ANY($1)`, [need]);
  if (have.rowCount !== need.length) {
    const missing = need.filter((n) => !have.rows.some((r) => r.table_name === n));
    throw new Error(`expected the tables ${need.join(", ")}; missing: ${missing.join(", ")}. This is not the database the HR modules are made for.`);
  }
  await client.query("BEGIN");
  await client.query("SET LOCAL lock_timeout = '10s'");
  for (const file of MODULE_FILES) {
    const text = readFileSync(resolve(file), "utf8");
    const parts = text.split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean);
    for (const part of parts) await client.query(part);
    console.log(`HR database setup: ${file} applied (${parts.length} step${parts.length === 1 ? "" : "s"}).`);
  }
  // Attendance's geofence: the Auto Cluster campus, only while no office is set (never over one HR chose).
  const office = await seedOfficeIfUnset(client);
  console.log(`HR database setup: Attendance office location: ${office.reason}.`);
  await client.query("COMMIT");

  // ---- 2. HR Studio's own schema ---------------------------------------------------------------------------------------------------
  await client.query("BEGIN");
  await client.query("SET LOCAL lock_timeout = '10s'");
  await client.query("SELECT pg_advisory_xact_lock(739214, 1)");
  const schemaSql = readFileSync(resolve("lib/hrstudio/database/schema.sql"), "utf8");
  await client.query(schemaSql);
  // A database whose HR Studio schema is older keeps the old rule that every employee needs a different email, blank ones included.
  if (await upgradeEmployeeEmailIndex(client, schemaSql)) console.log("HR database setup: HR Studio's employee email rule was brought up to date (blank emails are allowed).");
  await client.query("COMMIT");
  const version = await client.query("SELECT version FROM hrstudio.schema_version WHERE id = 1");
  if (Number(version.rows[0]?.version) !== 1) throw new Error("HR Studio's schema has an unexpected version.");
  console.log("HR database setup: HR Studio's schema is in place.");

  const org = await client.query("SELECT org_name FROM settings WHERE id = 1");
  companyName = String(org.rows[0]?.org_name ?? "");
} catch (e) {
  try {
    await client.query("ROLLBACK");
  } catch {
    /* nothing to undo */
  }
  await client.end().catch(() => {});
  fail(`${e instanceof Error ? e.message : String(e)} Nothing of the step that failed was kept.`);
}
await client.end().catch(() => {});

// ---- 3. the company workspace and the one-time Who's Who ----------------------------------------------------------------------------
if (local) {
  console.log("HR database setup: the database is on this computer, so HR Studio's workspace step is skipped (HR Studio only connects to Neon or Supabase).");
  process.exit(0);
}
const { connectPostgresDatabase } = await import("../lib/hrstudio/server/postgres");
const { Store } = await import("../lib/hrstudio/server/store");
const { ensureCompanyWorkspace, seedWhosWhoOnce } = await import("../lib/hrstudio-import/live-setup");
const db = connectPostgresDatabase({ ...process.env, DATABASE_URL: url } as NodeJS.ProcessEnv);
const store = new Store(db);
try {
  const ws = await ensureCompanyWorkspace(store, companyName);
  console.log(`HR database setup: HR Studio's company workspace ${ws.created ? "was created" : "was already there"}.`);
  const file = JSON.parse(readFileSync(resolve("scripts/hrstudio/data/autocluster-whos-who.json"), "utf8"));
  const seeded = await seedWhosWhoOnce(store, ws, file);
  if (seeded.done) {
    const r = seeded.report;
    const count = (a: string) => r.people.filter((p) => p.action === a).length;
    console.log(`HR database setup: Who's Who imported: ${count("create")} employees created, ${r.departments.after.length} departments, ${count("error")} not accepted.`);
    if (count("error")) throw new Error(`${count("error")} people were not accepted by HR Studio.`);
  } else console.log(`HR database setup: Who's Who not imported: ${seeded.reason}.`);
} catch (e) {
  await store.close().catch(() => {});
  fail(`HR Studio's workspace step: ${e instanceof Error ? e.message : String(e)}`);
}
await store.close().catch(() => {});
console.log("HR database setup: done.");
