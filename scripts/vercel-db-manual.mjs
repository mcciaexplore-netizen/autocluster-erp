// Vercel builds only: bring the Vercel database (Preview or Production) up to date with db/manual, AFTER `next build` succeeded.
//
// Runs from vercel.json's buildCommand (`npm run build && node scripts/vercel-db-manual.mjs`): a build that fails (a type error,
// say) never reaches this step, so the database only gets a branch's files once that branch builds. Vercel serves the new
// deployment only after the whole build command has finished, so the files are in before the new code answers anyone.
//
// The AWS image is built by the Dockerfile with `npm run build`, which never runs this, and it refuses to run anywhere
// that isn't a Vercel build or that says APP_ENV=live. On AWS, database changes still happen by hand, only when Pratik
// says "put X live".
//
// WHICH BUILDS: Vercel Production, and Preview builds of the branch `preview` only. Vercel builds every pushed branch, and they all share one
// Preview database, so any other branch (or a build with no branch name) is skipped: it logs that and the build carries on. A branch's files
// reach the shared database when the branch is on `preview`. Until then its deployment runs against a database without them.
//
// What it does, in db/manual/ORDER.txt order: each file not yet listed in the table db_manual_applied is run once, then
// listed there (file name, when, which commit and branch, Preview or Production). Files are additive and never edited
// once applied: a change to an applied file goes in a new file. A file that fails stops the build, so that deployment is never
// served against a database it doesn't match. Two builds at once wait for each other (an advisory lock).
//
// db_manual_applied was filled in by hand on 19 Dec 2026 for both Vercel databases with the files they already had.
// A database without that table is refused: nobody knows which files it has had. The table, made by hand:
//   CREATE TABLE db_manual_applied (file text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now(), env text, git_ref text, git_sha text);
import { readFileSync } from "node:fs";
import pg from "pg";

const env = process.env;
if (env.VERCEL !== "1" || !env.VERCEL_ENV) {
  console.log("db/manual: not a Vercel build, nothing to do.");
  process.exit(0);
}
if (env.APP_ENV === "live") {
  console.error("db/manual: APP_ENV=live. This step never touches the real ERP's database.");
  process.exit(1);
}
if (env.VERCEL_ENV !== "production" && env.VERCEL_GIT_COMMIT_REF !== "preview") {
  console.log(`db/manual skipped on branch ${env.VERCEL_GIT_COMMIT_REF || "(no name)"}`);
  process.exit(0);
}
const url = env.DATABASE_URL_UNPOOLED || env.DATABASE_URL;
if (!url) {
  console.error("db/manual: no DATABASE_URL on this Vercel build.");
  process.exit(1);
}

const order = readFileSync("db/manual/ORDER.txt", "utf8")
  .split("\n")
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith("#"));

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  await client.query("SELECT pg_advisory_lock(hashtext('db_manual_applied'))");
  const { rows: t } = await client.query("SELECT to_regclass('public.db_manual_applied') IS NOT NULL AS ok");
  if (!t[0].ok) {
    console.error("db/manual: this database has no db_manual_applied table, so it isn't known which files it has had. Ask Pratik.");
    process.exit(1);
  }
  const { rows } = await client.query("SELECT file FROM db_manual_applied");
  const done = new Set(rows.map((r) => r.file));
  const todo = order.filter((f) => !done.has(f));
  console.log(`db/manual (${env.VERCEL_ENV}, ${env.VERCEL_GIT_COMMIT_REF ?? "?"}): ${order.length} files listed, ${todo.length} new.`);
  for (const file of todo) {
    const sql = readFileSync(`db/manual/${file}`, "utf8");
    try {
      await client.query(sql);
    } catch (e) {
      await client.query("ROLLBACK").catch(() => {});
      console.error(`db/manual: ${file} failed: ${e.message}`);
      process.exit(1);
    }
    await client.query("INSERT INTO db_manual_applied (file, env, git_ref, git_sha) VALUES ($1, $2, $3, $4) ON CONFLICT (file) DO NOTHING", [
      file,
      env.VERCEL_ENV,
      env.VERCEL_GIT_COMMIT_REF ?? null,
      env.VERCEL_GIT_COMMIT_SHA ?? null,
    ]);
    console.log(`db/manual: applied ${file}`);
  }
} finally {
  await client.query("SELECT pg_advisory_unlock(hashtext('db_manual_applied'))").catch(() => {});
  await client.end();
}
