/* eslint-disable */
// npm run hrstudio:import-whos-who -- [--workspace erpone] [--apply] [--list] [--emails people.json] [--keep-other-departments] [--no-notes]
//
// Puts the Who's Who of the AutoCluster website (scripts/hrstudio/data/autocluster-whos-who.json, read 2026-12-17) into HR Studio's company
// workspace: the 15 departments, and one employee per person (a person the website gives only a shared mailbox is created with an EMPTY
// email; --emails people.json fills an empty email later, and only that). DRY RUN unless --apply: it does all the work inside one database transaction and
// rolls it back, so the report is exactly what --apply would do. Never creates a workspace, never touches the sample workspace (mccia-demo).
// Where the HR Studio database is: DATABASE_PATH (a local SQLite file) if set, else DATABASE_URL / SUPABASE_DB_URL (the "hrstudio" schema).
// There is no default file: you always see "Target:" first. See ACDRI-PEOPLE-IMPORT.md.
import dotenv from "dotenv";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
dotenv.config({ path: ".env.local", quiet: true });
dotenv.config({ path: ".env", quiet: true });
// Loaded after dotenv, because the database clients read their addresses when they are first imported.
const { Store } = await import("../../lib/hrstudio/server/store");
const { openCloudStore } = await import("../../lib/hrstudio/server/cloud-store");
const plan = await import("../../lib/hrstudio-import/whos-who-plan");
const apply = await import("../../lib/hrstudio-import/whos-who-apply");

const args = process.argv.slice(2);
const flag = (name: string) => args.includes(`--${name}`);
const value = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const known = new Set(["--apply", "--list", "--workspace", "--emails", "--keep-other-departments", "--no-notes"]);
const unknown = args.filter((a, i) => a.startsWith("--") && !known.has(a));
if (unknown.length) {
  console.error(`Unknown option: ${unknown.join(", ")}.`);
  process.exit(2);
}
const slug = value("workspace") ?? "erpone";
const doApply = flag("apply");

// The page's own section sizes (read 2026-12-17): the data file must reproduce them.
const EXPECTED_AS_LISTED = [1, 7, 11, 3, 7, 3, 3, 4, 4, 2, 3, 2, 3, 2, 2];

let target: string;
let store: InstanceType<typeof Store>;
if (process.env.DATABASE_PATH) {
  store = new Store(resolve(process.env.DATABASE_PATH));
  target = `SQLite file ${resolve(process.env.DATABASE_PATH)}`;
} else if (process.env.DATABASE_URL || process.env.SUPABASE_DB_URL) {
  store = await openCloudStore();
  let host = "the configured server";
  try {
    host = new URL(process.env.DATABASE_URL || process.env.SUPABASE_DB_URL || "").host;
  } catch {}
  target = `Postgres "hrstudio" schema on ${host}`;
} else {
  console.error("No HR Studio database is configured. Set DATABASE_PATH (a local HR Studio SQLite file) or DATABASE_URL, then run again.");
  process.exit(2);
}

let exitCode = 0;
try {
  const file = JSON.parse(readFileSync(resolve("scripts/hrstudio/data/autocluster-whos-who.json"), "utf8"));
  const problems = plan.checkFile(file);
  if (problems.length) {
    console.error(`The data file is not consistent:\n  ${problems.join("\n  ")}`);
    process.exit(2);
  }
  console.log(doApply ? "Who's Who import: APPLY (writes to HR Studio)" : "Who's Who import: DRY RUN (nothing is written; add --apply to write)");
  console.log(`Target: ${target}`);
  const ws = await apply.findWorkspace(store, slug);
  if (!ws) {
    console.error(`Workspace "${slug}" was not found. This command never creates one: open HR Studio once as an ERP Admin (that creates it), then run again.`);
    process.exit(1);
  }
  await apply.assertCompanyWorkspace(store, ws);

  if (flag("list")) {
    const rows = await apply.listImported(store, ws.id);
    console.log(`Employees created by this import in "${slug}": ${rows.length}`);
    for (const r of rows) console.log(`  ${r.name} | ${r.department} | ${r.email || "(no email)"} | ${r.status}${r.editedSince ? " | changed since the import" : ""}`);
    if (!doApply && !flag("emails")) process.exit(0);
  }

  const emails = value("emails") ? JSON.parse(readFileSync(resolve(value("emails")!), "utf8")) : undefined;
  const report = await apply.runImport(store, ws, file, {
    apply: doApply,
    keepOtherDepartments: flag("keep-other-departments"),
    withNotes: !flag("no-notes"),
    emails,
  });
  const verb = (n: string) => (doApply ? { create: "created", update: "updated" }[n] : { create: "would create", update: "would update" }[n]);
  const people = report.people;
  const count = (a: string) => people.filter((p) => p.action === a).length;

  console.log(`Workspace: ${report.workspaceSlug} ("${report.company}")`);
  console.log(`Source: ${file.source} (read ${file.readOn}): ${report.plan.listingCount} listings, ${report.plan.people.length} people, ${report.plan.departments.length} departments.`);
  console.log(`Joining date for new employees (not on the website): ${report.joiningDate}, the date of the import.`);
  for (const w of report.warnings) console.log(`Warning: ${w}`);

  console.log("\nDEPARTMENTS");
  console.log(`  before (${report.departments.before.length}): ${report.departments.before.join(" | ")}`);
  console.log(`  after  (${report.departments.after.length}): ${report.departments.after.join(" | ")}`);
  console.log(`  ${doApply ? "added" : "would add"} ${report.departments.added.length}, ${doApply ? "removed" : "would remove"} ${report.departments.removed.length}${report.departments.removed.length ? ` (${report.departments.removed.join(", ")}: nobody uses them)` : ""}${report.departments.keptInUse.length ? `; kept because in use: ${report.departments.keptInUse.join(", ")}` : ""}`);
  console.log(`  Notes field: ${report.notesField === "created" ? (doApply ? "created" : "would be created") : report.notesField}`);

  console.log("\nPEOPLE");
  for (const action of ["create", "update", "unchanged", "exists-edited", "error"] as const) {
    const rows = people.filter((p) => p.action === action);
    if (!rows.length) continue;
    const title = { create: verb("create"), update: verb("update"), unchanged: "already in place, unchanged", "exists-edited": "already there, changed by HR or not created by this import (NOT overwritten, differences shown)", error: "HR Studio did not accept" }[action];
    console.log(`  ${title}: ${rows.length}`);
    for (const r of rows) {
      const extra = r.details.length ? `\n      ${r.details.join("\n      ")}` : "";
      console.log(`    - ${r.name} | ${r.department}${r.email ? ` | ${r.email}` : " | (no email: shared mailbox in the note)"}${r.matchedBy ? ` | matched by ${r.matchedBy}` : ""}${extra}`);
    }
  }

  console.log("\nVERIFICATION");
  console.log(`  departments in the plan: ${report.plan.departments.length} (the website lists 15)`);
  console.log(`  unique people: ${report.plan.people.length} from ${report.plan.listingCount} listings (the website lists 57 entries for 42 people)`);
  console.log(`  department | listed on the page | people (home department) | in the workspace after this run${doApply ? "" : " (projected)"}`);
  for (const d of report.perDepartment) console.log(`    ${d.department} | ${d.asListed} | ${d.people} | ${d.inWorkspace}`);
  const asListed = report.perDepartment.map((d) => d.asListed);
  const sumListed = asListed.reduce((a, b) => a + b, 0);
  const sumPeople = report.perDepartment.reduce((a, d) => a + d.people, 0);
  const sumIn = report.perDepartment.reduce((a, d) => a + d.inWorkspace, 0);
  console.log(`    total | ${sumListed} | ${sumPeople} | ${sumIn}`);
  const matches = asListed.length === EXPECTED_AS_LISTED.length && asListed.every((n, i) => n === EXPECTED_AS_LISTED[i]);
  console.log(`  listings per department ${asListed.join("/")}: ${matches ? "matches" : "DOES NOT MATCH"} the page's counts ${EXPECTED_AS_LISTED.join("/")}`);
  const extraNotes = report.plan.people.filter(plan.needsExtraNote);
  console.log(`  people whose note says more than the standard lines: ${extraNotes.length} (${extraNotes.filter((p) => !p.email).length} of them have no email of their own)`);
  for (const p of extraNotes) console.log(`    - ${p.name}: ${p.noteLines.join(" ")}`);
  console.log(`  shared mailboxes: ${report.plan.withoutEmail.length} people have no personal address of their own and are imported with an EMPTY email (HR Studio allows that; a personal address can be filled in later with --emails)`);
  const mailboxes = new Map<string, string[]>();
  for (const p of report.plan.people) for (const s of p.shared) mailboxes.set(s.address, [...(mailboxes.get(s.address) ?? []), p.name]);
  for (const [address, names] of mailboxes) console.log(`    - ${address}: held by ${report.plan.people.find((p) => p.shared.length === 0 && p.email === address)?.name ?? "its owner"}; shared by ${names.join(", ")}`);

  console.log(`\nSUMMARY: ${doApply ? "created" : "would create"} ${count("create")}, ${doApply ? "updated" : "would update"} ${count("update")}, unchanged ${count("unchanged")}, left alone (edited by HR) ${count("exists-edited")}, rejected by HR Studio ${count("error")}.`);
  if (!doApply) console.log("Nothing was written. Run again with --apply to write.");
  if (count("error")) exitCode = 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : "The import failed.");
  exitCode = 1;
} finally {
  await store.close();
}
// Let the database handles close before the process ends (an immediate exit can trip a libuv assertion on Windows).
await new Promise((done) => setTimeout(done, 300));
process.exit(exitCode);
