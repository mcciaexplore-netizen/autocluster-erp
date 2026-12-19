/* eslint-disable */
// The payslip page end to end through ERP1's bridge (lib/hrstudio/next-handler.ts): who gets the editable page, whose data it shows, and
// where the company block comes from. Run with: npm run test:hrstudio-acdri
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ErpIdentity } from "../../lib/hrstudio/sso";

const directory = mkdtempSync(join(tmpdir(), "hrstudio-payslip-test-"));
process.env.DATABASE_PATH = join(directory, "payslip.sqlite");
const run = async (request: Request, path: string, identity?: ErpIdentity | null) =>
  (await import("../../lib/hrstudio/next-handler")).runHrStudio(request, path, identity);

const PROFILE = { address: "H-Block, Plot C-181, Pune 411 019", phone: "+91 20 0000 0000", email: "office@institute.example" };
const person = (over: Partial<ErpIdentity> = {}): ErpIdentity => ({
  name: "Olga Owner",
  email: "owner@payslip.example",
  admin: true,
  companyName: async () => "Test Institute",
  companyProfile: async () => PROFILE,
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
const json = (body: unknown) => ({ method: "POST", body: JSON.stringify(body) });
const patch = (body: unknown) => ({ method: "PATCH", body: JSON.stringify(body) });
const markup = (html: string) => html.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/g, "");
const month = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 7);

test("payslip page: editable for owner and HR, read-only for the employee, company block from the ERP profile, nothing from the browser", async () => {
  const owner = person();
  const ownerCookie = cookieOf(await call("/api/auth/me", owner));
  const employee = (name: string, email: string) => ({
    name, email, avatar: "", department: "HR", role: "Executive", status: "Active", contact: "9990001111",
    hireDate: "2026-01-12", salary: { basic: 20000, hra: 8000, allowances: 2000, deductions: 0 },
  });
  const add = async (body: any) => (await (await call("/api/records/employees", owner, json(body), ownerCookie)).json());
  const emp = await add(employee("Eva Employee", "eva@payslip.example"));
  const other = await add(employee("Otto Other", "otto@payslip.example"));
  const hrEmp = await add(employee("Hari HR", "hari@payslip.example"));
  for (const [e, role] of [[emp, "employee"], [hrEmp, "hr"]] as const) {
    assert.equal((await call("/api/users", owner, json({ employeeId: e.id, accessRole: role }), ownerCookie)).status, 201);
  }
  const empId = person({ name: "Eva Employee", email: "eva@payslip.example", admin: false });
  const hrId = person({ name: "Hari HR", email: "hari@payslip.example", admin: false, erpRole: "hr" });
  const empCookie = cookieOf(await call("/api/auth/me", empId));
  const hrCookie = cookieOf(await call("/api/auth/me", hrId));

  // Payroll, as the HR person prepares and the owner approves (HR Studio's own routes).
  let period = await (await call("/api/suite/payroll", hrId, json({ month }), hrCookie)).json();
  assert.ok(period.lines, JSON.stringify(period));
  for (const line of period.lines) {
    period = await (await call(`/api/suite/payroll/${period.id}`, hrId, patch({ version: period.version, employeeId: line.employeeId, input: { ptCategory: "Standard", reviewed: true } }), hrCookie)).json();
  }
  period = await (await call(`/api/suite/payroll/${period.id}`, hrId, json({ version: period.version, action: "Submit" }), hrCookie)).json();
  period = await (await call(`/api/suite/payroll/${period.id}`, owner, json({ version: period.version, action: "Approve" }), ownerCookie)).json();
  assert.equal(period.status, "Approved");
  const slipPath = (id: string) => `/api/suite/payroll/${period.id}/payslip/${id}`;
  const net = period.lines.find((l: any) => l.employeeId === emp.id).net;

  // Owner: the editable page, with the profile's address, phone and e-mail and the employee's own joining date.
  const asOwner = await call(slipPath(emp.id), owner, {}, ownerCookie);
  assert.equal(asOwner.status, 200);
  const ownerHtml = await asOwner.text();
  assert.match(asOwner.headers.get("content-type") ?? "", /text\/html/);
  assert.match(ownerHtml, /data-editable="1"/);
  // The logo is a picture from this site: the page's policy must let it load (a browser check found it blocked by default-src 'none'), and nothing wider.
  const policy = asOwner.headers.get("content-security-policy") ?? "";
  assert.match(policy, /img-src 'self' data: blob:;/);
  assert.match(policy, /^default-src 'none';/);
  assert.ok(ownerHtml.includes('src="/hrstudio/branding/autocluster/logo.png"'));
  assert.match(markup(ownerHtml), /contenteditable="true"/);
  assert.ok(ownerHtml.includes(PROFILE.address) && ownerHtml.includes(PROFILE.phone) && ownerHtml.includes(PROFILE.email));
  assert.ok(ownerHtml.includes("Test Institute"));
  assert.ok(ownerHtml.includes("12 Jan 2026"), "the employee's own date of joining");
  assert.ok(ownerHtml.includes(`id="net-figure" class="net-pay-amount">${net}<`));
  assert.ok(!ownerHtml.includes("98765") && !ownerHtml.includes("contact@company.com") && !/mccia/i.test(ownerHtml));
  // HR: also editable.
  const asHr = await (await call(slipPath(emp.id), hrId, {}, hrCookie)).text();
  assert.match(asHr, /data-editable="1"/);
  // The employee's own payslip: read-only, the same figures.
  const asEmp = await (await call(slipPath(emp.id), empId, {}, empCookie)).text();
  assert.match(asEmp, /data-editable="0"/);
  assert.doesNotMatch(markup(asEmp), /contenteditable/);
  assert.doesNotMatch(asEmp, /id="reset-btn"/);
  assert.ok(asEmp.includes(`id="net-figure" class="net-pay-amount">${net}<`));
  assert.ok(asEmp.includes(PROFILE.address));
  // Someone else's payslip is not theirs to open.
  assert.equal((await call(slipPath(other.id), empId, {}, empCookie)).status, 404);

  // A profile header sent by the browser is never believed: the host's own profile is used, or none.
  const spoof = Buffer.from(JSON.stringify({ address: "1 Fake Street", phone: "000", email: "fake@evil.example" })).toString("base64");
  const spoofed = await (await call(slipPath(emp.id), owner, { headers: { "x-erp-company-profile": spoof } }, ownerCookie)).text();
  assert.ok(!spoofed.includes("Fake Street") && spoofed.includes(PROFILE.address));
  const noProfile = await (await call(slipPath(emp.id), person({ companyProfile: undefined }), { headers: { "x-erp-company-profile": spoof } }, ownerCookie)).text();
  assert.ok(!noProfile.includes("Fake Street") && !noProfile.includes(PROFILE.address), "no profile: the address is blank, not invented and not from the browser");
  assert.match(noProfile, /data-ph="Company address"/);
});

test("payslip page: the sample workspace never shows the ERP organisation's address", async () => {
  const { Store } = await import("../../lib/hrstudio/server/store");
  const { createDemoWorkspace } = await import("../../lib/hrstudio/server/demo");
  const { populateDemoSamples } = await import("../../lib/hrstudio/server/demo-samples");
  // A second connection to the same file makes the sample workspace (the running bridge keeps its own).
  const store = new Store(process.env.DATABASE_PATH!);
  try {
    await createDemoWorkspace(store);
    await populateDemoSamples(store);
  } finally {
    await store.close();
  }
  const demoEmployee = person({ name: "Demo Employee", email: "employee@demo-company.example", admin: false, demoRole: "employee" });
  const first = await call("/api/auth/me", demoEmployee);
  assert.equal(first.status, 200);
  const cookie = cookieOf(first);
  const suite = await (await call("/api/suite", demoEmployee, {}, cookie)).json();
  const period = suite.payroll.find((p: any) => ["Approved", "Paid"].includes(p.status));
  assert.ok(period, "the sample workspace has an approved payroll period");
  const me = (await (await call("/api/auth/me", demoEmployee, {}, cookie)).json()).user;
  const html = await (await call(`/api/suite/payroll/${period.id}/payslip/${me.employeeId}`, demoEmployee, {}, cookie)).text();
  assert.match(html, /<title>Payslip /);
  assert.ok(!html.includes(PROFILE.address) && !html.includes(PROFILE.phone) && !html.includes(PROFILE.email));
  assert.doesNotMatch(html, /mccia/i);
});
