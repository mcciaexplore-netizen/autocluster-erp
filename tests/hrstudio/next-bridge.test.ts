/* eslint-disable */
// ERP1 addition (not in the original): the Next.js bridge (lib/hrstudio/next-handler.ts) and the one-sign-in step (lib/hrstudio/sso.ts).
// Run with: npm run test:hrstudio (needs --conditions=react-server because the bridge imports "server-only").
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ErpIdentity } from "../../lib/hrstudio/sso";

const directory = mkdtempSync(join(tmpdir(), "hrstudio-bridge-test-"));
process.env.DATABASE_PATH = join(directory, "bridge.sqlite");
const run = async (request: Request, path: string, identity?: ErpIdentity | null) =>
  (await import("../../lib/hrstudio/next-handler")).runHrStudio(request, path, identity);

const person = (over: Partial<ErpIdentity> = {}): ErpIdentity => ({
  name: "Asha Admin",
  email: "asha@bridge.example",
  admin: true,
  companyName: async () => "Bridge Co",
  ...over,
});

const call = (path: string, identity: ErpIdentity | null, init: RequestInit = {}, cookie = "") =>
  run(
    new Request("http://localhost:3001/api/hr" + path.replace(/^\/api/, ""), {
      ...init,
      headers: { "content-type": "application/json", "x-hrstudio-request": "1", origin: "http://localhost:3001", ...(cookie ? { cookie } : {}), ...(init.headers as object) },
    }),
    path,
    identity,
  );
const cookieOf = (response: Response) => response.headers.getSetCookie()[0]?.split(";")[0] ?? "";

test("one sign-in: an ERP1 Admin opens HR Studio straight away as the owner, in a company workspace made for them", async () => {
  // The device-events style path (no ERP1 person) still needs an HR Studio session, as in the original.
  assert.equal((await call("/api/auth/me", null)).status, 401);

  const first = await call("/api/auth/me", person());
  assert.equal(first.status, 200);
  const set = first.headers.getSetCookie();
  assert.equal(set.length, 1);
  assert.match(set[0], /^hrstudio_session=/);
  assert.match(set[0], /HttpOnly/i);
  const body = await first.json();
  assert.equal(body.user.accessRole, "owner");
  assert.equal(body.user.email, "asha@bridge.example");
  assert.equal(body.user.mustChangePassword, false);
  assert.equal(body.company.name, "Bridge Co");

  // The browser keeps the cookie: no new session is made on the next calls.
  const cookie = cookieOf(first);
  const again = await call("/api/state", person(), {}, cookie);
  assert.equal(again.status, 200);
  assert.equal(again.headers.getSetCookie().length, 0);
  assert.ok(Array.isArray((await again.json()).employees));

  // A browser change without the original's request header is refused, as in the original.
  const noHeader = await run(new Request("http://localhost:3001/api/hr/auth/logout", { method: "POST", headers: { cookie, origin: "http://localhost:3001" } }), "/api/auth/logout", person());
  assert.equal(noHeader.status, 403);
});

test("one sign-in: HR Studio's own sign-in, registration and password endpoints are not offered", async () => {
  for (const path of ["/api/auth/login", "/api/auth/register", "/api/auth/demo", "/api/auth/password"]) {
    const response = await call(path, person(), { method: "POST", body: "{}" });
    assert.equal(response.status, 404, path);
  }
});

test("one sign-in: other people come in with the account the owner made for them, at the access the owner chose", async () => {
  const owner = person();
  const ownerCookie = cookieOf(await call("/api/auth/me", owner));

  // Nobody has made them an account yet.
  const hr = person({ name: "Hari HR", email: "Hari@bridge.example", admin: false });
  const none = await call("/api/auth/me", hr);
  assert.equal(none.status, 403);
  assert.match((await none.json()).error, /do not have an HR Studio account/);

  // The owner adds the employee to the directory and creates an HR account for them, as in the original.
  const added = await call("/api/records/employees", owner, {
    method: "POST",
    body: JSON.stringify({
      name: "Hari HR", email: "hari@bridge.example", avatar: "", department: "HR", role: "HR Executive", status: "Active", contact: "9990001111",
      hireDate: "2026-01-12", salary: { basic: 20000, hra: 8000, allowances: 1000, deductions: 500 },
    }),
  }, ownerCookie);
  assert.equal(added.status, 201);
  const employee = await added.json();
  const made = await call("/api/users", owner, { method: "POST", body: JSON.stringify({ employeeId: employee.id, accessRole: "hr" }) }, ownerCookie);
  assert.equal(made.status, 201);

  // The temporary password is not needed any more: the ERP1 sign-in (same email, any letter case) opens it.
  const opened = await call("/api/auth/me", hr);
  assert.equal(opened.status, 200);
  const hrCookie = cookieOf(opened);
  const hrBody = await opened.json();
  assert.equal(hrBody.user.accessRole, "hr");
  assert.equal(hrBody.user.employeeId, employee.id);
  assert.equal(hrBody.user.mustChangePassword, false);
  assert.equal((await call("/api/state", hr, {}, hrCookie)).status, 200);

  // Someone else signing in to ERP1 in the same browser does not inherit that session.
  const switched = await call("/api/auth/me", owner, {}, hrCookie);
  assert.equal(switched.status, 200);
  assert.equal((await switched.json()).user.accessRole, "owner");
  assert.ok(cookieOf(switched).startsWith("hrstudio_session="));

  // Switching an account off in HR Studio keeps that person out.
  const accounts = await (await call("/api/users", owner, {}, ownerCookie)).json();
  const account = accounts.find((a: any) => a.email === "hari@bridge.example");
  assert.equal((await call(`/api/users/${account.id}`, owner, { method: "PATCH", body: JSON.stringify({ active: false }) }, ownerCookie)).status, 200);
  const off = await call("/api/auth/me", hr);
  assert.equal(off.status, 403);
  assert.match((await off.json()).error, /switched off/);
});

test("ERPOne: the HR permissions in Settings > Roles give the HR Studio access level (hr.manage -> HR), raising an account but never lowering it", async () => {
  const owner = person();
  cookieOf(await call("/api/auth/me", owner));
  // hr.manage: an HR account is made on first visit, no owner step needed.
  const manager = person({ name: "Mira Manager", email: "mira@bridge.example", admin: false, erpRole: "hr" });
  const first = await call("/api/auth/me", manager);
  assert.equal(first.status, 200);
  assert.equal((await first.json()).user.accessRole, "hr");
  // Only hr.use (erpRole null): still needs the account the owner made, as before.
  const plain = await call("/api/auth/me", person({ name: "Pia Plain", email: "pia@bridge.example", admin: false, erpRole: null }));
  assert.equal(plain.status, 403);
  // An HR account whose person later gets hr.setup becomes the owner...
  const raised = await call("/api/auth/me", person({ name: "Mira Manager", email: "mira@bridge.example", admin: true, erpRole: "owner" }));
  assert.equal((await raised.json()).user.accessRole, "owner");
  // ...and keeps it when hr.setup is taken away again (HR Studio's own setting decides lowering).
  const kept = await call("/api/auth/me", manager);
  assert.equal((await kept.json()).user.accessRole, "owner");
});

test("one sign-in on the demo site: the ERP1 demo role picks the HR Studio sample account", async () => {
  const { Store } = await import("../../lib/hrstudio/server/store");
  const { createDemoWorkspace } = await import("../../lib/hrstudio/server/demo");
  const { populateDemoSamples } = await import("../../lib/hrstudio/server/demo-samples");
  const { ensureHrSession } = await import("../../lib/hrstudio/sso");
  const { digest } = await import("../../lib/hrstudio/server/auth");
  const store = new Store(":memory:");
  const roleOf = async (token: string) =>
    (await store.db.prepare("SELECT u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?").get(digest(token)))?.role;
  try {
    // No sample workspace on this server yet: a demo Admin is handled like any company Admin.
    const fallback = await ensureHrSession(store, person({ demoRole: "owner" }), "");
    assert.ok(fallback.ok && fallback.token);
    assert.equal((await store.db.prepare("SELECT slug FROM organizations").all()).map((o: any) => o.slug).join(), "erpone");

    await createDemoWorkspace(store);
    await populateDemoSamples(store);
    const tokens: Record<string, string> = {};
    for (const role of ["owner", "hr", "employee"] as const) {
      const result = await ensureHrSession(store, person({ name: "Demo " + role, email: role + "@demo.example", demoRole: role }), "");
      assert.ok(result.ok && result.token);
      assert.equal(await roleOf(result.token!), role);
      tokens[role] = result.token!;
    }
    // The browser keeps its session while the ERP1 role stays the same...
    const same = await ensureHrSession(store, person({ demoRole: "hr" }), tokens.hr);
    assert.ok(same.ok && same.token === null);
    // ...and gets another one after "Switch role" in ERP1.
    const switched = await ensureHrSession(store, person({ demoRole: "employee" }), tokens.hr);
    assert.ok(switched.ok && switched.token && (await roleOf(switched.token)) === "employee");
  } finally {
    await store.close();
  }
});

test("bridge: unknown route comes back intact", async () => {
  const missing = await call("/api/nope", person());
  assert.ok([401, 404].includes(missing.status));
  try { rmSync(directory, { recursive: true, force: true }); } catch {} // the open SQLite file may stay locked on Windows
});
