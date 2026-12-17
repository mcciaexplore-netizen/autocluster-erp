/* eslint-disable */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Store, type Actor } from "../../lib/hrstudio/server/store";
import { validateRecord } from "../../lib/hrstudio/server/validation";
import { applyEmailOverrides, checkFile, noteText, planWhosWho, type WhosWhoFile } from "../../lib/hrstudio-import/whos-who-plan";
import { IMPORT_ACTOR_NAME, listImported, runImport } from "../../lib/hrstudio-import/whos-who-apply";

const file: WhosWhoFile = JSON.parse(readFileSync(resolve("scripts/hrstudio/data/autocluster-whos-who.json"), "utf8"));

// The people the website gives only a shared mailbox: imported with an EMPTY email.
const NO_EMAIL = [
  "Abhilash Dhamanskar", "Mohit Kakade", "Prabhakar Bansode", "Popat Kaitake",
  "Suresh Dalvi", "Pramod Dhade", "Sandip Mohite", "Shivanand Kokulwar", "Sambhaji Khetmalis", "Parag Patil", "Saurabh Kumbhar", "Nilesh Salunkhe",
  "Vrushali Thete", "Swapnil Adagale", "Awdhoot Mahadik", "Prashant Patil",
  "Supriya Sattegiri", "Amit Morbale",
];

async function workspace(store: Store, slug = "erpone", departments = ["Operations", "Sales", "Finance", "HR"]) {
  const id = randomUUID();
  await store.db
    .prepare("INSERT INTO organizations(id,slug,settings) VALUES(?,?,?)")
    .run(id, slug, JSON.stringify({ name: "Test Institute", departments, leaveTypes: ["Casual Leave", "Sick Leave"], timezone: "Asia/Kolkata", currency: "INR" }));
  return { id, slug };
}
const counts = async (store: Store) => ({
  records: (await store.db.prepare("SELECT count(*) AS n FROM records").get())!.n,
  audit: (await store.db.prepare("SELECT count(*) AS n FROM audit").get())!.n,
  settings: (await store.db.prepare("SELECT group_concat(settings || version) AS s FROM organizations").get())!.s,
});
const hr = (orgId: string): Actor => ({ id: "hr-1", orgId, name: "Asha HR", email: "", accessRole: "hr", employeeId: null, mustChangePassword: false });

test("the data file is consistent and reads as 57 listings, 42 people, 15 departments", () => {
  assert.deepEqual(checkFile(file), []);
  const plan = planWhosWho(file);
  assert.equal(plan.listingCount, 57);
  assert.equal(plan.people.length, 42);
  assert.equal(plan.departments.length, 15);
  assert.deepEqual(Object.values(plan.countsAsListed), [1, 7, 11, 3, 7, 3, 3, 4, 4, 2, 3, 2, 3, 2, 2]);
  assert.equal(Object.values(plan.countsAsListed).reduce((a, b) => a + b, 0), 57);
  assert.deepEqual(Object.values(plan.countsByHome), [1, 7, 9, 1, 6, 1, 1, 3, 3, 2, 2, 2, 2, 1, 1]);
  assert.equal(Object.values(plan.countsByHome).reduce((a, b) => a + b, 0), 42);
});

test("a person listed in several sections is one person: home is the first section, the others are in the note", () => {
  const plan = planWhosWho(file);
  const by = (name: string) => plan.people.find((p) => p.name === name)!;
  const amit = by("Amit Desai");
  assert.equal(amit.homeDepartment, "Rapid Prototyping (RPT)");
  assert.equal(amit.sections.length, 8);
  assert.equal(amit.email, "business@autoclusterpune.org");
  assert.match(amit.noteLines[0], /^Also listed under: Prototype Production Facility \(PPF\); Design Centre; /);
  const kiran = by("Kiran Gojare");
  assert.equal(kiran.homeDepartment, "Rapid Prototyping (RPT)");
  assert.equal(kiran.designation, "Manager, Head of RPT / PPF / Design");
  assert.equal(kiran.email, "rpthod@autoclusterpune.org");
  assert.deepEqual(kiran.otherAddresses, ["ppfhod@autoclusterpune.org", "designhod@autoclusterpune.org"]);
  assert.equal(by("Amol Joshi").sections.length, 4);
  assert.equal(by("Eaknath Bobade").homeDepartment, "IT");
  assert.equal(by("Prathmesh Phansekar").sections.length, 3);
});

test("shared mailboxes: the owner keeps it, the sharers get an empty email and are listed; sole holders listed 'via' keep theirs", () => {
  const plan = planWhosWho(file);
  const by = (name: string) => plan.people.find((p) => p.name === name)!;
  assert.equal(by("Raj Shenavi").email, "rpt@autoclusterpune.org");
  assert.equal(by("Sagar Shemane").email, "ppf@autoclusterpune.org");
  assert.equal(by("Geetali Deshpande").email, "polymer@autoclusterpune.org");
  assert.equal(by("Yogesh Apune").email, "customersupport@autoclusterpune.org");
  // via, but the only one on the mailbox
  assert.equal(by("Sweety Naykodi").email, "design@autoclusterpune.org");
  assert.equal(by("Bhargavi Kakade").email, "admin2@autoclusterpune.org");
  assert.equal(by("Priyanka Gupta").email, "incubation@autoclusterpune.org");
  assert.deepEqual(plan.withoutEmail.map((p) => p.name).sort(), [...NO_EMAIL].sort());
  assert.deepEqual(by("Suresh Dalvi").shared, [{ address: "ppf@autoclusterpune.org", heldBy: "Sagar Shemane" }]);
  // no address is shared between two people who would both get it
  const addresses = plan.people.map((p) => p.email).filter(Boolean);
  assert.equal(new Set(addresses).size, addresses.length);
  assert.equal(addresses.length, 24);
  for (const p of plan.people) assert.ok(noteText(p, file, "2026-12-17").length <= 1000);
});

test("supplied personal addresses are used only for people without one, never twice", () => {
  const plan = planWhosWho(file);
  const r = applyEmailOverrides(plan, {
    "Suresh Dalvi": "suresh.dalvi@example.org",
    "Raj Shenavi": "raj@example.org", // already has one
    "Mohit Kakade": "business@autoclusterpune.org", // used by someone else
    "Nobody Here": "x@example.org",
  });
  const by = (name: string) => r.plan.people.find((p) => p.name === name)!;
  assert.equal(by("Suresh Dalvi").email, "suresh.dalvi@example.org");
  assert.ok(by("Suresh Dalvi").emailSuppliedByHr);
  assert.ok(!noteText(by("Suresh Dalvi"), file, "2026-12-17").includes("supplied by HR"), "the note does not depend on the file");
  assert.equal(by("Raj Shenavi").email, "rpt@autoclusterpune.org");
  assert.equal(by("Mohit Kakade").email, null);
  assert.equal(r.warnings.length, 3);
  assert.equal(r.plan.withoutEmail.length, 17);
});

test("a dry run reports the work and writes nothing at all", async () => {
  const store = new Store(":memory:");
  try {
    const ws = await workspace(store);
    const before = await counts(store);
    const report = await runImport(store, ws, file, { apply: false });
    assert.equal(report.applied, false);
    assert.equal(report.people.filter((p) => p.action === "create").length, 42);
    assert.equal(report.people.length, 42);
    assert.equal(report.people.filter((p) => !p.email).length, 18, "18 of them are created without an email");
    assert.ok(report.perDepartment.every((d) => d.inWorkspace === d.people));
    assert.equal(report.departments.after.length, 15);
    assert.deepEqual(await counts(store), before, "records, audit lines and settings are exactly as before");
  } finally {
    await store.close();
  }
});

test("apply creates the 15 departments in page order and all 42 people through HR Studio's own rules (18 with an empty email)", async () => {
  const store = new Store(":memory:");
  try {
    const ws = await workspace(store);
    const report = await runImport(store, ws, file, { apply: true });
    assert.equal(report.applied, true);
    const company = await store.company(ws.id);
    assert.deepEqual(company.departments, file.departmentsInPageOrder);
    assert.equal(company.leaveTypes.length, 2, "other company settings are untouched");
    const employees = await store.list(ws.id, "employees");
    assert.equal(employees.length, 42);
    const kiran = employees.find((e) => e.name === "Kiran Gojare");
    assert.equal(kiran.department, "Rapid Prototyping (RPT)");
    assert.equal(kiran.role, "Manager, Head of RPT / PPF / Design");
    assert.equal(kiran.email, "rpthod@autoclusterpune.org");
    assert.equal(kiran.contact, "9561485287");
    assert.equal(kiran.status, "Active");
    assert.equal(kiran.hireDate, report.joiningDate);
    assert.deepEqual(kiran.salary, { basic: 0, hra: 0, allowances: 0, deductions: 0 });
    assert.equal(kiran.workerType, company.suite?.workerTypes?.[0] ?? "Permanent");
    assert.equal(kiran.payBasis, "Monthly");
    assert.match(kiran.customFields.notes, /Joining date is not on the website/);
    assert.match(kiran.customFields.notes, /Also listed under: Prototype Production Facility \(PPF\); Design Centre\./);
    assert.match(kiran.customFields.notes, /Other addresses on the website: ppfhod@autoclusterpune.org, designhod@autoclusterpune.org\./);
    // the people who share a mailbox are there with an EMPTY email (nothing made up), the mailbox is in their note
    for (const name of NO_EMAIL) {
      const e = employees.find((x) => x.name === name);
      assert.ok(e, name);
      assert.equal(e.email, "", name);
      assert.match(e.customFields.notes, /Shared mailbox: [a-z0-9]+@autoclusterpune\.org \(held by /, name);
    }
    assert.equal(employees.filter((e) => e.email === "").length, 18);
    assert.ok(employees.filter((e) => e.email).every((e) => e.email.endsWith("@autoclusterpune.org")));
    assert.equal(new Set(employees.filter((e) => e.email).map((e) => e.email)).size, 24, "the 24 addresses are unique");
    const suresh = employees.find((e) => e.name === "Suresh Dalvi");
    assert.match(suresh.customFields.notes, /Shared mailbox: ppf@autoclusterpune\.org \(held by Sagar Shemane\); the website gives no personal email address\./);
    // HR Studio wrote its own history line, by the import
    const history = await store.list(ws.id, "employeeHistory");
    assert.equal(history.length, 42);
    assert.ok(history.every((h) => h.changedBy === IMPORT_ACTOR_NAME && h.action === "Employee created"));
    const row = report.people.find((p) => p.name === "Suresh Dalvi")!;
    assert.equal(row.action, "create");
    assert.equal(row.email, null);
    // --list
    assert.equal((await listImported(store, ws.id)).length, 42);
  } finally {
    await store.close();
  }
});

test("running --apply twice changes nothing the second time", async () => {
  const store = new Store(":memory:");
  try {
    const ws = await workspace(store);
    await runImport(store, ws, file, { apply: true });
    const after1 = await counts(store);
    const versions1 = JSON.stringify((await store.list(ws.id, "employees")).map((e) => [e.id, e.version]).sort());
    const second = await runImport(store, ws, file, { apply: true });
    assert.deepEqual(second.people.filter((p) => p.action === "create" || p.action === "update").length, 0);
    assert.equal(second.people.filter((p) => p.action === "unchanged").length, 42);
    assert.equal(second.departments.added.length + second.departments.removed.length, 0);
    assert.equal(second.notesField, "exists");
    assert.deepEqual(await counts(store), after1, "no record, audit line or setting changed");
    assert.equal(JSON.stringify((await store.list(ws.id, "employees")).map((e) => [e.id, e.version]).sort()), versions1);
    // a dry run after it also reports nothing to do
    const third = await runImport(store, ws, file, { apply: false });
    assert.equal(third.people.filter((p) => p.action === "unchanged").length, 42);
  } finally {
    await store.close();
  }
});

test("what HR changed after the import is never overwritten; people HR added by hand are matched, not duplicated", async () => {
  const store = new Store(":memory:");
  try {
    const ws = await workspace(store);
    const actor = hr(ws.id);
    // HR added Suresh Dalvi by hand, with a personal address, before the import
    const suresh = await validateRecord(store, actor, "employees", {
      name: "Suresh Dalvi", email: "suresh.d@example.org", role: "Asst. Manager (PPF)", department: "Sales",
      contact: "7709456252", hireDate: "2020-01-01", status: "Active", avatar: "", salary: { basic: 1, hra: 0, allowances: 0, deductions: 0 },
    });
    await store.save(actor, "employees", suresh);
    const first = await runImport(store, ws, file, { apply: true });
    const s = first.people.find((p) => p.name === "Suresh Dalvi")!;
    assert.equal(s.action, "exists-edited");
    assert.equal(s.matchedBy, "name");
    assert.equal(first.people.filter((p) => p.action === "create").length, 41);
    assert.equal((await store.list(ws.id, "employees")).length, 42);
    assert.equal((await store.list(ws.id, "employees")).filter((e) => e.name === "Suresh Dalvi").length, 1);
    assert.equal((await store.list(ws.id, "employees")).find((e) => e.name === "Suresh Dalvi").email, "suresh.d@example.org");
    // HR edits an import-made employee
    const amol = (await store.list(ws.id, "employees")).find((e) => e.name === "Amol Joshi");
    const edited = await validateRecord(store, actor, "employees", { ...amol, contact: "9000000000", role: "Head of HR" }, amol);
    await store.save(actor, "employees", edited, amol.id, amol.version);
    const before = await counts(store);
    const report = await runImport(store, ws, file, { apply: true });
    const a = report.people.find((p) => p.name === "Amol Joshi")!;
    assert.equal(a.action, "exists-edited");
    assert.ok(a.details.some((d) => d.includes("Head of HR")));
    assert.deepEqual(await counts(store), before, "nothing was written");
    const now = (await store.list(ws.id, "employees")).find((e) => e.name === "Amol Joshi");
    assert.equal(now.contact, "9000000000");
    assert.equal(now.role, "Head of HR");
    assert.equal((await listImported(store, ws.id)).find((e) => e.name === "Amol Joshi")!.editedSince, true);
  } finally {
    await store.close();
  }
});

test("an import-made employee is brought up to date when the file changes and HR has not touched them", async () => {
  const store = new Store(":memory:");
  try {
    const ws = await workspace(store);
    await runImport(store, ws, file, { apply: true });
    const changed: WhosWhoFile = JSON.parse(JSON.stringify(file));
    for (const l of changed.listings) if (l.name === "Ishani Kulkarni") l.designation = "Sr. Executive";
    const report = await runImport(store, ws, changed, { apply: true });
    assert.equal(report.people.find((p) => p.name === "Ishani Kulkarni")!.action, "update");
    assert.equal((await store.list(ws.id, "employees")).find((e) => e.name === "Ishani Kulkarni").role, "Sr. Executive");
    assert.equal(report.people.filter((p) => p.action === "update").length, 1);
  } finally {
    await store.close();
  }
});

test("departments in use are kept, unused leftovers are dropped; no workspace is created", async () => {
  const store = new Store(":memory:");
  try {
    const ws = await workspace(store);
    const actor = hr(ws.id);
    const sales = await validateRecord(store, actor, "employees", {
      name: "Existing Person", email: "existing@example.org", role: "Exec", department: "Sales", contact: "1",
      hireDate: "2020-01-01", status: "Active", avatar: "", salary: { basic: 0, hra: 0, allowances: 0, deductions: 0 },
    });
    await store.save(actor, "employees", sales);
    const report = await runImport(store, ws, file, { apply: true });
    const departments = (await store.company(ws.id)).departments;
    assert.deepEqual(departments.slice(0, 15), file.departmentsInPageOrder);
    assert.deepEqual(departments.slice(15), ["Sales"]);
    assert.deepEqual(report.departments.keptInUse, ["Sales"]);
    assert.deepEqual([...report.departments.removed].sort(), ["Finance", "Operations"]);
    // "HR" was already a department and keeps its place in the website's order
    assert.equal(departments.indexOf("HR"), 11);
    assert.equal((await store.db.prepare("SELECT count(*) AS n FROM organizations").get())!.n, 1);
    // --keep-other-departments keeps the unused ones too
    const ws2 = await workspace(store, "other");
    const r2 = await runImport(store, ws2, file, { apply: true, keepOtherDepartments: true });
    assert.equal(r2.departments.after.length, 15 + 3);
  } finally {
    await store.close();
  }
});

test("the sample workspace is refused, and a missing workspace is not created", async () => {
  const store = new Store(":memory:");
  try {
    const demo = await workspace(store, "mccia-demo");
    const before = await counts(store);
    await assert.rejects(() => runImport(store, demo, file, { apply: true }), /sample \(demo\) workspace/);
    await assert.rejects(() => runImport(store, demo, file, { apply: false }), /sample \(demo\) workspace/);
    assert.deepEqual(await counts(store), before);
    const { findWorkspace } = await import("../../lib/hrstudio-import/whos-who-apply");
    assert.equal(await findWorkspace(store, "erpone"), null);
    assert.equal((await store.db.prepare("SELECT count(*) AS n FROM organizations").get())!.n, 1);
  } finally {
    await store.close();
  }
});

test("--emails fills an EMPTY email and only that: nothing else changes, an existing email is never replaced", async () => {
  const store = new Store(":memory:");
  try {
    const ws = await workspace(store);
    await runImport(store, ws, file, { apply: true });
    const byName = async (name: string) => (await store.list(ws.id, "employees")).find((e) => e.name === name);
    const suresh0 = await byName("Suresh Dalvi");
    const pramod0 = await byName("Pramod Dhade");
    assert.equal(suresh0.email, "");
    // HR changed Pramod's phone since the import: his email is still filled, his phone is not touched
    const actor = hr(ws.id);
    await store.save(actor, "employees", await validateRecord(store, actor, "employees", { ...pramod0, contact: "9111111111" }, pramod0), pramod0.id, pramod0.version);
    const raj0 = await byName("Raj Shenavi");
    const before = await counts(store);
    const report = await runImport(store, ws, file, {
      apply: true,
      emails: {
        "Suresh Dalvi": "Suresh.Dalvi@example.org",
        "Pramod Dhade": "pramod.dhade@example.org",
        "Mohit Kakade": "not-an-address",
        "Raj Shenavi": "raj@example.org", // already has an address from the website: ignored
        "Sandip Mohite": "suresh.dalvi@example.org", // the same address twice: ignored
      },
    });
    assert.equal(report.warnings.length, 2);
    const row = (name: string) => report.people.find((p) => p.name === name)!;
    assert.equal(row("Suresh Dalvi").action, "update");
    assert.deepEqual(row("Suresh Dalvi").details, ['email "" -> "suresh.dalvi@example.org"']);
    assert.equal(row("Pramod Dhade").action, "update");
    assert.equal(row("Mohit Kakade").action, "error");
    assert.equal(row("Raj Shenavi").action, "unchanged");
    assert.equal(report.people.filter((p) => p.action === "update").length, 2);
    assert.notDeepEqual(await counts(store), before);
    const suresh = await byName("Suresh Dalvi");
    assert.equal(suresh.email, "suresh.dalvi@example.org");
    assert.deepEqual({ ...suresh, email: "", version: 0 }, { ...suresh0, version: 0 }, "nothing but the email changed");
    assert.equal(suresh.version, suresh0.version + 1);
    const pramod = await byName("Pramod Dhade");
    assert.equal(pramod.email, "pramod.dhade@example.org");
    assert.equal(pramod.contact, "9111111111", "HR's change stays");
    assert.equal((await byName("Mohit Kakade")).email, "");
    assert.equal((await byName("Sandip Mohite")).email, "");
    assert.deepEqual(await byName("Raj Shenavi"), raj0);
    // running it again changes nothing
    const again = await counts(store);
    const second = await runImport(store, ws, file, { apply: true, emails: { "Suresh Dalvi": "suresh.dalvi@example.org", "Pramod Dhade": "other@example.org" } });
    assert.equal(second.people.filter((p) => p.action === "update" || p.action === "create").length, 0);
    assert.equal(second.people.find((p) => p.name === "Pramod Dhade")!.action, "exists-edited", "a different address is reported, never written");
    assert.deepEqual(await counts(store), again);
    assert.equal((await byName("Pramod Dhade")).email, "pramod.dhade@example.org");
    assert.equal((await store.list(ws.id, "employees")).length, 42);
  } finally {
    await store.close();
  }
});

test("--emails on a first run creates the person with that address; an address that belongs to someone else matches that person, it never duplicates", async () => {
  const store = new Store(":memory:");
  try {
    const ws = await workspace(store);
    const actor = hr(ws.id);
    const taken = await validateRecord(store, actor, "employees", {
      name: "Someone Else", email: "taken@example.org", role: "Exec", department: "Sales", contact: "1",
      hireDate: "2020-01-01", status: "Active", avatar: "", salary: { basic: 0, hra: 0, allowances: 0, deductions: 0 },
    });
    await store.save(actor, "employees", taken);
    const report = await runImport(store, ws, file, { apply: true, emails: { "Suresh Dalvi": "suresh.dalvi@example.org", "Mohit Kakade": "taken@example.org" } });
    assert.equal(report.people.find((p) => p.name === "Suresh Dalvi")!.action, "create");
    assert.equal((await store.list(ws.id, "employees")).find((e) => e.name === "Suresh Dalvi").email, "suresh.dalvi@example.org");
    // Mohit's supplied address is Someone Else's: matched by email, reported (the name differs), nothing written, nobody duplicated
    const mohit = report.people.find((p) => p.name === "Mohit Kakade")!;
    assert.equal(mohit.action, "exists-edited");
    assert.equal(mohit.matchedBy, "email");
    assert.ok(mohit.details.some((d) => d.includes('"Someone Else"')));
    assert.equal((await store.list(ws.id, "employees")).filter((e) => e.name === "Mohit Kakade").length, 0);
    assert.equal((await store.list(ws.id, "employees")).length, 1 + 41);
    // a later run without the address creates him with no email
    const later = await runImport(store, ws, file, { apply: true });
    assert.equal(later.people.find((p) => p.name === "Mohit Kakade")!.action, "create");
    assert.equal((await store.list(ws.id, "employees")).find((e) => e.name === "Mohit Kakade").email, "");
  } finally {
    await store.close();
  }
});

test("--no-notes leaves HR Studio's configuration alone", async () => {
  const store = new Store(":memory:");
  try {
    const ws = await workspace(store);
    const report = await runImport(store, ws, file, { apply: true, withNotes: false });
    assert.equal(report.notesField, "not requested");
    const suite = (await store.company(ws.id)).suite;
    assert.ok(!suite || !(suite.customFields ?? []).some((f: any) => f.key === "notes"));
    assert.equal((await store.list(ws.id, "employees")).length, 42);
    assert.ok((await store.list(ws.id, "employees")).every((e) => !e.customFields?.notes));
  } finally {
    await store.close();
  }
});
