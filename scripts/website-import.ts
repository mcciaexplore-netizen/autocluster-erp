/**
 * npm run website:import -- <website data folder> [--csv <Google Form export.csv>] [--dry-run] [--yes]
 *
 * Brings the old website's records into the ERP, once (safe to run twice). The data folder is the
 * website's `.data` folder (db/*.json and uploads/). Shows which database it will write to and asks
 * you to type IMPORT first (unless --yes). --dry-run only counts what would be added.
 */
import { put } from "../lib/storage";
import { createInterface } from "node:readline/promises";
import { blobAuth, blobConfigured } from "../lib/blob";
import { importSummaryLines, importWebsiteData } from "../lib/website-import-run";
import { scriptDb } from "./demo-data";
import { scriptBlobFolder } from "./demo-orders";

function args() {
  const a = process.argv.slice(2);
  const out: { folder?: string; csv?: string; dryRun: boolean; yes: boolean } = { dryRun: false, yes: false };
  for (let i = 0; i < a.length; i++) {
    if (a[i] === "--csv") out.csv = a[++i];
    else if (a[i] === "--dry-run") out.dryRun = true;
    else if (a[i] === "--yes") out.yes = true;
    else if (!a[i].startsWith("--")) out.folder = a[i];
  }
  return out;
}

async function main() {
  const o = args();
  if (!o.folder && !o.csv) {
    console.log("\nUsage: npm run website:import -- <website .data folder> [--csv <google-form.csv>] [--dry-run]\n");
    process.exitCode = 1;
    return;
  }
  const { db, pool, where } = scriptDb();
  try {
    const blobFolder = scriptBlobFolder(process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL);
    console.log(`\n${o.dryRun ? "Checking (nothing will be saved)" : "Importing"} into ${where}.`);
    if (o.folder) console.log(`Website data: ${o.folder}`);
    if (o.csv) console.log(`Google Form export: ${o.csv}`);
    if (!blobConfigured()) console.log("File storage (BLOB_READ_WRITE_TOKEN) isn't set, so attachments will be skipped.");
    if (!o.dryRun && !o.yes) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      const answer = (await rl.question("\nType IMPORT to continue: ")).trim();
      rl.close();
      if (answer !== "IMPORT") {
        console.log("Cancelled. Nothing was changed.");
        process.exitCode = 1;
        return;
      }
    }
    const upload = blobConfigured()
      ? async (blobPath: string, bytes: Buffer, contentType: string) => {
          await put(blobPath, bytes, { access: "private", addRandomSuffix: false, allowOverwrite: true, contentType, ...blobAuth() });
        }
      : null;
    const s = await importWebsiteData(db, { folder: o.folder, csv: o.csv, blobFolder, now: new Date(), dryRun: o.dryRun, upload, log: (l) => console.log(l) });
    console.log("");
    for (const line of importSummaryLines(s, o.dryRun)) console.log(line);
    console.log(o.dryRun ? "\nNothing was saved (dry run)." : "\nDone. Running it again adds only what's new.");
  } finally {
    await pool.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
