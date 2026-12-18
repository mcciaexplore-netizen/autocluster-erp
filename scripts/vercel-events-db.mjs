/**
 * Runs while Vercel builds a PRODUCTION version of the live site with Events: adds what the Events module and its page editor
 * need to the live database (the tables `events`, `event_pages` and `event_posters`, the fee column on `events`, and the Events permissions for the default roles).
 * It only adds things, it never changes or removes anything, and it is safe to run again: the five SQL files it runs
 * (drizzle/events/0001..0005; 0005 adds the Venues "meal included" column) say IF NOT EXISTS / ON CONFLICT DO NOTHING everywhere, and all of it happens in one transaction.
 * If anything fails the build stops, so no half-working version is published.
 *
 * Runs for production builds, and for builds of the Git branch called "preview" (the Vercel preview site), where the same
 * additive changes go into the preview site's own database. A preview build never fails because of this step: if something is
 * wrong it says so in the build log and carries on, so the preview still gets built. Production stays strict (it stops).
 * Skipped everywhere else: your computer and other branches' previews.
 * Remove this file, and "buildCommand" in vercel.json, once the Events tables are in the database for good.
 */
import { readFileSync } from "node:fs";
import pg from "pg";

const isProduction = process.env.VERCEL_ENV === "production";
const isPreviewBranch = process.env.VERCEL_ENV === "preview" && process.env.VERCEL_GIT_COMMIT_REF === "preview";
if (!isProduction && !isPreviewBranch) {
  console.log("Events database changes: skipped (not a production or preview-branch build).");
  process.exit(0);
}
/** What a problem does to the build: production stops; the preview site is built anyway. */
const failure = isProduction ? 1 : 0;

let url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) {
  console.error(`Events database changes: no database address is set, so nothing was changed.${isProduction ? " Stopping the build." : " Continuing the preview build."}`);
  process.exit(failure);
}
// Same connection rules as the app (db/client.ts): Neon needs SSL.
url = url.replace(/([?&]sslmode=)(require|prefer|verify-ca)\b/, "$1verify-full");
const local = ["localhost", "127.0.0.1", "::1", ""].includes(new URL(url).hostname);
const client = new pg.Client({ connectionString: url, ...(!local && !/[?&]sslmode=/.test(url) ? { ssl: true } : {}), connectionTimeoutMillis: 20_000 });

const FILES = ["0001_events.sql", "0002_events_permissions.sql", "0003_event_pages.sql", "0004_event_cards.sql", "0005_venue_meal.sql"];

try {
  await client.connect();
  // The tables the Events tables link to must already be there; if not, this is not the database we expect.
  const need = ["app_users", "roles", "role_permissions", "settings", "activity_log"];
  const have = await client.query(`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ANY($1)`, [need]);
  if (have.rowCount !== need.length) {
    const missing = need.filter((n) => !have.rows.some((r) => r.table_name === n));
    throw new Error(`Expected the tables ${need.join(", ")}; missing: ${missing.join(", ")}.`);
  }

  await client.query("BEGIN");
  // Never hold anything up: give up if a table is busy for more than 10 seconds.
  await client.query("SET LOCAL lock_timeout = '10s'");
  for (const file of FILES) {
    const text = readFileSync(new URL(`../drizzle/events/${file}`, import.meta.url), "utf8");
    const parts = text.split("--> statement-breakpoint").map((s) => s.trim()).filter(Boolean);
    for (const part of parts) await client.query(part);
    console.log(`Events database changes: ${file} applied (${parts.length} step${parts.length === 1 ? "" : "s"}).`);
  }
  await client.query("COMMIT");
  console.log("Events database changes: done.");
} catch (e) {
  try {
    await client.query("ROLLBACK");
  } catch {
    /* nothing to undo */
  }
  console.error(`Events database changes failed, nothing was changed: ${e instanceof Error ? e.message : String(e)}${isProduction ? "" : " (continuing the preview build)"}`);
  process.exitCode = failure;
} finally {
  await client.end().catch(() => {});
}
