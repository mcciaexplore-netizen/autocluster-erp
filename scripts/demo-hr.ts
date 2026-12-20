/**
 * HR Studio demo data (db:reset, db:seed and the demo:load top-up). HR Studio keeps its data in its own "hrstudio" schema of the
 * same database. It loads HR Studio's own fictional sample workspace ("Demo Company"), with its Administrator, HR and Employee
 * accounts; in demo mode each "Try it as" role opens the matching account (lib/hrstudio/sso.ts).
 *
 * Safe to run again (see scripts/demo-kit.ts): when HR Studio already has a workspace it is left exactly as it is (nothing is emptied,
 * renamed or reset). Only on a database just emptied (`fresh`: db:reset, db:seed) are the schema's tables emptied first.
 *
 * It never creates the schema: on a database without it (Preview before db/manual/2026-12-hrstudio.sql was applied) it says so and
 * skips. No password is printed: the demo accounts are reached through the ERP sign-in only.
 */
import type { DB } from "../db/client";
import { sql } from "drizzle-orm";
import { DemoRun, runFor } from "./demo-kit";

const TABLES = ["sessions", "audit", "integration_events", "payroll_expenses", "demo_access", "users", "records", "organizations"];

export async function loadHrDemo(db: DB, url: string, log: (m: string) => void = () => {}, run?: DemoRun) {
  const kit = runFor(db, log, run);
  const has = (await db.execute<{ n: number }>(sql`select count(*)::int as n from pg_tables where schemaname = 'hrstudio' and tablename = 'schema_version'`)).rows[0].n;
  if (!has) {
    kit.skip("hr:workspace", "HR Studio demo workspace", "its hrstudio schema isn't in this database yet; apply db/manual/2026-12-hrstudio.sql first");
    return;
  }
  const workspaces = (await db.execute<{ n: number }>(sql`select count(*)::int as n from hrstudio.organizations`)).rows[0].n;
  if (workspaces && !kit.fresh) {
    await kit.piece("hr:workspace", "HR Studio demo workspace (HR Studio already has a workspace, left as it is)", async () => true, async () => {});
    return;
  }
  let added = false;
  await kit.piece("hr:workspace", "HR Studio demo workspace (Demo Company, with its Administrator, HR and Employee accounts)", async () => false, async () => {
    added = true;
  });
  if (!added) return;
  // A database just emptied: HR Studio's tables are emptied as well, so the sample workspace is the only thing in them.
  if (kit.fresh) await db.execute(sql.raw(`TRUNCATE ${TABLES.map((t) => `hrstudio.${t}`).join(", ")}`));
  const { connectPostgresDatabase } = await import("../lib/hrstudio/server/postgres");
  const { initializeCloudDemo } = await import("../lib/hrstudio/server/cloud-setup");
  // HRSTUDIO_LOCAL_DB: allows the local database on a developer's computer; a Neon address is used as it is.
  const hr = connectPostgresDatabase({ ...process.env, DATABASE_URL: url, HRSTUDIO_LOCAL_DB: "1" });
  try {
    await initializeCloudDemo(hr);
  } finally {
    await hr.close();
  }
  // The same company name as the rest of the demo (Settings > General).
  await db.execute(sql`update hrstudio.organizations set settings = jsonb_set(settings::jsonb, '{name}', to_jsonb((select org_name from settings where id = 1)))::text where exists (select 1 from settings where id = 1)`);
  log("HR Studio: Demo Company workspace with fictional employees, and its Administrator, HR and Employee accounts.");
}
