/**
 * The ERPOne onboarding import (scripts/onboarding): the template is generated, a few rows are filled in, and the import runs
 * on a fresh ERP (no demo data): a check-only run writes nothing, --apply writes everything through the app's writers, and a second
 * --apply changes nothing. Bad rows are reported with their row numbers and nothing is written. DEMO_MODE refuses to run.
 */
import { asc, eq, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import type ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { aprApproverRules, aprDepartments } from "@/db/schema-approvals";
import * as pa from "@/db/schema-payadv";
import { createAuth } from "@/lib/auth/better-auth";
import { Store } from "@/lib/hrstudio/server/store";
import { ensureHrSession } from "@/lib/hrstudio/sso";
import { wipe } from "@/scripts/demo-data";
import { formatReport, importOnboarding, type ImportReport } from "@/scripts/onboarding/importer";
import { FIRST_DATA_ROW, TAB, TABS } from "@/scripts/onboarding/sheets";
import { buildTemplate } from "@/scripts/onboarding/template";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
const auth = createAuth(db);

/** Writes rows (by column key) under the example row of a tab. */
function fill(wb: ExcelJS.Workbook, tab: string, rows: Record<string, string | number | Date>[]) {
  const def = TABS.find((t) => t.name === tab)!;
  const ws = wb.getWorksheet(tab)!;
  rows.forEach((r, i) => {
    for (const [key, value] of Object.entries(r)) ws.getCell(FIRST_DATA_ROW + i, def.columns.findIndex((c) => c.key === key) + 1).value = value;
  });
}

async function filledWorkbook(): Promise<Buffer> {
  const wb = await buildTemplate();
  fill(wb, TAB.organisation, [{ name: "AutoCluster Test", code: "ACT", address: "Bhosari, Pune" }]);
  fill(wb, TAB.departments, [
    { code: "RPT", name: "Rapid Prototyping", isLab: "Yes", sortOrder: 1 },
    { code: "PPF", name: "Plastics and Polymers", isLab: "Yes", sortOrder: 2 },
    { code: "ADM", name: "Administration", isLab: "No", sortOrder: 3 },
    { code: "hr", name: "Human Resources", isLab: "No" },
  ]);
  fill(wb, TAB.branches, [{ name: "Head office", code: "HO" }, { name: "Chakan plant" }]);
  fill(wb, TAB.designations, [{ name: "Manager" }, { name: "Engineer" }, { name: "Driver" }]);
  fill(wb, TAB.staff, [
    { name: "Asha Admin", email: "Asha@AutoCluster.test", mobile: "98220 00001", role: "Admin", branch: "Head office", designation: "Manager", canSignIn: "Yes" },
    { name: "Ravi Manager", email: "ravi@autocluster.test", departments: "RPT, PPF", role: "Manager", branch: "head office", designation: "Manager", canSignIn: "Yes" },
    { name: "Neha Engineer", email: "neha@autocluster.test", departments: "RPT", role: "Sales", branch: "Chakan plant", designation: "Engineer", canSignIn: "Yes" },
    { name: "Om Operator", email: "om@autocluster.test", departments: "PPF", role: "Operator", canSignIn: "No" },
  ]);
  fill(wb, TAB.levels, [
    { form: "Spending", level: 1, label: "Head of department", from: 0, below: 50000, approvers: "ravi@autocluster.test" },
    { form: "Spending", level: 2, label: "Final approver", from: "0", approvers: "asha@autocluster.test, ravi@autocluster.test" },
    { form: "HR", level: 1, label: "HR approver", approvers: "ravi@autocluster.test" },
    { form: "Budget", level: 2, label: "Director", from: "1,00,000", approvers: "asha@autocluster.test" },
  ]);
  fill(wb, TAB.vendors, [
    { companyName: "Sharma Printers", contactPerson: "Rakesh Sharma", contactPhone: "9822000101", gstin: "27AAAPS1234C1Z5", address: "Shivajinagar, Pune", isMsme: "Yes", udyamNumber: "UDYAM-MH-26-0012345" },
    { companyName: "Precision Tools", contactPhone: "+919822000102", email: "sales@precision.test", isMsme: "No" },
  ]);
  fill(wb, TAB.authorities, [
    { name: "Ravi Manager", email: "ravi@autocluster.test", isExecutive: "No", recommendsFor: "Everyone" },
    { name: "Outside Director", email: "director@outside.test", isExecutive: "Yes", recommendsFor: "neha@autocluster.test" },
  ]);
  fill(wb, TAB.hrOnly, [
    { name: "Ramesh Pawar", email: "ramesh@autocluster.test", phone: "9822000555", department: "General", designation: "Driver", joiningDate: "01-04-2024" },
    { name: "Sunita Kale", email: "sunita@autocluster.test", phone: "9822000556", department: "ADM", designation: "Housekeeping", joiningDate: new Date(Date.UTC(2023, 5, 15)) },
    { name: "Vijay Shinde", email: "vijay@autocluster.test", phone: "9822000557", department: "General", designation: "Security", joiningDate: "5/1/2022" },
  ]);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

async function counts() {
  const n = async (table: PgTable) => (await db.select({ n: sql<number>`count(*)::int` }).from(table))[0].n;
  return {
    departments: await n(s.departments),
    branches: await n(s.branches),
    designations: await n(s.designations),
    users: await n(s.appUsers),
    authUsers: await n(s.authUsers),
    teamMembers: await n(s.teamMembers),
    orgs: await n(pa.paOrganizations),
    members: await n(pa.paOrgMembers),
    employees: await n(pa.paEmployees),
    vendors: await n(pa.paVendors),
    suppliers: await n(s.invSuppliers),
    authorities: await n(pa.paAuthorities),
    employeeAuthorities: await n(pa.paEmployeeAuthorities),
    rules: await n(aprApproverRules),
  };
}

const noChanges = (r: ImportReport) => Object.values(r.tallies).every((t) => t.added === 0 && t.changed === 0);

describe.skipIf(skip)("onboarding import (database)", () => {
  let hr: Store;
  let file: Buffer;

  beforeAll(async () => {
    process.env.DEMO_MODE = "false";
    await wipe(db);
    await db.execute(sql`truncate branches, designations, apr_approver_rules, apr_departments, apr_branches restart identity cascade`);
    const { rows } = await db.execute<{ tablename: string }>(sql`select tablename from pg_tables where schemaname = 'public' and tablename like 'pa\_%'`);
    await db.execute(sql.raw(`truncate ${rows.map((r) => `"${r.tablename}"`).join(", ")} restart identity cascade`));
    // HR Studio, opened once by an Admin (its company workspace exists).
    hr = new Store(":memory:");
    await ensureHrSession(hr, { name: "HR Owner", email: "owner@autocluster.test", admin: true, companyName: async () => "AutoCluster Test" } as never, "");
    file = await filledWorkbook();
  });

  afterAll(async () => {
    await hr?.close();
    await pool.end();
  });

  it("the template is generic, with dropdowns on rows 4 to 503 of every listed column and DD-MM-YYYY dates", async () => {
    const wb = await buildTemplate();
    for (const tab of TABS) {
      const ws = wb.getWorksheet(tab.name)!;
      const model = (ws as unknown as { dataValidations: { model: Record<string, { type: string }> } }).dataValidations.model;
      tab.columns.forEach((c, i) => {
        if (!c.list) return;
        const L = String.fromCharCode(65 + i);
        const range = Object.keys(model).find((k) => k.startsWith(`${L}3:`));
        expect(range, `${tab.name} ${c.header}`).toBe(`${L}3:${L}503`);
        expect(model[range!].type).toBe("list");
      });
      // Clearly made-up examples only.
      const example = JSON.stringify(ws.getRow(3).values);
      expect(example).not.toMatch(/autocluster|acdri|bhosari/i);
    }
    const hr = wb.getWorksheet(TAB.hrOnly)!;
    const dateCol = TABS.find((t) => t.name === TAB.hrOnly)!.columns.findIndex((c) => c.key === "joiningDate") + 1;
    expect(hr.getCell(503, dateCol).numFmt).toBe("dd-mm-yyyy");
    expect(JSON.stringify(wb.getWorksheet(TAB.organisation)!.getRow(3).values)).toMatch(/Example Pvt Ltd/);
  });

  it("refuses to run on the demo site unless told to", async () => {
    process.env.DEMO_MODE = "true";
    try {
      const r = await importOnboarding(db, auth, file, { apply: true, hrStore: hr });
      expect(r.ok).toBe(false);
      expect(r.lines.join(" ")).toMatch(/DEMO_MODE is true/);
      expect((await counts()).departments).toBe(0);
    } finally {
      process.env.DEMO_MODE = "false";
    }
  });

  it("reports bad rows with their row numbers and writes nothing", async () => {
    const wb = await buildTemplate();
    fill(wb, TAB.departments, [{ code: "1X", name: "Bad code", isLab: "Maybe" }]);
    fill(wb, TAB.staff, [{ name: "No Role", email: "not-an-email", role: "Boss", departments: "ZZZ", canSignIn: "Yes" }]);
    fill(wb, TAB.levels, [{ form: "Budget", level: 1, label: "Wrong start", approvers: "nobody@autocluster.test" }]);
    const r = await importOnboarding(db, auth, Buffer.from(await wb.xlsx.writeBuffer()), { apply: true, hrStore: hr });
    expect(r.ok).toBe(false);
    expect(r.applied).toBe(false);
    const text = formatReport(r);
    expect(text).toMatch(/Departments row 4: Code "1X"/);
    expect(text).toMatch(/Departments row 4: Lab department: "Maybe" should be Yes or No/);
    expect(text).toMatch(/Staff row 4: Email "not-an-email" doesn't look right/);
    expect(text).toMatch(/Staff row 4: Role "Boss"/);
    expect(text).toMatch(/Staff row 4: Department code "ZZZ"/);
    expect(text).toMatch(/Approval levels row 4: Approver nobody@autocluster.test is not in the Staff tab/);
    expect(text).toMatch(/budget levels start at 2/);
    expect(await counts()).toMatchObject({ departments: 0, users: 0, orgs: 0 });
  });

  it("a check-only run writes nothing; --apply imports everything through the app's writers", async () => {
    const dry = await importOnboarding(db, auth, file, { apply: false, hrStore: hr });
    expect(formatReport(dry)).not.toMatch(/Problems/);
    expect(dry.ok).toBe(true);
    expect(dry.lines.join("\n")).toMatch(/Departments: 4 new/);
    expect(await counts()).toMatchObject({ departments: 0, users: 0, orgs: 0, vendors: 0 });

    const r = await importOnboarding(db, auth, file, { apply: true, hrStore: hr });
    expect(formatReport(r)).not.toMatch(/Problems/);
    expect(r.ok).toBe(true);
    expect(r.tallies[TAB.staff]).toEqual({ added: 4, changed: 0, unchanged: 0 });
    // Never a password in the report.
    expect(formatReport(r)).not.toMatch(/Mango|Delta|River|Cedar|Amber|Falcon|Tiger|Lotus|Orbit|Maple|Coral|Pearl|Comet|Sable|Indigo|Saffron|Monsoon|Harbor|Summit|Garnet|Quartz|Willow|Ember|Nimbus/);
    expect(r.needsPassword.map((x) => x.email).sort()).toEqual(["asha@autocluster.test", "neha@autocluster.test", "ravi@autocluster.test"]);

    // Lists: the example rows were skipped.
    const depts = await db.select().from(s.departments).orderBy(asc(s.departments.sortOrder));
    expect(depts.map((d) => [d.code, d.isLab])).toEqual([["RPT", true], ["PPF", true], ["ADM", false], ["HR", false]]);
    expect((await db.select().from(s.branches)).map((b) => [b.name, b.code]).sort()).toEqual([["Chakan plant", null], ["Head office", "HO"]]);
    expect(await db.select().from(s.designations)).toHaveLength(3);

    // Staff: as Settings > Users makes them.
    const users = await db.select().from(s.appUsers);
    const user = (email: string) => users.find((u) => u.email === email)!;
    expect(user("asha@autocluster.test")).toMatchObject({ fullName: "Asha Admin", mobile: "9822000001", canSignIn: true, mustChangePassword: true, allDepartments: true });
    expect(user("om@autocluster.test")).toMatchObject({ canSignIn: false, authUserId: null });
    expect(user("ravi@autocluster.test").allDepartments).toBe(false);
    const raviDepts = await db.select().from(s.userDepartments).where(eq(s.userDepartments.userId, user("ravi@autocluster.test").id));
    expect(raviDepts.map((d) => d.deptCode).sort()).toEqual(["PPF", "RPT"]);
    const roleNames = await db.select({ email: s.appUsers.email, role: s.roles.name }).from(s.userRoles).innerJoin(s.roles, eq(s.roles.id, s.userRoles.roleId)).innerJoin(s.appUsers, eq(s.appUsers.id, s.userRoles.userId));
    expect(roleNames.find((x) => x.email === "neha@autocluster.test")?.role).toBe("Sales");
    expect(user("neha@autocluster.test").branchId).toBeTruthy();

    // Payment Desk: the organisation, its staff from the ERP, sign-in staff as members, vendors = suppliers, authorities.
    const [org] = await db.select().from(pa.paOrganizations);
    expect(org.code).toBe("ACT");
    expect(await db.select().from(pa.paEmployees)).toHaveLength(4);
    expect(await db.select().from(pa.paOrgMembers)).toHaveLength(3);
    const vendors = await db.select().from(pa.paVendors);
    expect(vendors.find((v) => v.companyName === "Sharma Printers")).toMatchObject({ isMsme: true, gstin: "27AAAPS1234C1Z5", udyamNumber: "UDYAM-MH-26-0012345" });
    expect(vendors.every((v) => v.invSupplierId)).toBe(true);
    expect((await db.select().from(s.invSuppliers)).map((x) => x.name).sort()).toEqual(["Precision Tools", "Sharma Printers"]);
    const auths = await db.select().from(pa.paAuthorities);
    const ravi = auths.find((a) => a.name === "Ravi Manager")!;
    const director = auths.find((a) => a.name === "Outside Director")!;
    expect(ravi.employeeId).toBeTruthy();
    expect(director).toMatchObject({ isExecutive: true, employeeId: null });
    const emps = await db.select().from(pa.paEmployees);
    const links = await db.select().from(pa.paEmployeeAuthorities).orderBy(asc(pa.paEmployeeAuthorities.sortOrder));
    const of = (email: string) => links.filter((l) => l.employeeId === emps.find((e) => e.email === email)!.id).map((l) => l.authorityId);
    expect(of("neha@autocluster.test")).toEqual([ravi.id, director.id]);
    expect(of("om@autocluster.test")).toEqual([ravi.id]);
    expect(of("ravi@autocluster.test")).toEqual([]);
    const [raviMember] = await db.select().from(pa.paOrgMembers).where(eq(pa.paOrgMembers.appUserId, user("ravi@autocluster.test").id));
    expect(raviMember.authorityId).toBe(ravi.id);
    expect(r.notImported.join(" ")).toMatch(/Outside Director .* emailed link/);

    // Approvals: levels per form (budget levels are stored from 1: level 1 of a budget is the requester's pick), lists in line.
    const rules = await db.select().from(aprApproverRules);
    const brief = rules.map((x) => `${x.requestType} ${x.stepNo} ${x.stepLabel} ${Number(x.minAmountPaise)}-${x.maxAmountPaise === null ? "" : Number(x.maxAmountPaise)}`).sort();
    expect(brief).toEqual(["budget 1 Director 10000000-", "expenditure_large 1 Head of department 0-5000000", "expenditure_large 2 Final approver 0-", "hr 1 HR approver 0-"]);
    expect(rules.find((x) => x.stepLabel === "Final approver")!.approverUserIds).toEqual([user("asha@autocluster.test").id, user("ravi@autocluster.test").id]);
    expect(await db.select().from(aprDepartments)).toHaveLength(4);

    // HR Studio: every ERP user has a record; the HR-only people were added by HR Studio's own store.
    const [ws] = await hr.db.prepare("SELECT id FROM organizations").all();
    const hrPeople = await hr.list(String(ws.id), "employees");
    for (const email of ["asha@autocluster.test", "ravi@autocluster.test", "neha@autocluster.test", "om@autocluster.test"]) expect(hrPeople.some((e) => e.email === email && e.erpUserId)).toBe(true);
    expect(hrPeople.find((e) => e.email === "ramesh@autocluster.test")).toMatchObject({ department: "General", role: "Driver", hireDate: "2024-04-01", contact: "9822000555" });
    expect(hrPeople.find((e) => e.email === "sunita@autocluster.test")).toMatchObject({ department: "Administration", hireDate: "2023-06-15" });
    // DD-MM-YYYY: 5/1/2022 is 5 January.
    expect(hrPeople.find((e) => e.email === "vijay@autocluster.test")).toMatchObject({ hireDate: "2022-01-05" });
    expect(hrPeople.some((e) => String(e.email).endsWith("@example.com"))).toBe(false);
  });

  it("a second --apply changes nothing", async () => {
    const before = await counts();
    const [ws] = await hr.db.prepare("SELECT id FROM organizations").all();
    const hrBefore = (await hr.list(String(ws.id), "employees")).map((e) => `${e.id}:${e.version}`).sort();
    const usersBefore = (await db.select().from(s.appUsers)).map((u) => `${u.id}:${u.updatedAt.toISOString()}`).sort();

    const r = await importOnboarding(db, auth, file, { apply: true, hrStore: hr });
    expect(formatReport(r)).not.toMatch(/Problems/);
    expect(r.ok).toBe(true);
    expect(noChanges(r)).toBe(true);
    expect(r.needsPassword).toEqual([]);
    expect(await counts()).toEqual(before);
    expect((await db.select().from(s.appUsers)).map((u) => `${u.id}:${u.updatedAt.toISOString()}`).sort()).toEqual(usersBefore);
    expect((await hr.list(String(ws.id), "employees")).map((e) => `${e.id}:${e.version}`).sort()).toEqual(hrBefore);
  });
});
