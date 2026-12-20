/**
 * npm run demo:load -- --dry-run     only looks: says what the module demos WOULD add, and writes nothing.
 * npm run demo:load                  tops up the module demos (Payment Desk, Approvals, HR Studio, CRM, Quotations, Projects, Lab work).
 * npm run demo:load -- --yes         the same, on a database that is not on this computer (it must be asked for in so many words).
 *
 * Safe to run again and again. It never empties a table, never deletes, and never changes a row it did not make; a setting that already
 * has a value is never replaced and a running number is never lowered (the rules are in scripts/demo-kit.ts). Unlike db:reset and
 * db:seed it works on a database that already has data, such as the shared Preview test database. The core demo (customers, orders,
 * planning, venues...) is not touched: that is loaded only into an empty database, by db:seed.
 *
 * The dry run opens a READ-ONLY session, so even a mistake in a loader could not write. It does not print the connection string.
 * Before running it for real on the shared hosted database: make a Neon backup branch of `preview` (named before-demo-load-<date>)
 * and post what will be added on the GitHub Issue first (WHERE-THINGS-ARE.md, "The shared Preview test database").
 */
import { sql } from "drizzle-orm";
import { createDb, createPool } from "../db/client";
import { isDemoMode, NOT_DEMO_MESSAGE } from "../lib/auth/demo-mode";
import "./demo-data"; // loads .env.local (it never replaces a variable that is already set)
import { loadModuleDemos } from "./demo-modules";

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const yes = process.argv.includes("--yes");
  const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (!url) {
    console.error("Set DATABASE_URL_UNPOOLED (or DATABASE_URL) in .env.local first.");
    process.exit(1);
  }
  let local = false;
  try {
    const host = new URL(url).hostname;
    local = host === "localhost" || host === "127.0.0.1";
  } catch {
    // an address that does not parse is treated as remote
  }
  const where = local ? "your LOCAL database" : "a database that is NOT on this computer";
  if (!dryRun) {
    if (!isDemoMode()) {
      console.log(`\n${NOT_DEMO_MESSAGE}\n`);
      process.exitCode = 1;
      return;
    }
    if (!local && !yes) {
      console.log(`\nStopped: this would write to ${where}, and nothing was changed.`);
      console.log("Run it as a dry run first (npm run demo:load -- --dry-run). To write for real, add --yes after the Neon backup branch is made.\n");
      process.exitCode = 1;
      return;
    }
  }

  const pool = createPool(url, 2);
  // A dry run looks only: every connection is made read-only before anything else runs on it.
  if (dryRun) pool.on("connect", (client) => void client.query("set default_transaction_read_only = on"));
  const db = createDb(pool);
  try {
    if (dryRun) {
      const [row] = (await db.execute<{ ro: string }>(sql`select current_setting('transaction_read_only') as ro`)).rows;
      if (row?.ro !== "on") throw new Error("Could not make the database session read-only, so the dry run was stopped before it looked at anything.");
    }
    console.log(`\n${dryRun ? "DRY RUN (read-only, nothing is written) on" : "Topping up the module demos on"} ${where}.\n`);
    const run = await loadModuleDemos(db, url, (m) => console.log(m), { dryRun });
    const c = run.counts;
    console.log(`\n${dryRun ? `Would add ${c.wouldAdd} piece(s)` : `Added ${c.added} piece(s)`}; ${c.present} already there; ${c.skipped} skipped.`);
    if (dryRun) console.log("Nothing was written. Run without --dry-run to add them.\n");
  } finally {
    await pool.end();
  }
}

main().catch((e) => {
  // A database that has not had the latest db/manual files lacks a column or table the demo needs: say so in plain words (nothing was written).
  const code = (e as { cause?: { code?: string } })?.cause?.code;
  if (code === "42703" || code === "42P01") {
    console.error("\nThis database is behind this version of the app: a column or table the demo needs is missing (it has not had the latest db/manual files).");
    console.error("Nothing was written. Bring the database up to date first, then run this again.\n");
  } else console.error(e);
  process.exit(1);
});
