/**
 * npm run onboarding:import -- path/to/AutoCluster-onboarding.xlsx [--apply]
 *
 * Checks every row of the onboarding workbook and prints a plain report. Without --apply nothing is written (a check only); with
 * --apply, a file with no problems is imported (see importer.ts for the order and the writers used). Safe to run again.
 * Refuses to run when DEMO_MODE is true (the demo site), unless --allow-demo is given (for tests only).
 * Database: DATABASE_URL_UNPOOLED / DATABASE_URL (.env.local when neither is set), like the other scripts.
 * HR Studio: DATABASE_PATH (a local SQLite file) when set, otherwise its tables in the same database.
 * Never prints a password or a connection string.
 *
 * Runs with tsx --conditions=react-server, so HR Studio's directory sync (a server-only module) can be used from here.
 */
import { resolve } from "node:path";
import { createAuth } from "../../lib/auth/better-auth";
import { openCloudStore } from "../../lib/hrstudio/server/cloud-store";
import { Store } from "../../lib/hrstudio/server/store";
import { scriptDb } from "../demo-data";
import { formatReport, importOnboarding } from "./importer";

async function openHrStore(): Promise<{ store: Store | null; note?: string }> {
  try {
    if (process.env.DATABASE_PATH) return { store: new Store(resolve(process.env.DATABASE_PATH)) };
    return { store: await openCloudStore() };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // Never echo a connection string.
    return { store: null, note: /postgres(ql)?:\/\//i.test(msg) ? "its database could not be opened" : `its database could not be opened: ${msg}` };
  }
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const allowDemo = args.includes("--allow-demo");
  const file = args.find((a) => !a.startsWith("--"));
  if (!file) {
    console.error("Usage: npm run onboarding:import -- path/to/file.xlsx [--apply]");
    process.exit(2);
  }
  const { db, pool, where } = scriptDb();
  const hr = await openHrStore();
  try {
    console.log(`Onboarding import ${apply ? "(APPLY: writes to" : "(check only, nothing is written to"} ${where}) from ${resolve(file)}\n`);
    const report = await importOnboarding(db, createAuth(db), resolve(file), { apply, allowDemo, hrStore: hr.store, hrNote: hr.note });
    console.log(formatReport(report));
    if (!report.ok) process.exitCode = 1;
  } finally {
    await hr.store?.close().catch(() => {});
    await pool.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
