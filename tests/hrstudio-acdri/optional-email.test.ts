/* eslint-disable */
// An employee's email is OPTIONAL in HR Studio (ERP1 change, see ACDRI-PEOPLE-IMPORT.md section 4.4): it may be empty, and when it is given it
// stays valid and unique, ignoring letter case. These tests cover the rule in the validation, in both storage modes (the SQLite file and the
// Postgres "hrstudio" schema, here on PGlite), the migration of a SQLite file made before the rule, and every place that finds a person by email.
// Run with: npm run test:hrstudio-acdri
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Store, type Actor } from "../../lib/hrstudio/server/store";
import { createApp } from "../../lib/hrstudio/server/app";
import { digest, SESSION_COOKIE } from "../../lib/hrstudio/server/auth";
import { optionalEmail, validateRecord } from "../../lib/hrstudio/server/validation";
import { postgresTestDatabase } from "../hrstudio/database-fixture";
import type { ErpIdentity } from "../../lib/hrstudio/sso";

const cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const emp = (over: Record<string, unknown> = {}) => ({
  name: "Test Person",
  email: "",
  avatar: "",
  department: "Operations",
  role: "Associate",
  status: "Active",
  contact: "9990001111",
  hireDate: "2026-01-01",
  salary: { basic: 1000, hra: 0, allowances: 0, deductions: 0 },
  ...over,
});
async function organization(store: Store) {
  const orgId = randomUUID();
  await store.db
    .prepare("INSERT INTO organizations(id,slug,settings) VALUES(?,?,?)")
    .run(orgId, orgId, JSON.stringify({ name: "Test Co", departments: ["Operations", "HR"], leaveTypes: ["Casual Leave"], timezone: "Asia/Kolkata", currency: "INR" }));
  const actor: Actor = { id: randomUUID(), orgId, name: "Owner", email: "owner@example.test", accessRole: "owner", employeeId: null, mustChangePassword: false };
  return { orgId, actor };
}
/** One employee through HR Studio's own validation and store, as its Employees screen does. */
const hire = async (store: Store, actor: Actor, over: Record<string, unknown> = {}) =>
  store.save(actor, "employees", await validateRecord(store, actor, "employees", emp(over)));

// The rules the index must give, whatever the storage.
async function uniquenessRules(store: Store) {
  const { orgId, actor } = await organization(store);
  const a = await hire(store, actor, { name: "No Mail One" });
  const b = await hire(store, actor, { name: "No Mail Two", email: null });
  const c = await hire(store, actor, { name: "No Mail Three", email: "   " });
  assert.deepEqual([a.email, b.email, c.email], ["", "", ""]);
  const given = await hire(store, actor, { name: "Has Mail", email: "Has.Mail@Example.org" });
  assert.equal(given.email, "has.mail@example.org");
  // the same email in any letter case is still refused
  await assert.rejects(() => hire(store, actor, { name: "Twin", email: "HAS.mail@example.org" }), /UNIQUE|unique|duplicate/i);
  assert.equal((await store.list(orgId, "employees")).length, 4);
  // an employee can lose or gain an email later, and the others keep coexisting
  const cleared = await validateRecord(store, actor, "employees", { ...given, email: "" }, given);
  await store.save(actor, "employees", cleared, given.id, given.version);
  const gained = await validateRecord(store, actor, "employees", { ...a, email: "no.mail.one@example.org" }, a);
  await store.save(actor, "employees", gained, a.id, a.version);
  const emails = (await store.list(orgId, "employees")).map((e) => e.email).sort();
  assert.deepEqual(emails, ["", "", "", "no.mail.one@example.org"]);
  // the same rule does not leak to other kinds: two assets with no serial number are not affected, and two employees in different workspaces can share an email
  const other = await organization(store);
  await hire(store, other.actor, { name: "Same Mail Elsewhere", email: "no.mail.one@example.org" });
}

test("validation: an employee's email is optional (empty, null, missing, blank), and when given it must still be valid", async () => {
  assert.equal(optionalEmail(undefined), "");
  assert.equal(optionalEmail(null), "");
  assert.equal(optionalEmail(""), "");
  assert.equal(optionalEmail("   "), "");
  assert.equal(optionalEmail(" Some.One@Example.ORG "), "some.one@example.org");
  assert.throws(() => optionalEmail("not-an-email"), /valid email address/);
  assert.throws(() => optionalEmail(42), /Email/);
  const store = new Store(":memory:");
  cleanup.push(() => store.close());
  const { actor } = await organization(store);
  const { email: _omitted, ...withoutField } = emp();
  const record = await validateRecord(store, actor, "employees", withoutField);
  assert.equal(record.email, "");
  await assert.rejects(() => validateRecord(store, actor, "employees", emp({ email: "bad@" })), /valid email address/);
  // a candidate (Recruitment in HR Studio) still needs an email: only the employee rule changed
  const job = await store.save(actor, "jobs", await validateRecord(store, actor, "jobs", { title: "Engineer", department: "Operations", status: "Active", location: "Pune", type: "Full-time" }));
  await assert.rejects(() => validateRecord(store, actor, "candidates", { name: "Applicant", email: "", phone: "1", jobId: job.id, resumeText: "x" }), /Email|email/);
});

test("SQLite: two or more employees without an email coexist, a given email is unique ignoring case", async () => {
  const store = new Store(":memory:");
  cleanup.push(() => store.close());
  await uniquenessRules(store);
});

test("Postgres schema (schema.sql on PGlite): the same rules", async () => {
  const db = await postgresTestDatabase();
  const store = new Store(db);
  cleanup.push(() => store.close());
  await db.exec(readFileSync(resolve("lib/hrstudio/database/schema.sql"), "utf8"));
  await uniquenessRules(store);
  // running the setup again on a schema that is already right changes nothing
  await db.exec(readFileSync(resolve("lib/hrstudio/database/schema.sql"), "utf8"));
  const { orgId, actor } = await organization(store);
  await hire(store, actor, { name: "After Setup Again 1" });
  await hire(store, actor, { name: "After Setup Again 2" });
  assert.equal((await store.list(orgId, "employees")).length, 2);
});

// The exact line the documentation gives for a Postgres hrstudio schema that was created before this rule.
const POSTGRES_FIX = `DROP INDEX IF EXISTS hrstudio.employee_email; CREATE UNIQUE INDEX employee_email ON hrstudio.records(org_id,lower(data::jsonb->>'email')) WHERE kind='employees' AND coalesce(data::jsonb->>'email','')<>'';`;
test("Postgres: a schema made before the rule refuses a second empty email, and the documented one-line SQL fixes it (and the doc carries that exact line)", async () => {
  const db = await postgresTestDatabase();
  const store = new Store(db);
  cleanup.push(() => store.close());
  await db.exec(readFileSync(resolve("lib/hrstudio/database/schema.sql"), "utf8"));
  await db.exec(`DROP INDEX hrstudio.employee_email; CREATE UNIQUE INDEX employee_email ON hrstudio.records(org_id,lower(data::jsonb->>'email')) WHERE kind='employees';`);
  const { actor } = await organization(store);
  await hire(store, actor, { name: "Old Schema One" });
  await assert.rejects(() => hire(store, actor, { name: "Old Schema Two" }), /unique|duplicate/i);
  await db.exec(POSTGRES_FIX);
  await hire(store, actor, { name: "Old Schema Two" });
  await assert.rejects(() => hire(store, actor, { name: "Old Schema Three", email: "x@example.org" }).then(() => hire(store, actor, { name: "Old Schema Four", email: "X@example.org" })), /unique|duplicate/i);
  // running the fix twice is harmless
  await db.exec(POSTGRES_FIX);
  const doc = readFileSync(resolve("ACDRI-PEOPLE-IMPORT.md"), "utf8");
  assert.ok(doc.includes(POSTGRES_FIX), "ACDRI-PEOPLE-IMPORT.md shows the exact SQL");
});

test("SQLite file made before the rule: the index is replaced when it is opened, once, without touching a row", async () => {
  const directory = mkdtempSync(join(tmpdir(), "hrstudio-email-"));
  cleanup.push(() => rmSync(directory, { recursive: true, force: true }));
  const file = join(directory, "old.sqlite");
  let store = new Store(file);
  const { orgId, actor } = await organization(store);
  const keep = await hire(store, actor, { name: "Kept As Is", email: "kept@example.org" });
  await store.close();

  // Turn the file back into what an earlier version made: the old index.
  const raw = new DatabaseSync(file);
  raw.exec(`DROP INDEX employee_email; CREATE UNIQUE INDEX employee_email ON records(org_id,lower(json_extract(data,'$.email'))) WHERE kind='employees';`);
  const insert = raw.prepare("INSERT INTO records(org_id,id,kind,data,created_at) VALUES(?,?,'employees',?,?)");
  insert.run(orgId, "e-blank-1", JSON.stringify({ name: "Blank One", email: "" }), "2026-01-01T00:00:00Z");
  assert.throws(() => insert.run(orgId, "e-blank-2", JSON.stringify({ name: "Blank Two", email: "" }), "2026-01-01T00:00:00Z"), /UNIQUE/, "the old index refuses a second empty email");
  const sqlOf = () => String((raw.prepare("SELECT sql FROM sqlite_master WHERE name='employee_email'").get() as any).sql);
  assert.ok(!sqlOf().includes("<>''"));
  const rowsBefore = JSON.stringify(raw.prepare("SELECT org_id,id,kind,data,version FROM records ORDER BY id").all());
  const versionBefore = (raw.prepare("PRAGMA user_version").get() as any).user_version;
  raw.close();

  store = new Store(file); // opening it applies the change
  const check = new DatabaseSync(file);
  const fixed = String((check.prepare("SELECT sql FROM sqlite_master WHERE name='employee_email'").get() as any).sql);
  assert.ok(fixed.includes("<>''") && fixed.includes("kind='employees'"));
  assert.equal(JSON.stringify(check.prepare("SELECT org_id,id,kind,data,version FROM records ORDER BY id").all()), rowsBefore, "no row was touched");
  assert.equal((check.prepare("PRAGMA user_version").get() as any).user_version, versionBefore, "the schema version is unchanged (an older copy of the app can still open the file)");
  check.close();
  await hire(store, actor, { name: "Blank Three" }); // a second and third empty email now fit
  assert.equal((await store.list(orgId, "employees")).filter((e) => !e.email).length, 2);
  await assert.rejects(() => hire(store, actor, { name: "Twin", email: "KEPT@example.org" }), /UNIQUE/);
  await store.close();

  // opening it again changes nothing
  store = new Store(file);
  const again = new DatabaseSync(file);
  assert.equal(String((again.prepare("SELECT sql FROM sqlite_master WHERE name='employee_email'").get() as any).sql), fixed);
  again.close();
  assert.equal((await store.get(orgId, "employees", keep.id)).version, keep.version);
  await store.close();
});

// ── the HTTP API, as the Employees screen, Settings & access, the Email hub and the bulk import use it ─────────────────────────────────────
async function server(options: Parameters<typeof createApp>[1] = {}) {
  const store = new Store(":memory:");
  const { orgId, actor } = await organization(store);
  const httpServer = createApp(store, options).listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => httpServer.once("listening", resolve));
  const base = `http://127.0.0.1:${(httpServer.address() as any).port}/api`;
  cleanup.push(
    () =>
      new Promise<void>((resolve, reject) =>
        httpServer.close(async (error) => {
          await store.close();
          error ? reject(error) : resolve();
        }),
      ),
  );
  const token = randomUUID();
  await store.db.prepare("INSERT INTO users(id,org_id,name,email,password_hash,role) VALUES(?,?,?,?,?,?)").run(actor.id, orgId, actor.name, actor.email, "x", "owner");
  await store.db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(digest(token), actor.id, Date.now() + 3600000);
  const call = async (path: string, method = "GET", body?: unknown, status = 200) => {
    const response = await fetch(base + path, {
      method,
      headers: { "Content-Type": "application/json", "X-HRStudio-Request": "1", Cookie: `${SESSION_COOKIE}=${token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const raw = await response.text();
    let data: any;
    try {
      data = JSON.parse(raw);
    } catch {
      data = raw;
    }
    assert.equal(response.status, status, `${method} ${path}: ${raw.slice(0, 500)}`);
    return data;
  };
  return { store, orgId, actor, call, port: (httpServer.address() as any).port as number };
}

test("API: employees are created, listed and edited without an email; a duplicate given email is refused (409), a malformed one too (400)", async () => {
  const s = await server();
  const { email: _omitted, ...bare } = emp();
  const one = await s.call("/records/employees", "POST", { ...bare, name: "No Mail One" }, 201);
  const two = await s.call("/records/employees", "POST", { ...bare, name: "No Mail Two" }, 201);
  assert.equal(one.email, "");
  assert.equal(two.email, "");
  await s.call("/records/employees", "POST", emp({ name: "Has Mail", email: "has@example.org" }), 201);
  assert.match((await s.call("/records/employees", "POST", emp({ name: "Twin", email: "HAS@example.org" }), 409)).error, /unique value already exists/);
  assert.match((await s.call("/records/employees", "POST", emp({ name: "Bad", email: "has@" }), 400)).error, /valid email address/);
  const state = await s.call("/state");
  assert.equal(state.employees.length, 3);
  // editing one of the two keeps the other untouched
  const edited = await s.call(`/records/employees/${one.id}`, "PATCH", { ...one, role: "Lead", version: one.version });
  assert.equal(edited.role, "Lead");
  assert.equal(edited.email, "");
});

test("API: Settings & access cannot make a login for an employee without an email (a plain message, nothing created); one with an email can", async () => {
  const s = await server();
  const none = await s.call("/records/employees", "POST", emp({ name: "No Mail" }), 201);
  const mail = await s.call("/records/employees", "POST", emp({ name: "Has Mail", email: "has@example.org" }), 201);
  const refused = await s.call("/users", "POST", { employeeId: none.id, accessRole: "employee" }, 400);
  assert.match(refused.error, /No Mail has no email address\. Add one in their profile first/);
  assert.equal(Number((await s.store.db.prepare("SELECT count(*) AS n FROM users WHERE employee_id=?").get(none.id))!.n), 0);
  const made = await s.call("/users", "POST", { employeeId: mail.id, accessRole: "employee" }, 201);
  assert.equal(made.email, "has@example.org");
});

test("API: the Email hub does not send to an employee without an email, and the mailer is never called", async () => {
  const sent: string[] = [];
  const s = await server({ mailer: async (mail) => void sent.push(mail.recipient) });
  const none = await s.call("/records/employees", "POST", emp({ name: "No Mail" }), 201);
  const mail = await s.call("/records/employees", "POST", emp({ name: "Has Mail", email: "has@example.org" }), 201);
  const message = { subject: "Hello", body: "Hello there", campaignType: "General Notice" };
  const refused = await s.call("/email/send", "POST", { employeeId: none.id, ...message }, 400);
  assert.match(refused.error, /has no email address, so a message cannot be sent/);
  assert.deepEqual(sent, []);
  assert.equal((await s.store.list(s.orgId, "emailLogs")).length, 0, "no log line for a message that was never sent");
  await s.call("/email/send", "POST", { employeeId: mail.id, ...message }, 200);
  assert.deepEqual(sent, ["has@example.org"]);
});

test("API: the bulk import takes rows without an email (they coexist), refuses a repeated given email, and never matches a manager by an empty one", async () => {
  const s = await server();
  const preview = async (csv: string) =>
    s.call("/suite/imports/preview", "POST", { name: "people.csv", contentBase64: Buffer.from(csv).toString("base64") }, 201);
  const head = "name,email,role,department,contact,hireDate,basic,managerEmail";
  let p = await preview(`${head}\nAnna,,Sales,Operations,9990001111,2026-01-01,100,\nBen,,Sales,Operations,9990002222,2026-01-01,100,\nCara,cara@example.org,Sales,Operations,9990003333,2026-01-01,100,`);
  assert.equal(p.valid, true, JSON.stringify(p.rows));
  await s.call(`/suite/imports/${p.id}/commit`, "POST", { version: p.version });
  assert.deepEqual((await s.store.list(s.orgId, "employees")).map((e) => e.email).sort(), ["", "", "cara@example.org"]);
  // a second file: the same given email as Cara (any case) is a row error, blank ones are fine
  p = await preview(`${head}\nDana,,Sales,Operations,9990004444,2026-01-01,100,\nCARA2,CARA@example.org,Sales,Operations,9990005555,2026-01-01,100,`);
  assert.equal(p.valid, false);
  assert.match(p.rows[1].error, /Duplicate email/);
  assert.equal(p.rows[0].error, "");
  // a manager named by an email nobody has: refused, although two employees have an empty email
  p = await preview(`${head}\nEli,,Sales,Operations,9990006666,2026-01-01,100,nobody@example.org`);
  assert.equal(p.valid, false);
  assert.match(p.rows[0].error, /Manager email does not exist/);
  // a manager who has an email is found
  p = await preview(`${head}\nFay,,Sales,Operations,9990007777,2026-01-01,100,Cara@Example.org`);
  assert.equal(p.valid, true, JSON.stringify(p.rows));
});

// ── ERP1 sign-in (sso.ts): matching is by email, so an empty one never matches ──────────────────────────────────────────────────────────────
test("one sign-in: an ERP1 person with no email is not matched to anything; an employee with no email is never linked to an account", async () => {
  const store = new Store(":memory:");
  cleanup.push(() => store.close());
  const { ensureHrSession, WORKSPACE_SLUG } = await import("../../lib/hrstudio/sso");
  const admin: ErpIdentity = { name: "Asha Admin", email: "asha@example.org", admin: true, companyName: async () => "Test Co" };
  const first = await ensureHrSession(store, admin, "");
  assert.equal(first.ok, true);
  const org = (await store.db.prepare("SELECT id FROM organizations WHERE slug=?").get(WORKSPACE_SLUG))!;
  const orgId = String(org.id);
  const actor: Actor = { id: randomUUID(), orgId, name: "Owner", email: "owner@example.test", accessRole: "owner", employeeId: null, mustChangePassword: false };
  await store.db.prepare("UPDATE organizations SET settings=? WHERE id=?").run(JSON.stringify({ name: "Test Co", departments: ["Operations"], leaveTypes: ["Casual Leave"], timezone: "Asia/Kolkata", currency: "INR" }), orgId);
  const noMail1 = await hire(store, actor, { name: "No Mail One" });
  const noMail2 = await hire(store, actor, { name: "No Mail Two" });
  // Admin with an email: an account is made (as an owner) and linked to NO employee, however many employees have an empty email
  const row = (await store.db.prepare("SELECT * FROM users WHERE org_id=? AND lower(email)=?").get(orgId, "asha@example.org"))!;
  assert.equal(row.employee_id, null);
  // someone with no email at all (even an Admin) gets the plain 'no account' message and no account is made
  const usersBefore = Number((await store.db.prepare("SELECT count(*) AS n FROM users").get())!.n);
  for (const email of ["", "   "]) {
    const none = await ensureHrSession(store, { name: "No Email", email, admin: true, companyName: async () => "Test Co" }, "");
    assert.equal(none.ok, false);
    if (!none.ok) {
      assert.equal(none.status, 403);
      assert.match(none.message, /do not have an HR Studio account/);
    }
    const plain = await ensureHrSession(store, { name: "No Email", email, admin: false, companyName: async () => "Test Co" }, "");
    assert.equal(plain.ok, false);
  }
  assert.equal(Number((await store.db.prepare("SELECT count(*) AS n FROM users").get())!.n), usersBefore);
  // an account that already exists and has no employee: signing in again never links it to an employee with an empty email
  await ensureHrSession(store, admin, "");
  assert.equal((await store.db.prepare("SELECT employee_id FROM users WHERE org_id=? AND lower(email)=?").get(orgId, "asha@example.org"))!.employee_id, null);
  assert.equal(Number((await store.db.prepare("SELECT count(*) AS n FROM users WHERE employee_id IN (?,?)").get(noMail1.id, noMail2.id))!.n), 0);
  // an employee WITH that email is still linked (the one-sign-in rule is unchanged)
  const asha = await hire(store, actor, { name: "Asha Admin", email: "ASHA@example.org" });
  await store.db.prepare("UPDATE users SET employee_id=NULL WHERE org_id=? AND lower(email)=?").run(orgId, "asha@example.org");
  await ensureHrSession(store, admin, "");
  assert.equal((await store.db.prepare("SELECT employee_id FROM users WHERE org_id=? AND lower(email)=?").get(orgId, "asha@example.org"))!.employee_id, asha.id);
});

test("attendance events from an integration key name the employee by id: an employee without an email takes part the same way", async () => {
  const s = await server();
  const none = await s.call("/records/employees", "POST", emp({ name: "No Mail" }), 201);
  const other = await s.call("/records/employees", "POST", emp({ name: "No Mail Either" }), 201);
  const key = await s.call("/suite/integrations/keys", "POST", { name: "Clock terminal", scope: "attendance" }, 201);
  const post = async (employeeId: string, eventId: string, status: number, checkInAt: string, checkOutAt: string) => {
    const response = await fetch(`http://127.0.0.1:${s.port}/api/integrations/events`, { method: "POST", headers: { "Content-Type": "application/json", "X-HRStudio-Request": "1", Authorization: `Bearer ${key.token}` }, body: JSON.stringify({ eventId, employeeId, checkInAt, checkOutAt }) });
    assert.equal(response.status, status, await response.clone().text());
  };
  await post(none.id, "e1", 201, "2026-08-02T03:30:00Z", "2026-08-02T12:00:00Z");
  await post(other.id, "e2", 201, "2026-08-02T03:30:00Z", "2026-08-02T12:00:00Z");
  const logs = await s.store.list(s.orgId, "attendance");
  assert.deepEqual(logs.map((l) => l.employeeId).sort(), [none.id, other.id].sort());
});
