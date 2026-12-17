/**
 * Runs while Vercel builds the PREVIEW of the branch "feature/events-page-editor": adds what the Events module and its page editor
 * need to that preview's database (the tables `events` and `event_pages`, and the Events permissions for the default roles).
 * It only adds things, it never changes or removes anything, and it is safe to run again: the three SQL files it runs
 * (drizzle/events/0001..0003) say IF NOT EXISTS / ON CONFLICT DO NOTHING everywhere, and all of it happens in one transaction.
 * If anything fails the build stops, so no half-working preview is published.
 *
 * Skipped everywhere else: your computer, the live (production) build, other branches' previews, and the AWS image build.
 * Remove this file, and "buildCommand" in vercel.json, once the Events tables are in the database for good.
 */
import { readFileSync } from "node:fs";
import pg from "pg";

const BRANCH = "feature/events-page-editor";
if (process.env.VERCEL_ENV !== "preview" || process.env.VERCEL_GIT_COMMIT_REF !== BRANCH) {
  console.log("Events database changes: skipped (only the preview build of the Events branch runs them).");
  process.exit(0);
}

let url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) {
  console.error("Events database changes: no database address is set, so nothing was changed. Stopping the build.");
  process.exit(1);
}
// Same connection rules as the app (db/client.ts): Neon needs SSL.
url = url.replace(/([?&]sslmode=)(require|prefer|verify-ca)\b/, "$1verify-full");
const local = ["localhost", "127.0.0.1", "::1", ""].includes(new URL(url).hostname);
const client = new pg.Client({ connectionString: url, ...(!local && !/[?&]sslmode=/.test(url) ? { ssl: true } : {}), connectionTimeoutMillis: 20_000 });

const FILES = ["0001_events.sql", "0002_events_permissions.sql", "0003_event_pages.sql"];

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
  console.error(`Events database changes failed, nothing was changed: ${e instanceof Error ? e.message : String(e)}`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
