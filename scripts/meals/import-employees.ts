/**
 * npm run meals:import-employees -- <meal-employees.jsonl | s3://bucket/key> [--apply [--delete-source]]
 *
 * Adds the meal app's employees to the ERP as people without sign-in (see employees.ts for the rules). The ERP never connects
 * to the meal app's database: the file is made on the meal app's server by scripts/meals/export-employees.sql (one read-only
 * SELECT, with the meal app's existing login; the command is in that file's header and in AWS-SETUP.md 10d), copied to a
 * private S3 path, and read here.
 *
 *   (no --apply)      check every line and show what would be added; nothing is written
 *   --apply           add them (a file with any bad line is refused, nothing written); running it again changes nothing
 *   --delete-source   with --apply only, and only after a successful import: delete the file (the local file, or EVERY version
 *                     and delete marker of the s3:// object: the bucket keeps old versions, so a plain delete would leave a copy)
 *   --allow-demo      tests only: run although DEMO_MODE is true (otherwise refused)
 *
 * S3: credentials from the default AWS chain (the server's role); region S3_REGION / AWS_REGION, else ap-south-1.
 * The ERP's database: as the other scripts (DATABASE_URL_UNPOOLED / DATABASE_URL); HR Studio: DATABASE_PATH, else its tables there.
 * Never prints a connection string or a password.
 */
import { readFile, stat, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createAuth } from "../../lib/auth/better-auth";
import { openCloudStore } from "../../lib/hrstudio/server/cloud-store";
import { Store } from "../../lib/hrstudio/server/store";
import { scriptDb } from "../demo-data";
import { deleteAllVersions } from "../../lib/meals/s3-delete";
import { formatMealReport, importMealEmployees, MAX_EXPORT_BYTES, parseMealExport } from "./employees";

type Source = { kind: "s3"; bucket: string; key: string; label: string } | { kind: "file"; path: string; label: string };

function sourceOf(arg: string): Source {
  if (/^s3:\/\//i.test(arg)) {
    const m = /^s3:\/\/([^/]+)\/(.+)$/i.exec(arg);
    if (!m) throw new Error("An S3 address looks like s3://bucket/path/meal-employees.jsonl");
    return { kind: "s3", bucket: m[1], key: m[2], label: arg };
  }
  const path = resolve(arg);
  return { kind: "file", path, label: path };
}

const s3 = () => new S3Client({ region: process.env.S3_REGION || process.env.AWS_REGION || "ap-south-1" });

async function readSource(src: Source): Promise<string> {
  if (src.kind === "file") {
    if ((await stat(src.path)).size > MAX_EXPORT_BYTES) throw new Error("The file is bigger than 20 MB: is it the right file?");
    return readFile(src.path, "utf8");
  }
  const res = await s3().send(new GetObjectCommand({ Bucket: src.bucket, Key: src.key }));
  if ((res.ContentLength ?? 0) > MAX_EXPORT_BYTES) throw new Error("The file is bigger than 20 MB: is it the right file?");
  if (!res.Body) throw new Error("The S3 object is empty.");
  return res.Body.transformToString("utf-8");
}

async function deleteSource(src: Source): Promise<number> {
  if (src.kind === "file") {
    await unlink(src.path);
    return 1;
  }
  return deleteAllVersions(s3(), src.bucket, src.key);
}

/** An error without connection strings in it. */
const safe = (e: unknown) => (e instanceof Error ? `${(e as { name?: string }).name && e.name !== "Error" ? `${e.name}: ` : ""}${e.message}` : String(e)).replace(/(postgres(ql)?|mysql):\/\/\S+/gi, "$1://***");

async function openHrStore(): Promise<{ store: Store | null; note?: string }> {
  try {
    if (process.env.DATABASE_PATH) return { store: new Store(resolve(process.env.DATABASE_PATH)) };
    return { store: await openCloudStore() };
  } catch {
    return { store: null, note: "its database could not be opened" };
  }
}

const USAGE = "Usage: npm run meals:import-employees -- <meal-employees.jsonl | s3://bucket/key> [--apply [--delete-source]]";

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const del = args.includes("--delete-source");
  const allowDemo = args.includes("--allow-demo");
  const unknown = args.filter((a) => a.startsWith("--") && !["--apply", "--delete-source", "--allow-demo"].includes(a));
  const file = args.find((a) => !a.startsWith("--"));
  if (!file || unknown.length) {
    console.error(unknown.length ? `Unknown option: ${unknown.join(" ")}\n${USAGE}` : USAGE);
    process.exit(2);
  }
  if (del && !apply) {
    console.error("--delete-source only works together with --apply (the file is deleted after a successful import).");
    process.exit(2);
  }
  const src = sourceOf(file);
  let text: string;
  try {
    text = await readSource(src);
  } catch (e) {
    console.error(`Could not read ${src.label}: ${safe(e)}`);
    process.exit(1);
  }
  const parsed = parseMealExport(text);
  if (parsed.problems.length) {
    console.error(`${src.label}: ${parsed.problems.length} problem${parsed.problems.length === 1 ? "" : "s"}, nothing was imported:`);
    for (const p of parsed.problems.slice(0, 50)) console.error(`  ${p}`);
    if (parsed.problems.length > 50) console.error(`  ... and ${parsed.problems.length - 50} more`);
    process.exit(1);
  }

  const { db, pool, where } = scriptDb();
  const hr = await openHrStore();
  try {
    console.log(`Meal app employees from ${src.label} ${apply ? "(APPLY: writes to" : "(check only, nothing is written to"} ${where})\n`);
    const report = await importMealEmployees(db, createAuth(db), parsed, { apply, allowDemo, hrStore: hr.store, hrNote: hr.note });
    console.log(formatMealReport(report));
    if (!report.ok) {
      process.exitCode = 1;
      if (del) console.log(`\nThe file was NOT deleted (the import did not finish cleanly): ${src.label}`);
    } else if (del) {
      try {
        const n = await deleteSource(src);
        console.log(`\nDeleted ${src.label}${src.kind === "s3" ? ` (all ${n} saved versions)` : ""}.`);
      } catch (e) {
        process.exitCode = 1;
        console.error(`\nImported, but could not delete ${src.label}: ${safe(e)}. Please delete it by hand.`);
      }
    }
  } finally {
    await hr.store?.close().catch(() => {});
    await pool.end();
  }
}

main().catch((e) => {
  console.error(safe(e));
  process.exit(1);
});
