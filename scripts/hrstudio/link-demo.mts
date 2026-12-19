/* eslint-disable */
// npm run hrstudio:demo-link
// Demo only. Adds sample employees to the HR Studio SAMPLE workspace for the ERP1 demo people (same emails), adds the leave types
// "Casual Leave" and "Sick Leave" there, and then sends the demo's Attendance days and approved leave across (lib/hr-link). Idempotent.
// See HR-LINK-INTEGRATION.md. Run it after: npm run db:reset, npm run hrstudio:demo-create, npm run hrstudio:demo-populate.
import dotenv from "dotenv";
import { resolve } from "node:path";
dotenv.config({ path: ".env.local", quiet: true });
dotenv.config({ path: ".env", quiet: true });
// Loaded after dotenv, because the database clients read their addresses when they are first imported.
const { Store } = await import("../../lib/hrstudio/server/store");
const { openCloudStore } = await import("../../lib/hrstudio/server/cloud-store");
const { isDemoMode, NOT_DEMO_MESSAGE } = await import("../../lib/auth/demo-mode");
if (!isDemoMode()) {
  console.error(NOT_DEMO_MESSAGE);
  process.exit(1);
}
// ERP1: DATABASE_URL is always set (ERP1's own database), so a DATABASE_PATH, when given, is used first (the original's local mode).
const store = process.env.DATABASE_PATH
  ? new Store(resolve(process.env.DATABASE_PATH))
  : process.env.DATABASE_URL || process.env.SUPABASE_DB_URL
    ? await openCloudStore()
    : new Store(resolve("var/hrstudio.sqlite"));
let failed = false;
try {
  const { linkDemoWorkspace } = await import("../../lib/hr-link/demo-link");
  const r = await linkDemoWorkspace(store);
  console.log(`Sample employees added: ${r.added.length ? r.added.join(", ") : "none"}. Already there: ${r.alreadyThere.length}.`);
  if (r.renamed) console.log("The sample company's visible name was changed to the generic one (no third-party name is shown).");
  if (r.leaveTypesAdded.length) console.log(`Leave types added to the sample workspace: ${r.leaveTypesAdded.join(", ")}.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : "Linking the demo failed.");
  failed = true;
} finally {
  await store.close();
}
if (!failed) {
  // A second connection to the same store (the link library opens HR Studio's store itself), after this one is closed.
  const { backfillHrLink } = await import("../../lib/hr-link/backfill");
  const result = await backfillHrLink({});
  console.log(`Sent to HR Studio: ${result.summary}.`);
}
// Let the database handles close before the process ends (an immediate exit can trip a libuv assertion on Windows).
await new Promise((done) => setTimeout(done, 300));
process.exit(failed ? 1 : 0);
