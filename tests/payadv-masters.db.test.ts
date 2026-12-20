/**
 * Payment Desk master data (staff roster, Recommending Authorities, vendors and their bank accounts,
 * departments / branches / designations, the Excel / CSV import and the typeahead routes).
 *
 * What is checked, end to end against a real database:
 * - another organisation's ids are never readable or changeable (writers, actions, loaders, routes);
 * - a person without staff.manage / vendors.manage / org.settings can't call the actions;
 * - switching off a staff member or an authority that open requests depend on is warned about first
 *   (the original's warn-then-confirm rule) and only done with `force`;
 * - the bank-accounts route applies the restrictedToEmails rule in the query, with the SIGNED-IN person's email;
 * - the import is all-or-nothing and never creates departments / branches / designations / authorities.
 */
import ExcelJS from "exceljs";
import { and, eq, inArray, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { importStaffRows } from "@/db/payadv/import-writer";
import { attachMember, createOrganization } from "@/db/payadv/org-writer";
import { DeactivationWarning, saveAuthority, saveEmployee, setAuthorityActive, setEmployeeActive } from "@/db/payadv/staff-writer";
import { moveStructureItem, saveStructureItem, setStructureActive } from "@/db/payadv/structure-writer";
import * as vendorWriter from "@/db/payadv/vendor-writer";
import { captureVendorBankAccount, isActiveVendor, listVisibleBankAccounts, saveVendor, setBankAccountRestrictions, setVendorActive } from "@/db/payadv/vendor-writer";
import * as s from "@/db/schema";
import * as pa from "@/db/schema-payadv";
import type { CurrentUser } from "@/lib/auth/current-user";
import { SIGNED_OUT_MESSAGE } from "@/lib/auth-messages";
import { importStaffAction, importVendorsAction, previewStaffImportAction, previewVendorImportAction, staffProblemRowsAction } from "@/lib/payadv/actions/import";
import { saveAuthorityAction, saveStaffAction, setAuthorityActiveAction, setStaffActiveAction } from "@/lib/payadv/actions/staff";
import { moveStructureAction, saveStructureAction, setStructureActiveAction } from "@/lib/payadv/actions/structure";
import { restrictBankAccountAction, saveVendorAction, setVendorActiveAction } from "@/lib/payadv/actions/vendors";
import { getStaffForm, getStaffPage } from "@/lib/payadv/data/staff";
import { getStructurePage } from "@/lib/payadv/data/structure";
import { getVendorForEdit, getVendorsPage } from "@/lib/payadv/data/vendors";
import { isBankAccountVisibleToEmail } from "@/lib/payadv/masters/bank-accounts";
import { MAX_STAFF_IMPORT_ROWS } from "@/lib/payadv/import/staff";
import { GET as bankAccountsGET } from "@/app/api/payment-desk/vendors/[id]/bank-accounts/route";
import { GET as vendorSearchGET } from "@/app/api/payment-desk/vendors/search/route";
import { GET as staffSearchGET } from "@/app/api/payment-desk/staff/search/route";
import { GET as staffTemplateGET } from "@/app/api/payment-desk/staff/import-template/route";
import { GET as vendorTemplateGET } from "@/app/api/payment-desk/vendors/import-template/route";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;

// The app's own database handle (what `@/db` gives the actions, loaders and routes) and who is signed in.
const shared = vi.hoisted(() => ({ current: null as CurrentUser | null, orgCookie: undefined as string | undefined, pool: null as { end: () => Promise<void> } | null }));
vi.mock("@/db", async () => {
  const { testDb: make } = await import("./helpers");
  const t = make();
  shared.pool = t.pool;
  return { db: t.db };
});
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => shared.current }));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: (n: string) => (n === "pa_org" && shared.orgCookie ? { value: shared.orgCookie } : undefined), set: () => {}, delete: () => {} }),
}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(fn: T) => fn }));

const { db, pool } = testDb();

// ---- Helpers ---------------------------------------------------------------------------------------
interface Person {
  user: CurrentUser;
  email: string;
  memberId: string;
}

async function makePerson(orgId: string, roleKeys: string[], email: string): Promise<Person> {
  const [tm] = await db.insert(s.teamMembers).values({ name: email, email, isActive: false }).returning();
  const [u] = await db.insert(s.appUsers).values({ teamMemberId: tm.id, fullName: email, email, canSignIn: true }).returning();
  const roles = await db.select().from(pa.paRoles).where(and(eq(pa.paRoles.orgId, orgId), inArray(pa.paRoles.key, roleKeys)));
  // Roles that can act as an authority need a linked Recommending Authority; use a switched-off one so it never shows in any list.
  const needsAuthority = roles.some((r) => r.permissions.includes("authority.act"));
  const authorityId = needsAuthority ? (await db.insert(pa.paAuthorities).values({ orgId, name: `Linked to ${email}`, email, isActive: false }).returning())[0].id : null;
  const memberId = await attachMember(db, orgId, u.id, { roleIds: roles.map((r) => r.id), authorityId });
  const user: CurrentUser = { id: u.id, authUserId: "t", sessionId: "t", name: email, email, mobile: null, teamMemberId: tm.id, mustChangePassword: false, isDemo: false, allDepartments: true, departments: [], roles: [], grants: { "payadv.access": true } };
  return { user, email, memberId };
}
const as = (p: Person | null) => {
  shared.current = p?.user ?? null;
};

let serial = 0;
async function insertRequest(orgId: string, authorityId: string, o: Partial<typeof pa.paRequests.$inferInsert> = {}) {
  serial++;
  const [r] = await db
    .insert(pa.paRequests)
    .values({
      orgId,
      requestType: "PAYMENT_ADVICE",
      serialNo: `T/${serial}`,
      financialYear: "2026-27",
      status: "SUBMITTED",
      formDate: "2026-12-01",
      payeeName: "Payee",
      payeeAddress: "Addr",
      billNo: "B1",
      billDate: "2026-12-01",
      amount: "100.00",
      natureOfExpenditure: "Stationery",
      paymentMode: "NEFT",
      submittedByName: "Someone Else",
      submittedByEmail: "someone.else@example.org",
      submittedByDepartment: "Accounts",
      recommendingAuthorityId: authorityId,
      submittedAt: new Date("2026-12-01T10:00:00Z"),
      ...o,
    })
    .returning();
  return r;
}
async function insertRefund(orgId: string, authorityId: string, o: Partial<typeof pa.paRefundRequests.$inferInsert> = {}) {
  serial++;
  const [r] = await db
    .insert(pa.paRefundRequests)
    .values({
      orgId,
      serialNo: `R/${serial}`,
      financialYear: "2026-27",
      requestDate: "2026-12-02",
      submittedByName: "Refund Person",
      submittedByEmail: "refund.person@example.org",
      submittedByDepartment: "Accounts",
      branch: "Head Office",
      recommendingAuthority: "Auth",
      authorityId,
      payeeName: "P",
      basicAmount: "100.00",
      gstAmount: "0.00",
      totalAmount: "100.00",
      natureOfExpenditure: "Refund",
      fromDate: "2026-12-01",
      ...o,
    })
    .returning();
  return r;
}

const msg = async (p: Promise<{ ok: boolean; message?: string }>) => {
  const r = await p;
  return r.ok ? "OK" : r.message;
};
const DENIED = /^You don't have permission to/;

async function xlsxFile(name: string, sheet: string, grid: (string | number)[][]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheet);
  grid.forEach((r) => ws.addRow(r));
  const bytes = new Uint8Array(await wb.xlsx.writeBuffer());
  return new File([bytes], name);
}
const csvFile = (name: string, text: string) => new File([new TextEncoder().encode(text)], name);
const form = (file: File) => {
  const f = new FormData();
  f.set("file", file);
  return f;
};
const countOf = async (t: typeof pa.paDepartments | typeof pa.paBranches | typeof pa.paDesignations | typeof pa.paAuthorities | typeof pa.paEmployees | typeof pa.paVendors, orgId: string) => {
  const x = t as typeof pa.paDepartments;
  return (await db.select({ n: sql<number>`count(*)::int` }).from(x).where(eq(x.orgId, orgId)))[0].n;
};

describe.skipIf(skip)("Payment Desk master data (database)", () => {
  let A: { id: string; admin: Person; finance: Person; employee: Person };
  let B: { id: string; admin: Person };
  // Organisation A's lists and B's lists
  let aDept: typeof pa.paDepartments.$inferSelect, aBranch: typeof pa.paBranches.$inferSelect, aDesig: typeof pa.paDesignations.$inferSelect;
  let aAuth1: typeof pa.paAuthorities.$inferSelect, aAuth2: typeof pa.paAuthorities.$inferSelect;
  let bDept: typeof pa.paDepartments.$inferSelect, bBranch: typeof pa.paBranches.$inferSelect, bDesig: typeof pa.paDesignations.$inferSelect, bAuth: typeof pa.paAuthorities.$inferSelect;
  let bEmp: typeof pa.paEmployees.$inferSelect, bVendor: typeof pa.paVendors.$inferSelect, bAccount: typeof pa.paVendorBankAccounts.$inferSelect;

  beforeAll(async () => {
    const a = await createOrganization(db, { name: "Alpha Chamber", code: "ALPHA" });
    const b = await createOrganization(db, { name: "Beta Chamber", code: "BETA" });
    A = { id: a.id, admin: await makePerson(a.id, ["ORG_ADMIN"], "admin@masters-alpha.test"), finance: await makePerson(a.id, ["FINANCE_ALL"], "finance@masters-alpha.test"), employee: await makePerson(a.id, ["EMPLOYEE"], "employee@masters-alpha.test") };
    B = { id: b.id, admin: await makePerson(b.id, ["ORG_ADMIN"], "admin@masters-beta.test") };

    [aDept] = await db.insert(pa.paDepartments).values({ orgId: a.id, name: "Accounts", code: "ACC", sortOrder: 1 }).returning();
    [aBranch] = await db.insert(pa.paBranches).values({ orgId: a.id, name: "Head Office", sortOrder: 1 }).returning();
    [aDesig] = await db.insert(pa.paDesignations).values({ orgId: a.id, name: "Executive", sortOrder: 1 }).returning();
    [aAuth1] = await db.insert(pa.paAuthorities).values({ orgId: a.id, name: "Director", email: "director@alpha.test" }).returning();
    [aAuth2] = await db.insert(pa.paAuthorities).values({ orgId: a.id, name: "Secretary" }).returning();
    [bDept] = await db.insert(pa.paDepartments).values({ orgId: b.id, name: "Accounts", sortOrder: 1 }).returning();
    [bBranch] = await db.insert(pa.paBranches).values({ orgId: b.id, name: "Head Office", sortOrder: 1 }).returning();
    [bDesig] = await db.insert(pa.paDesignations).values({ orgId: b.id, name: "Executive", sortOrder: 1 }).returning();
    [bAuth] = await db.insert(pa.paAuthorities).values({ orgId: b.id, name: "Director" }).returning();
    [bEmp] = await db.insert(pa.paEmployees).values({ orgId: b.id, fullName: "Beta Person", email: "beta.person@beta.test", departmentId: bDept.id }).returning();
    [bVendor] = await db.insert(pa.paVendors).values({ orgId: b.id, companyName: "Beta Supplies", gstin: "27AAAPL1234C1ZV" }).returning();
    [bAccount] = await db.insert(pa.paVendorBankAccounts).values({ orgId: b.id, vendorId: bVendor.id, bankAccountNo: "111122223333", bankIfsc: "HDFC0001234", beneficiaryName: "Beta Supplies" }).returning();
  }, 120_000);

  afterAll(async () => {
    shared.current = null;
    await pool.end();
    await shared.pool?.end();
  });

  // ---------------------------------------------------------------------------------------------
  // Staff roster
  // ---------------------------------------------------------------------------------------------
  describe("staff roster", () => {
    it("saves department, branch, designation, reporting manager and up to two authorities in order", async () => {
      const boss = await saveEmployee(db, A.id, null, { fullName: "  Ravi   Deshmukh ", email: "Ravi@Alpha.test", departmentId: aDept.id });
      expect(boss).toMatchObject({ orgId: A.id, fullName: "Ravi Deshmukh", email: "ravi@alpha.test", isActive: true });
      const e = await saveEmployee(db, A.id, null, { fullName: "Asha Kulkarni", departmentId: aDept.id, branchId: aBranch.id, designationId: aDesig.id, reportingManagerId: boss.id, firstAuthorityId: aAuth1.id, secondAuthorityId: aAuth2.id });
      expect(e).toMatchObject({ departmentId: aDept.id, branchId: aBranch.id, designationId: aDesig.id, reportingManagerId: boss.id });
      const links = await db.select().from(pa.paEmployeeAuthorities).where(eq(pa.paEmployeeAuthorities.employeeId, e.id)).orderBy(pa.paEmployeeAuthorities.sortOrder);
      expect(links.map((l) => [l.authorityId, l.sortOrder, l.orgId])).toEqual([[aAuth1.id, 1, A.id], [aAuth2.id, 2, A.id]]);

      // Full replace on edit; a second authority alone becomes the first (the default).
      await saveEmployee(db, A.id, e.id, { fullName: "Asha Kulkarni", secondAuthorityId: aAuth2.id });
      const after = await db.select().from(pa.paEmployeeAuthorities).where(eq(pa.paEmployeeAuthorities.employeeId, e.id));
      expect(after.map((l) => [l.authorityId, l.sortOrder])).toEqual([[aAuth2.id, 1]]);
      // ...and the other fields were cleared by the form's own values (the form always sends everything).
      expect((await db.select().from(pa.paEmployees).where(eq(pa.paEmployees.id, e.id)))[0].departmentId).toBeNull();
    });

    it("the same authority twice, an unknown name and a missing name are refused with the original's wording", async () => {
      await expect(saveEmployee(db, A.id, null, { fullName: "X", firstAuthorityId: aAuth1.id, secondAuthorityId: aAuth1.id })).rejects.toThrow("Second authority must be different from the first");
      await expect(saveEmployee(db, A.id, null, { fullName: " " })).rejects.toThrow("Name is required");
      await expect(saveEmployee(db, A.id, null, { fullName: "X", email: "nope" })).rejects.toThrow("Enter a valid email");
    });

    it("refuses ids that belong to another organisation (department, branch, designation, authority, manager)", async () => {
      await expect(saveEmployee(db, A.id, null, { fullName: "Cross A", departmentId: bDept.id })).rejects.toThrow(/choose the department from the list/);
      await expect(saveEmployee(db, A.id, null, { fullName: "Cross B", branchId: bBranch.id })).rejects.toThrow(/choose the branch from the list/);
      await expect(saveEmployee(db, A.id, null, { fullName: "Cross C", designationId: bDesig.id })).rejects.toThrow(/choose the designation from the list/);
      await expect(saveEmployee(db, A.id, null, { fullName: "Cross D", firstAuthorityId: bAuth.id })).rejects.toThrow(/Recommending Authority from the list/);
      await expect(saveEmployee(db, A.id, null, { fullName: "Cross E", reportingManagerId: bEmp.id })).rejects.toThrow(/could not be found in the staff roster/);
      expect((await db.select().from(pa.paEmployees).where(eq(pa.paEmployees.orgId, A.id))).some((e) => e.fullName.startsWith("Cross"))).toBe(false);
    });

    it("another organisation's employee can't be changed or switched off through this organisation", async () => {
      await expect(saveEmployee(db, A.id, bEmp.id, { fullName: "Hijacked" })).rejects.toThrow(/could not be found/);
      await expect(setEmployeeActive(db, A.id, bEmp.id, false)).rejects.toThrow(/could not be found/);
      const [still] = await db.select().from(pa.paEmployees).where(eq(pa.paEmployees.id, bEmp.id));
      expect(still).toMatchObject({ fullName: "Beta Person", isActive: true, orgId: B.id });
    });

    it("a switched-off department / authority is not offered for a new choice, but a person who already has it keeps it", async () => {
      const [off] = await db.insert(pa.paDepartments).values({ orgId: A.id, name: "Closed Dept", isActive: false }).returning();
      await expect(saveEmployee(db, A.id, null, { fullName: "Newcomer", departmentId: off.id })).rejects.toThrow(/switched off/);
      const [existing] = await db.insert(pa.paEmployees).values({ orgId: A.id, fullName: "Old Hand", departmentId: off.id }).returning();
      await expect(saveEmployee(db, A.id, existing.id, { fullName: "Old Hand R", departmentId: off.id })).resolves.toMatchObject({ departmentId: off.id });
    });

    it("a person can't be their own reporting manager, and two people can't report to each other", async () => {
      const p = await saveEmployee(db, A.id, null, { fullName: "Loop One" });
      const q = await saveEmployee(db, A.id, null, { fullName: "Loop Two", reportingManagerId: p.id });
      await expect(saveEmployee(db, A.id, p.id, { fullName: "Loop One", reportingManagerId: p.id })).rejects.toThrow(/own reporting manager/);
      await expect(saveEmployee(db, A.id, p.id, { fullName: "Loop One", reportingManagerId: q.id })).rejects.toThrow(/report to each other|already reports to this one/);
    });
  });

  // ---------------------------------------------------------------------------------------------
  // Deactivation safety: warn, then confirm
  // ---------------------------------------------------------------------------------------------
  describe("deactivation safety (the original's warn-then-confirm rule)", () => {
    it("a staff member with requests still in progress: warned first, then done with force; closed requests and other organisations don't count", async () => {
      const e = await saveEmployee(db, A.id, null, { fullName: "Busy Person", email: "busy@alpha.test" });
      await insertRequest(A.id, aAuth1.id, { submittedByName: "  busy   person " }); // trimmed, case-insensitive name match... (spaces inside are not collapsed by the original)
      await insertRequest(A.id, aAuth1.id, { submittedByName: "Busy Person" }); // in progress
      await insertRequest(A.id, aAuth1.id, { submittedByName: "Busy Person", status: "APPROVED" }); // closed
      await insertRequest(A.id, aAuth1.id, { submittedByName: "Other Name", submittedByEmail: "BUSY@alpha.test" }); // matched by email
      await insertRequest(B.id, bAuth.id, { submittedByName: "Busy Person" }); // another organisation
      await expect(setEmployeeActive(db, A.id, e.id, false)).rejects.toSatisfy((x: unknown) => x instanceof DeactivationWarning && x.inProgressCount === 2 && /^This staff member has 2 submission\(s\) still in progress that depend on them - deactivating won't affect those submissions, but confirm you want to proceed\.$/.test(x.message));
      expect((await db.select().from(pa.paEmployees).where(eq(pa.paEmployees.id, e.id)))[0].isActive).toBe(true);
      // The full edit form hits the same rule.
      await expect(saveEmployee(db, A.id, e.id, { fullName: "Busy Person", isActive: false })).rejects.toBeInstanceOf(DeactivationWarning);
      // Confirmed: it goes ahead (and the requests are untouched).
      await expect(setEmployeeActive(db, A.id, e.id, false, { force: true })).resolves.toMatchObject({ isActive: false });
      expect(await db.select().from(pa.paRequests).where(and(eq(pa.paRequests.orgId, A.id), eq(pa.paRequests.status, "SUBMITTED"), eq(pa.paRequests.submittedByName, "Busy Person")))).toHaveLength(1);
      // Activating never warns.
      await expect(setEmployeeActive(db, A.id, e.id, true)).resolves.toMatchObject({ isActive: true });
    });

    it("a staff member nobody is waiting on is switched off at once", async () => {
      const e = await saveEmployee(db, A.id, null, { fullName: "Idle Person" });
      await expect(setEmployeeActive(db, A.id, e.id, false)).resolves.toMatchObject({ isActive: false });
    });

    it("an authority with requests in progress (and refunds not yet decided) is warned about; decided refunds and other organisations don't count", async () => {
      const auth = await saveAuthority(db, A.id, null, { name: "Busy Authority", email: "busy.auth@alpha.test" });
      await insertRequest(A.id, auth.id); // in progress
      await insertRequest(A.id, auth.id, { status: "SENT_BACK" }); // closed out
      const waiting = await insertRefund(A.id, auth.id); // not decided yet
      const decided = await insertRefund(A.id, auth.id);
      await db.insert(pa.paRefundReviews).values({ refundId: decided.id, orgId: A.id, decision: "RECOMMENDED", decidedByName: "Busy Authority" });
      await expect(setAuthorityActive(db, A.id, auth.id, false)).rejects.toSatisfy((x: unknown) => x instanceof DeactivationWarning && x.inProgressCount === 2 && /^This authority has 2 submission\(s\)/.test(x.message));
      await expect(saveAuthority(db, A.id, auth.id, { name: "Busy Authority", isActive: false })).rejects.toBeInstanceOf(DeactivationWarning);
      await expect(setAuthorityActive(db, A.id, auth.id, false, { force: true })).resolves.toMatchObject({ isActive: false });
      // Once the refund is decided nothing waits any more: switching on and off again is quiet except for the one request.
      await setAuthorityActive(db, A.id, auth.id, true);
      await db.insert(pa.paRefundReviews).values({ refundId: waiting.id, orgId: A.id, decision: "RECOMMENDED", decidedByName: "Busy Authority" });
      await expect(setAuthorityActive(db, A.id, auth.id, false)).rejects.toSatisfy((x: unknown) => x instanceof DeactivationWarning && x.inProgressCount === 1);
    });

    it("renaming or editing an authority that is already switched off does not warn (only switching off does)", async () => {
      const auth = await saveAuthority(db, A.id, null, { name: "Quiet Authority" });
      await insertRequest(A.id, auth.id);
      await setAuthorityActive(db, A.id, auth.id, false, { force: true });
      await expect(saveAuthority(db, A.id, auth.id, { name: "Quiet Authority (renamed)" })).resolves.toMatchObject({ name: "Quiet Authority (renamed)", isActive: false });
    });
  });

  // ---------------------------------------------------------------------------------------------
  // Authorities
  // ---------------------------------------------------------------------------------------------
  describe("recommending authorities", () => {
    it("adds one with an email, the executive flag and a linked staff member; names are unique within the organisation", async () => {
      const person = await saveEmployee(db, A.id, null, { fullName: "Exec Person" });
      const a = await saveAuthority(db, A.id, null, { name: "  Director   General ", email: "DG@Alpha.test", employeeId: person.id, isExecutive: true });
      expect(a).toMatchObject({ orgId: A.id, name: "Director General", email: "dg@alpha.test", employeeId: person.id, isExecutive: true, isActive: true });
      await expect(saveAuthority(db, A.id, null, { name: "director general" })).rejects.toThrow(/already a Recommending Authority called/);
      // Another organisation may have the same name.
      await expect(saveAuthority(db, B.id, null, { name: "Director General" })).resolves.toBeTruthy();
    });

    it("can't link a staff member of another organisation, and can't change another organisation's authority", async () => {
      await expect(saveAuthority(db, A.id, null, { name: "Linked Wrong", employeeId: bEmp.id })).rejects.toThrow(/could not be found in the staff roster/);
      await expect(saveAuthority(db, A.id, bAuth.id, { name: "Hijacked" })).rejects.toThrow(/could not be found/);
      await expect(setAuthorityActive(db, A.id, bAuth.id, false)).rejects.toThrow(/could not be found/);
      expect((await db.select().from(pa.paAuthorities).where(eq(pa.paAuthorities.id, bAuth.id)))[0]).toMatchObject({ name: "Director", isActive: true });
    });
  });

  // ---------------------------------------------------------------------------------------------
  // Departments, branches, designations
  // ---------------------------------------------------------------------------------------------
  describe("departments, branches and designations", () => {
    it("adds, renames, codes, reorders, switches off and on", async () => {
      const x = await saveStructureItem(db, A.id, "department", null, { name: " Stores ", code: " st " });
      const y = await saveStructureItem(db, A.id, "department", null, { name: "Purchase" });
      expect(x).toMatchObject({ name: "Stores", code: "ST", isActive: true });
      expect(y.sortOrder).toBeGreaterThan(x.sortOrder);
      const renamed = await saveStructureItem(db, A.id, "department", x.id, { name: "Central Stores", code: "" });
      expect(renamed).toMatchObject({ name: "Central Stores", code: null, isActive: true });

      const order = async () => (await db.select().from(pa.paDepartments).where(eq(pa.paDepartments.orgId, A.id)).orderBy(pa.paDepartments.sortOrder, pa.paDepartments.name)).map((d) => d.name);
      const before = await order();
      await moveStructureItem(db, A.id, "department", y.id, "up");
      const after = await order();
      expect(after.indexOf("Purchase")).toBe(before.indexOf("Purchase") - 1);
      await moveStructureItem(db, A.id, "department", y.id, "down");
      expect(await order()).toEqual(before);
      // The edges stay where they are, and the list is numbered 1, 2, 3...
      const first = (await db.select().from(pa.paDepartments).where(eq(pa.paDepartments.orgId, A.id)).orderBy(pa.paDepartments.sortOrder))[0];
      await moveStructureItem(db, A.id, "department", first.id, "up");
      expect((await db.select().from(pa.paDepartments).where(eq(pa.paDepartments.orgId, A.id)).orderBy(pa.paDepartments.sortOrder)).map((d) => d.sortOrder)).toEqual(Array.from({ length: before.length }, (_, i) => i + 1));

      await expect(setStructureActive(db, A.id, "department", x.id, false)).resolves.toMatchObject({ isActive: false });
      // Renaming does not switch it back on.
      await expect(saveStructureItem(db, A.id, "department", x.id, { name: "Central Stores" })).resolves.toMatchObject({ isActive: false });
      await expect(setStructureActive(db, A.id, "department", x.id, true)).resolves.toMatchObject({ isActive: true });
    });

    it("a name can't be used twice in one organisation (any case) but can in another", async () => {
      await expect(saveStructureItem(db, A.id, "branch", null, { name: "head office" })).rejects.toThrow('There is already a branch called "head office".');
      await expect(saveStructureItem(db, A.id, "designation", null, { name: "EXECUTIVE" })).rejects.toThrow(/already a designation/);
      await expect(saveStructureItem(db, B.id, "branch", null, { name: "Pune Branch" })).resolves.toBeTruthy();
      await expect(saveStructureItem(db, A.id, "branch", null, { name: "Pune Branch" })).resolves.toBeTruthy();
      await expect(saveStructureItem(db, A.id, "branch", null, { name: " " })).rejects.toThrow("Please enter a name");
    });

    it("the department head is chosen from the roster of the same organisation (active people only)", async () => {
      const head = await saveEmployee(db, A.id, null, { fullName: "Dept Head" });
      const d = await saveStructureItem(db, A.id, "department", null, { name: "Planning", headEmployeeId: head.id });
      expect(d.headEmployeeId).toBe(head.id);
      await expect(saveStructureItem(db, A.id, "department", d.id, { name: "Planning", headEmployeeId: bEmp.id })).rejects.toThrow(/could not be found in the staff roster/);
      const gone = await saveEmployee(db, A.id, null, { fullName: "Gone Head", isActive: false });
      await expect(saveStructureItem(db, A.id, "department", d.id, { name: "Planning", headEmployeeId: gone.id })).rejects.toThrow(/not active any more/);
      // Switching the head off later keeps them as the head until someone chooses another.
      await setEmployeeActive(db, A.id, head.id, false);
      await expect(saveStructureItem(db, A.id, "department", d.id, { name: "Planning (renamed)", headEmployeeId: head.id })).resolves.toMatchObject({ headEmployeeId: head.id });
    });

    it("another organisation's department can't be renamed, switched off or moved through this organisation", async () => {
      await expect(saveStructureItem(db, A.id, "department", bDept.id, { name: "Hijacked" })).rejects.toThrow(/could not be found/);
      await expect(setStructureActive(db, A.id, "department", bDept.id, false)).rejects.toThrow(/could not be found/);
      await expect(moveStructureItem(db, A.id, "department", bDept.id, "up")).rejects.toThrow(/could not be found/);
      expect((await db.select().from(pa.paDepartments).where(eq(pa.paDepartments.id, bDept.id)))[0]).toMatchObject({ name: "Accounts", isActive: true, sortOrder: 1 });
    });
  });

  // ---------------------------------------------------------------------------------------------
  // Vendors and their bank accounts
  // ---------------------------------------------------------------------------------------------
  describe("vendors", () => {
    it("adds and changes a vendor with the original's validation, only inside its own organisation", async () => {
      const v = await saveVendor(db, A.id, null, { companyName: " Acme  Traders ", contactPhone: "9822012345", gstin: "27aaapl1234c1zv", email: "", isMsme: true });
      expect(v).toMatchObject({ orgId: A.id, companyName: "Acme Traders", gstin: "27AAAPL1234C1ZV", email: null, isMsme: true, isActive: true });
      await expect(saveVendor(db, A.id, null, { companyName: "" })).rejects.toThrow("Company name is required");
      await expect(saveVendor(db, A.id, null, { companyName: "X", gstin: "BAD" })).rejects.toThrow("Enter a valid 15-character GSTIN");
      await expect(saveVendor(db, A.id, null, { companyName: "X", contactPhone: "123" })).rejects.toThrow("Enter a 10-digit phone, optionally +91-prefixed");
      await expect(saveVendor(db, A.id, v.id, { companyName: "Acme Traders Ltd", isActive: false })).resolves.toMatchObject({ companyName: "Acme Traders Ltd", isActive: false });
      // Another organisation's vendor: not found, untouched.
      await expect(saveVendor(db, A.id, bVendor.id, { companyName: "Hijacked" })).rejects.toThrow(/could not be found/);
      await expect(setVendorActive(db, A.id, bVendor.id, false)).rejects.toThrow(/could not be found/);
      expect((await db.select().from(pa.paVendors).where(eq(pa.paVendors.id, bVendor.id)))[0]).toMatchObject({ companyName: "Beta Supplies", isActive: true });
    });

    it("soft delete only: there is no delete, and a switched-off vendor keeps its row and its requests", async () => {
      expect(Object.keys(vendorWriter).filter((k) => /delete|remove|destroy/i.test(k))).toEqual([]);
      const v = await saveVendor(db, A.id, null, { companyName: "Used Vendor" });
      await insertRequest(A.id, aAuth1.id, { vendorId: v.id });
      await setVendorActive(db, A.id, v.id, false);
      expect(await db.select().from(pa.paVendors).where(eq(pa.paVendors.id, v.id))).toHaveLength(1);
      expect(await isActiveVendor(db, A.id, v.id)).toBe(false);
      await setVendorActive(db, A.id, v.id, true);
      expect(await isActiveVendor(db, A.id, v.id)).toBe(true);
      expect(await isActiveVendor(db, A.id, bVendor.id)).toBe(false); // another organisation's vendor is never "active" here
      expect(await isActiveVendor(db, A.id, "00000000-0000-4000-8000-000000000000")).toBe(false);
    });

    it("captures a bank account once per (vendor, account, IFSC): a repeat only refreshes last-used; another organisation's vendor is refused", async () => {
      const v = await saveVendor(db, A.id, null, { companyName: "Bank Vendor" });
      const req = await insertRequest(A.id, aAuth1.id, { vendorId: v.id });
      const first = new Date("2026-12-01T00:00:00Z");
      const second = new Date("2026-12-05T00:00:00Z");
      await captureVendorBankAccount(db, A.id, { vendorId: v.id, bankAccountNo: "5555", bankIfsc: "HDFC0000001", beneficiaryName: "First Spelling", sourceRequestId: req.id, usedAt: first });
      await captureVendorBankAccount(db, A.id, { vendorId: v.id, bankAccountNo: "5555", bankIfsc: "HDFC0000001", beneficiaryName: "Typo Spelling", sourceRequestId: req.id, usedAt: second });
      const rows = await db.select().from(pa.paVendorBankAccounts).where(eq(pa.paVendorBankAccounts.vendorId, v.id));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ orgId: A.id, beneficiaryName: "First Spelling" });
      expect(rows[0].lastUsedAt?.toISOString()).toBe(second.toISOString());
      await expect(captureVendorBankAccount(db, A.id, { vendorId: bVendor.id, bankAccountNo: "9", bankIfsc: "HDFC0000001", beneficiaryName: "X", sourceRequestId: req.id, usedAt: first })).rejects.toThrow(/could not be found/);
    });

    it("restricting an account: valid emails, lower-cased, no duplicates, at most 20; empty list makes it visible to everyone; another organisation's account is refused", async () => {
      const v = await saveVendor(db, A.id, null, { companyName: "Restrict Vendor" });
      const [acc] = await db.insert(pa.paVendorBankAccounts).values({ orgId: A.id, vendorId: v.id, bankAccountNo: "777", bankIfsc: "HDFC0000002", beneficiaryName: "R" }).returning();
      expect((await setBankAccountRestrictions(db, A.id, acc.id, [" One@Alpha.test ", "one@alpha.test", "two@alpha.test"])).restrictedToEmails).toEqual(["one@alpha.test", "two@alpha.test"]);
      expect((await setBankAccountRestrictions(db, A.id, acc.id, [])).restrictedToEmails).toBeNull();
      await expect(setBankAccountRestrictions(db, A.id, acc.id, ["not-an-email"])).rejects.toThrow("Enter a valid email");
      await expect(setBankAccountRestrictions(db, A.id, acc.id, Array.from({ length: 21 }, (_, i) => `p${i}@alpha.test`))).rejects.toThrow(/At most 20/);
      await expect(setBankAccountRestrictions(db, A.id, bAccount.id, ["me@alpha.test"])).rejects.toThrow(/could not be found/);
      expect((await db.select().from(pa.paVendorBankAccounts).where(eq(pa.paVendorBankAccounts.id, bAccount.id)))[0].restrictedToEmails).toBeNull();
    });

    it("the query's restriction rule gives the same answer as the reference function, for every kind of list and viewer", async () => {
      const v = await saveVendor(db, A.id, null, { companyName: "Matrix Vendor" });
      const lists: (string[] | null)[] = [null, [], ["ganesh@alpha.test"], ["Ganesh@Alpha.test", "other@alpha.test"], ["other@alpha.test"]];
      const viewers = ["ganesh@alpha.test", "GANESH@ALPHA.TEST", "  ganesh@alpha.test ", "other@alpha.test", "third@alpha.test", "", "   ", null, "ganesh@alpha.test.evil.test"];
      for (const [i, list] of lists.entries()) {
        await db.insert(pa.paVendorBankAccounts).values({ orgId: A.id, vendorId: v.id, bankAccountNo: `M${i}`, bankIfsc: "HDFC0000003", beneficiaryName: `Matrix ${i}`, restrictedToEmails: list });
      }
      for (const viewer of viewers) {
        const seen = (await listVisibleBankAccounts(db, A.id, v.id, viewer)).map((a) => a.bankAccountNo).sort();
        const expected = lists.flatMap((list, i) => (isBankAccountVisibleToEmail(list, viewer ?? "") ? [`M${i}`] : [])).sort();
        expect(seen, `viewer ${JSON.stringify(viewer)}`).toEqual(expected);
      }
      // A vendor of another organisation gives an empty list, not an error.
      expect(await listVisibleBankAccounts(db, A.id, bVendor.id, "anyone@alpha.test")).toEqual([]);
    });

    it("the bank name comes from the latest request that used the account, most recently used account first", async () => {
      const v = await saveVendor(db, A.id, null, { companyName: "Named Bank Vendor" });
      await db.insert(pa.paVendorBankAccounts).values([
        { orgId: A.id, vendorId: v.id, bankAccountNo: "N1", bankIfsc: "ICIC0000001", beneficiaryName: "Old", lastUsedAt: new Date("2026-01-01T00:00:00Z") },
        { orgId: A.id, vendorId: v.id, bankAccountNo: "N2", bankIfsc: "ICIC0000002", beneficiaryName: "New", lastUsedAt: new Date("2026-06-01T00:00:00Z") },
      ]);
      await insertRequest(A.id, aAuth1.id, { vendorId: v.id, bankAccountNo: "N2", bankIfsc: "ICIC0000002", bankName: "Older Name Bank", submittedAt: new Date("2026-02-01T00:00:00Z") });
      await insertRequest(A.id, aAuth1.id, { vendorId: v.id, bankAccountNo: "N2", bankIfsc: "ICIC0000002", bankName: "ICICI Bank", submittedAt: new Date("2026-06-01T00:00:00Z") });
      const list = await listVisibleBankAccounts(db, A.id, v.id, "x@alpha.test");
      expect(list.map((a) => [a.bankAccountNo, a.bankName])).toEqual([["N2", "ICICI Bank"], ["N1", null]]);
    });
  });

  // ---------------------------------------------------------------------------------------------
  // Server actions: permission and organisation
  // ---------------------------------------------------------------------------------------------
  describe("server actions", () => {
    it("a person without staff.manage can't call the staff actions (nothing is written)", async () => {
      const [auth] = await db.select().from(pa.paAuthorities).where(eq(pa.paAuthorities.id, aAuth1.id));
      const before = await countOf(pa.paEmployees, A.id);
      as(A.employee);
      expect(await msg(saveStaffAction(null, { fullName: "Sneaky" }))).toMatch(DENIED);
      expect(await msg(setStaffActiveAction(bEmp.id, false))).toMatch(DENIED);
      expect(await msg(saveAuthorityAction(null, { name: "Sneaky Authority" }))).toMatch(DENIED);
      expect(await msg(setAuthorityActiveAction(auth.id, false))).toMatch(DENIED);
      as(null);
      expect(await msg(saveStaffAction(null, { fullName: "Signed Out" }))).toBe(SIGNED_OUT_MESSAGE);
      expect(await countOf(pa.paEmployees, A.id)).toBe(before);
      expect((await db.select().from(pa.paAuthorities).where(eq(pa.paAuthorities.id, aAuth1.id)))[0].isActive).toBe(true);
    });

    it("a person without vendors.manage can't call the vendor actions", async () => {
      const before = await countOf(pa.paVendors, A.id);
      as(A.employee);
      expect(await msg(saveVendorAction(null, { companyName: "Sneaky Vendor" }))).toMatch(DENIED);
      expect(await msg(setVendorActiveAction(bVendor.id, false))).toMatch(DENIED);
      expect(await msg(restrictBankAccountAction(bAccount.id, ["a@b.org"]))).toMatch(DENIED);
      as(null);
      expect(await countOf(pa.paVendors, A.id)).toBe(before);
    });

    it("a person without org.settings can't call the structure actions (Finance has staff and vendors rights, but not this)", async () => {
      const before = await countOf(pa.paDepartments, A.id);
      for (const who of [A.employee, A.finance]) {
        as(who);
        expect(await msg(saveStructureAction("department", null, { name: "Sneaky Dept" }))).toMatch(DENIED);
        expect(await msg(setStructureActiveAction("department", aDept.id, false))).toMatch(DENIED);
        expect(await msg(moveStructureAction("department", aDept.id, "up"))).toMatch(DENIED);
      }
      as(null);
      expect(await countOf(pa.paDepartments, A.id)).toBe(before);
    });

    it("a person without staff.manage / vendors.manage can't import either", async () => {
      as(A.employee);
      const staffFile = await xlsxFile("staff.xlsx", "Staff", [["Full name"], ["Import Sneak"]]);
      const vendorFile = await xlsxFile("vendors.xlsx", "Vendors", [["Company name"], ["Import Sneak Vendor"]]);
      expect(await msg(previewStaffImportAction(form(staffFile)))).toMatch(DENIED);
      expect(await msg(importStaffAction(form(staffFile)))).toMatch(DENIED);
      expect(await msg(staffProblemRowsAction(form(staffFile)))).toMatch(DENIED);
      expect(await msg(previewVendorImportAction(form(vendorFile)))).toMatch(DENIED);
      expect(await msg(importVendorsAction(form(vendorFile)))).toMatch(DENIED);
      as(null);
    });

    it("an administrator of one organisation can't read or change another organisation's records through the actions", async () => {
      as(A.admin);
      expect(await msg(saveStaffAction(bEmp.id, { fullName: "Hijacked" }))).toMatch(/could not be found/);
      expect(await msg(setStaffActiveAction(bEmp.id, false, true))).toMatch(/could not be found/);
      expect(await msg(saveAuthorityAction(bAuth.id, { name: "Hijacked" }))).toMatch(/could not be found/);
      expect(await msg(setAuthorityActiveAction(bAuth.id, false, true))).toMatch(/could not be found/);
      expect(await msg(saveVendorAction(bVendor.id, { companyName: "Hijacked" }))).toMatch(/could not be found/);
      expect(await msg(setVendorActiveAction(bVendor.id, false))).toMatch(/could not be found/);
      expect(await msg(restrictBankAccountAction(bAccount.id, ["x@y.org"]))).toMatch(/could not be found/);
      expect(await msg(saveStructureAction("department", bDept.id, { name: "Hijacked" }))).toMatch(/could not be found/);
      expect(await msg(setStructureActiveAction("branch", bBranch.id, false))).toMatch(/could not be found/);
      expect(await msg(moveStructureAction("designation", bDesig.id, "down"))).toMatch(/could not be found/);
      // Ids from the other organisation inside a form are refused too.
      expect(await msg(saveStaffAction(null, { fullName: "Cross Form", departmentId: bDept.id, firstAuthorityId: bAuth.id }))).toMatch(/choose the department from the list/);
      as(null);
      expect((await db.select().from(pa.paEmployees).where(eq(pa.paEmployees.id, bEmp.id)))[0]).toMatchObject({ fullName: "Beta Person", isActive: true });
      expect((await db.select().from(pa.paVendors).where(eq(pa.paVendors.id, bVendor.id)))[0]).toMatchObject({ companyName: "Beta Supplies", isActive: true });
      expect((await db.select().from(pa.paVendorBankAccounts).where(eq(pa.paVendorBankAccounts.id, bAccount.id)))[0].restrictedToEmails).toBeNull();
    });

    it("the warn-then-confirm flow through the actions: first call answers with the warning and a count, the confirmed call goes ahead", async () => {
      const e = await saveEmployee(db, A.id, null, { fullName: "Action Busy" });
      await insertRequest(A.id, aAuth1.id, { submittedByName: "Action Busy" });
      as(A.admin);
      const first = await setStaffActiveAction(e.id, false);
      expect(first).toMatchObject({ ok: false, inProgressCount: 1 });
      expect((first as { message: string }).message).toMatch(/^This staff member has 1 submission\(s\) still in progress/);
      expect(await setStaffActiveAction(e.id, false, true)).toMatchObject({ ok: true, data: { isActive: false } });
      as(null);
    });

    it("a person with the right permission saves through the actions (and the answer is { ok: true, data })", async () => {
      as(A.finance);
      const s1 = await saveStaffAction(null, { fullName: "Finance Added", departmentId: aDept.id, firstAuthorityId: aAuth1.id });
      expect(s1.ok).toBe(true);
      const v1 = await saveVendorAction(null, { companyName: "Finance Added Vendor" });
      expect(v1.ok).toBe(true);
      as(A.admin);
      // ERPOne shared lists: departments, branches and designations are added in Settings > Lists, not here.
      expect(await saveStructureAction("designation", null, { name: "Manager" })).toMatchObject({ ok: false, message: expect.stringMatching(/Settings > Lists/) });
      expect((await saveAuthorityAction(null, { name: "Action Authority", isExecutive: true })).ok).toBe(true);
      as(null);
    });
  });

  // ---------------------------------------------------------------------------------------------
  // Page loaders
  // ---------------------------------------------------------------------------------------------
  describe("page loaders", () => {
    it("the staff page shows only this organisation's people, with search and filters", async () => {
      as(A.admin);
      const all = await getStaffPage({});
      expect(all.rows.length).toBeGreaterThan(3);
      expect(all.rows.some((r) => r.fullName === "Beta Person")).toBe(false);
      expect(all.authorities.some((a) => a.name === "Director" && a.email === "director@alpha.test")).toBe(true);
      expect(all.departments.map((d) => d.id)).not.toContain(bDept.id);
      const found = await getStaffPage({ q: "asha" });
      expect(found.rows.map((r) => r.fullName)).toEqual(["Asha Kulkarni"]);
      expect((await getStaffPage({ q: "%" })).rows).toEqual([]); // a wildcard is searched for literally
      expect((await getStaffPage({ status: "inactive" })).rows.every((r) => !r.isActive)).toBe(true);
      // Filtering by another organisation's department finds nothing (and shows nothing of theirs).
      expect((await getStaffPage({ department: bDept.id })).rows).toEqual([]);
      as(B.admin);
      expect((await getStaffPage({})).rows.map((r) => r.fullName)).toEqual(["Beta Person"]);
      as(null);
    });

    it("the staff form of another organisation's employee is 'not found'; people without staff.manage are refused", async () => {
      as(A.admin);
      await expect(getStaffForm(bEmp.id)).rejects.toThrow();
      await expect(getStaffForm("not-a-uuid")).rejects.toThrow();
      const blank = await getStaffForm(null);
      expect(blank.departments.every((d) => d.id !== bDept.id)).toBe(true);
      expect(blank.managers.every((m) => m.id !== bEmp.id)).toBe(true);
      expect(blank.authorities.every((a) => a.id !== bAuth.id)).toBe(true);
      as(A.employee);
      await expect(getStaffPage({})).rejects.toThrow();
      await expect(getStaffForm(null)).rejects.toThrow();
      as(null);
    });

    it("the vendor list searches, pages 25 at a time, and never shows another organisation's vendors", async () => {
      const org = await createOrganization(db, { name: "Paging Org", code: "PAGING" });
      const admin = await makePerson(org.id, ["ORG_ADMIN"], "admin@paging.test");
      await db.insert(pa.paVendors).values(Array.from({ length: 30 }, (_, i) => ({ orgId: org.id, companyName: `Vendor ${String(i).padStart(2, "0")}`, isActive: i % 2 === 0 })));
      as(admin);
      const p1 = await getVendorsPage({});
      expect([p1.rows.length, p1.total, p1.page, p1.totalPages]).toEqual([25, 30, 1, 2]);
      expect(p1.rows[0].companyName).toBe("Vendor 00");
      const p2 = await getVendorsPage({ page: "2" });
      expect([p2.rows.length, p2.page]).toEqual([5, 2]);
      expect((await getVendorsPage({ q: "vendor 07" })).rows.map((r) => r.companyName)).toEqual(["Vendor 07"]);
      expect((await getVendorsPage({ status: "active" })).total).toBe(15);
      expect((await getVendorsPage({ q: "Beta" })).rows).toEqual([]);
      await expect(getVendorForEdit(bVendor.id)).rejects.toThrow();
      as(A.admin);
      const own = await saveVendor(db, A.id, null, { companyName: "Loader Vendor" });
      const [acc] = await db.insert(pa.paVendorBankAccounts).values({ orgId: A.id, vendorId: own.id, bankAccountNo: "L1", bankIfsc: "HDFC0000009", beneficiaryName: "L", restrictedToEmails: ["a@alpha.test"] }).returning();
      const detail = await getVendorForEdit(own.id);
      expect(detail.vendor.companyName).toBe("Loader Vendor");
      expect(detail.bankAccounts).toEqual([expect.objectContaining({ id: acc.id, restrictedToEmails: ["a@alpha.test"] })]);
      as(A.finance);
      await expect(getStructurePage("department")).rejects.toThrow(); // org.settings only
      as(A.admin);
      const d = await getStructurePage("department");
      expect(d.items.every((i) => i.id !== bDept.id)).toBe(true);
      expect(d.items.find((i) => i.id === aDept.id)).toMatchObject({ name: "Accounts", code: "ACC" });
      as(null);
    });
  });

  // ---------------------------------------------------------------------------------------------
  // Typeahead routes
  // ---------------------------------------------------------------------------------------------
  describe("typeahead routes", () => {
    const get = (url: string) => new NextRequest(`http://localhost${url}`);
    const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

    it("vendor search: needs 2 letters, only active vendors of the signed-in organisation, at most 10, wildcards are literal", async () => {
      await db.insert(pa.paVendors).values([
        { orgId: A.id, companyName: "Searchable One" },
        { orgId: A.id, companyName: "Searchable Off", isActive: false },
        { orgId: A.id, companyName: "100% Genuine" },
        ...Array.from({ length: 12 }, (_, i) => ({ orgId: A.id, companyName: `Many Match ${i}` })),
      ]);
      as(A.employee);
      expect(await (await vendorSearchGET(get("/api/payment-desk/vendors/search?q=s"))).json()).toEqual({ vendors: [] });
      const r = await vendorSearchGET(get("/api/payment-desk/vendors/search?q=searchable"));
      const names = ((await r.json()) as { vendors: { companyName: string }[] }).vendors.map((v) => v.companyName);
      expect(names).toEqual(["Searchable One"]);
      expect(((await (await vendorSearchGET(get("/api/payment-desk/vendors/search?q=many%20match"))).json()) as { vendors: unknown[] }).vendors).toHaveLength(10);
      expect(((await (await vendorSearchGET(get("/api/payment-desk/vendors/search?q=%25%25"))).json()) as { vendors: unknown[] }).vendors).toEqual([]);
      expect(((await (await vendorSearchGET(get("/api/payment-desk/vendors/search?q=100%25"))).json()) as { vendors: { companyName: string }[] }).vendors.map((v) => v.companyName)).toEqual(["100% Genuine"]);
      // Another organisation's vendor is never found.
      expect(((await (await vendorSearchGET(get("/api/payment-desk/vendors/search?q=beta"))).json()) as { vendors: unknown[] }).vendors).toEqual([]);
      const one = ((await (await vendorSearchGET(get("/api/payment-desk/vendors/search?q=searchable"))).json()) as { vendors: Record<string, unknown>[] }).vendors[0];
      expect(Object.keys(one).sort()).toEqual(["address", "companyName", "contactPerson", "contactPhone", "email", "gstin", "id", "isMsme", "udyamNumber"]);
      as(B.admin);
      expect(((await (await vendorSearchGET(get("/api/payment-desk/vendors/search?q=beta"))).json()) as { vendors: { companyName: string }[] }).vendors.map((v) => v.companyName)).toEqual(["Beta Supplies"]);
      as(null);
    });

    it("the typeahead routes answer 401 signed out and 403 without submit.create or finance.view; Finance may use them", async () => {
      // A person whose role has neither submit.create nor finance.view.
      const [role] = await db.insert(pa.paRoles).values({ orgId: A.id, name: "Masters only", permissions: ["staff.manage"] }).returning();
      const [tm] = await db.insert(s.teamMembers).values({ name: "mo", email: "mo@alpha.test", isActive: false }).returning();
      const [u] = await db.insert(s.appUsers).values({ teamMemberId: tm.id, fullName: "mo", email: "mo@alpha.test", canSignIn: true }).returning();
      await attachMember(db, A.id, u.id, { roleIds: [role.id] });
      const mastersOnly: CurrentUser = { id: u.id, authUserId: "t", sessionId: "t", name: "mo", email: "mo@alpha.test", mobile: null, teamMemberId: tm.id, mustChangePassword: false, isDemo: false, allDepartments: true, departments: [], roles: [], grants: { "payadv.access": true } };
      const calls = [
        () => vendorSearchGET(get("/api/payment-desk/vendors/search?q=acme")),
        () => staffSearchGET(get("/api/payment-desk/staff/search?q=asha")),
        () => bankAccountsGET(get("/x"), ctx(bVendor.id)),
      ];
      shared.current = null;
      for (const c of calls) expect((await c()).status).toBe(401);
      shared.current = mastersOnly;
      for (const c of calls) expect((await c()).status).toBe(403);
      as(A.finance);
      for (const c of calls) expect((await c()).status).toBe(200);
      as(A.employee);
      for (const c of calls) expect((await c()).status).toBe(200);
      as(null);
    });

    it("bank accounts: the restriction is applied in the query with the SIGNED-IN person's email, an ?email= parameter changes nothing", async () => {
      const v = await saveVendor(db, A.id, null, { companyName: "Route Vendor" });
      await db.insert(pa.paVendorBankAccounts).values([
        { orgId: A.id, vendorId: v.id, bankAccountNo: "OPEN1", bankIfsc: "HDFC0000010", beneficiaryName: "Open", lastUsedAt: new Date("2026-05-01T00:00:00Z") },
        { orgId: A.id, vendorId: v.id, bankAccountNo: "ONLYEMP", bankIfsc: "HDFC0000011", beneficiaryName: "Only Employee", lastUsedAt: new Date("2026-06-01T00:00:00Z"), restrictedToEmails: ["Employee@Masters-Alpha.test"] },
        { orgId: A.id, vendorId: v.id, bankAccountNo: "ONLYFIN", bankIfsc: "HDFC0000012", beneficiaryName: "Only Finance", lastUsedAt: new Date("2026-07-01T00:00:00Z"), restrictedToEmails: ["finance@masters-alpha.test"] },
      ]);
      const seenBy = async (p: Person, qs = "") => {
        as(p);
        const res = await bankAccountsGET(get(`/api/payment-desk/vendors/${v.id}/bank-accounts${qs}`), ctx(v.id));
        expect(res.status).toBe(200);
        return ((await res.json()) as { accounts: { bankAccountNo: string }[] }).accounts.map((a) => a.bankAccountNo);
      };
      expect(await seenBy(A.employee)).toEqual(["ONLYEMP", "OPEN1"]);
      expect(await seenBy(A.finance)).toEqual(["ONLYFIN", "OPEN1"]);
      expect(await seenBy(A.admin)).toEqual(["OPEN1"]);
      // Passing someone else's email changes nothing.
      expect(await seenBy(A.employee, "?email=finance@masters-alpha.test")).toEqual(["ONLYEMP", "OPEN1"]);
      expect(await seenBy(A.admin, "?email=employee@masters-alpha.test")).toEqual(["OPEN1"]);
      // A restricted account looks like no account at all: same shape, no hint.
      const res = await bankAccountsGET(get("/x"), ctx(v.id));
      expect(Object.keys(await res.json())).toEqual(["accounts"]);
      // Account fields: id, number, IFSC, beneficiary, last used, bank name; never the restriction list.
      as(A.employee);
      const first = ((await (await bankAccountsGET(get("/x"), ctx(v.id))).json()) as { accounts: Record<string, unknown>[] }).accounts[0];
      expect(Object.keys(first).sort()).toEqual(["bankAccountNo", "bankIfsc", "bankName", "beneficiaryName", "id", "lastUsedAt"]);
      // Another organisation's vendor id, and junk ids, answer like a vendor with no accounts.
      expect(await (await bankAccountsGET(get("/x"), ctx(bVendor.id))).json()).toEqual({ accounts: [] });
      expect(await (await bankAccountsGET(get("/x"), ctx("not-a-uuid"))).json()).toEqual({ accounts: [] });
      as(B.admin);
      expect(((await (await bankAccountsGET(get("/x"), ctx(bVendor.id))).json()) as { accounts: unknown[] }).accounts).toHaveLength(1);
      expect(await (await bankAccountsGET(get("/x"), ctx(v.id))).json()).toEqual({ accounts: [] });
      as(null);
    });

    it("staff search: active people of the signed-in organisation, with their authorities in order (active ones only) and department / branch names", async () => {
      const [off] = await db.insert(pa.paAuthorities).values({ orgId: A.id, name: "Retired Authority", isActive: false }).returning();
      const p = await saveEmployee(db, A.id, null, { fullName: "Typeahead Tina", email: "tina@alpha.test", departmentId: aDept.id, branchId: aBranch.id, designationId: aDesig.id, firstAuthorityId: aAuth1.id, secondAuthorityId: aAuth2.id });
      await db.insert(pa.paEmployeeAuthorities).values({ orgId: A.id, employeeId: p.id, authorityId: off.id, sortOrder: 3 });
      await saveEmployee(db, A.id, null, { fullName: "Typeahead Gone", isActive: false });
      await db.insert(pa.paEmployees).values({ orgId: B.id, fullName: "Typeahead Beta" });
      as(A.employee);
      expect(await (await staffSearchGET(get("/api/payment-desk/staff/search?q=t"))).json()).toEqual({ staff: [] });
      const res = (await (await staffSearchGET(get("/api/payment-desk/staff/search?q=typeahead"))).json()) as { staff: Record<string, unknown>[] };
      expect(res.staff.map((x) => x.fullName)).toEqual(["Typeahead Tina"]);
      expect(res.staff[0]).toMatchObject({ id: p.id, email: "tina@alpha.test", department: "Accounts", branch: "Head Office", designation: "Executive", departmentId: aDept.id, branchId: aBranch.id, previousRecommendingAuthorityId: null });
      expect(res.staff[0].authorityOptions).toEqual([
        { id: aAuth1.id, authorityName: "Director", isExecutive: false },
        { id: aAuth2.id, authorityName: "Secretary", isExecutive: false },
      ]);
      // Their last request's authority (still active) is offered as the previous one; a switched-off one is not.
      await insertRequest(A.id, aAuth2.id, { submittedByName: "Typeahead Tina", submittedAt: new Date("2026-12-03T00:00:00Z") });
      const again = (await (await staffSearchGET(get("/api/payment-desk/staff/search?q=typeahead"))).json()) as { staff: { previousRecommendingAuthorityId: string | null }[] };
      expect(again.staff[0].previousRecommendingAuthorityId).toBe(aAuth2.id);
      await insertRequest(A.id, off.id, { submittedByName: "Typeahead Tina", submittedAt: new Date("2026-12-04T00:00:00Z"), requestType: "PAYMENT_ADVICE" });
      const third = (await (await staffSearchGET(get("/api/payment-desk/staff/search?q=typeahead"))).json()) as { staff: { previousRecommendingAuthorityId: string | null }[] };
      expect(third.staff[0].previousRecommendingAuthorityId).toBeNull();
      as(B.admin);
      expect(((await (await staffSearchGET(get("/api/payment-desk/staff/search?q=typeahead"))).json()) as { staff: { fullName: string }[] }).staff.map((x) => x.fullName)).toEqual(["Typeahead Beta"]);
      as(null);
    });

    it("the import templates need staff.manage / vendors.manage and are Excel files", async () => {
      as(A.employee);
      expect((await staffTemplateGET()).status).toBe(403);
      expect((await vendorTemplateGET()).status).toBe(403);
      as(A.admin);
      const t = await staffTemplateGET();
      expect(t.status).toBe(200);
      expect(t.headers.get("content-type")).toContain("spreadsheetml");
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(Buffer.from(await t.arrayBuffer()) as unknown as ArrayBuffer);
      const lists = wb.getWorksheet("Lists")!;
      const cells = lists.getSheetValues().flat().map(String);
      expect(cells).toContain("Director"); // this organisation's own names
      expect(cells).not.toContain("Beta Person");
      expect((await vendorTemplateGET()).status).toBe(200);
      as(null);
    });
  });

  // ---------------------------------------------------------------------------------------------
  // Import
  // ---------------------------------------------------------------------------------------------
  describe("import from Excel / CSV", () => {
    let imp: { id: string; admin: Person };
    beforeAll(async () => {
      const org = await createOrganization(db, { name: "Import Org", code: "IMPORT" });
      imp = { id: org.id, admin: await makePerson(org.id, ["ORG_ADMIN"], "admin@import.test") };
      await db.insert(pa.paDepartments).values([{ orgId: org.id, name: "Accounts", code: "ACC" }, { orgId: org.id, name: "Stores" }]);
      await db.insert(pa.paBranches).values({ orgId: org.id, name: "Head Office" });
      await db.insert(pa.paDesignations).values({ orgId: org.id, name: "Executive" });
      await db.insert(pa.paAuthorities).values([{ orgId: org.id, name: "Director" }, { orgId: org.id, name: "Secretary" }]);
    });
    const header = ["Full name", "Email", "Department", "Branch", "Designation", "Reporting manager", "First recommending authority", "Second recommending authority", "Active (Yes/No)"];
    const counts = async () => ({ dept: await countOf(pa.paDepartments, imp.id), branch: await countOf(pa.paBranches, imp.id), desig: await countOf(pa.paDesignations, imp.id), auth: await countOf(pa.paAuthorities, imp.id), emp: await countOf(pa.paEmployees, imp.id) });

    it("previews every row, then imports the roster with departments, authorities and reporting managers (also between rows of the file)", async () => {
      as(imp.admin);
      const file = await xlsxFile("staff.xlsx", "Staff", [
        header,
        ["Boss One", "boss@import.test", "Accounts", "Head Office", "Executive", "", "Director", "", ""],
        ["Worker Two", "", "stores", "", "", "Boss One", "Director", "Secretary", "Yes"],
        ["Worker Three", "w3@import.test", "ACC", "", "", "boss@import.test", "", "", "No"],
      ]);
      const preview = await previewStaffImportAction(form(file));
      expect(preview).toMatchObject({ ok: true, data: { toAdd: 3, toUpdate: 0, withProblems: 0 } });
      expect(await countOf(pa.paEmployees, imp.id)).toBe(0); // the preview saves nothing

      const before = await counts();
      const r = await importStaffAction(form(file));
      expect(r).toEqual({ ok: true, data: { added: 3, updated: 0 } });
      const after = await counts();
      expect(after).toEqual({ ...before, emp: 3 }); // no department, branch, designation or authority was created
      const people = await db.select().from(pa.paEmployees).where(eq(pa.paEmployees.orgId, imp.id));
      const byName = new Map(people.map((p) => [p.fullName, p]));
      const dept = new Map((await db.select().from(pa.paDepartments).where(eq(pa.paDepartments.orgId, imp.id))).map((d) => [d.id, d.name]));
      expect(dept.get(byName.get("Boss One")!.departmentId!)).toBe("Accounts");
      expect(dept.get(byName.get("Worker Two")!.departmentId!)).toBe("Stores");
      expect(byName.get("Worker Two")!.reportingManagerId).toBe(byName.get("Boss One")!.id);
      expect(byName.get("Worker Three")!.reportingManagerId).toBe(byName.get("Boss One")!.id);
      expect(byName.get("Worker Three")!.isActive).toBe(false);
      const links = await db.select().from(pa.paEmployeeAuthorities).where(eq(pa.paEmployeeAuthorities.employeeId, byName.get("Worker Two")!.id)).orderBy(pa.paEmployeeAuthorities.sortOrder);
      expect(links).toHaveLength(2);
      expect(links.every((l) => l.orgId === imp.id)).toBe(true);
      as(null);
    });

    it("importing again updates the people already on the roster with the filled-in cells only", async () => {
      as(imp.admin);
      const file = await xlsxFile("staff2.xlsx", "Staff", [header, ["worker two", "", "Accounts", "", "Executive", "", "", "", ""], ["Brand New", "", "", "", "", "", "", "", ""]]);
      expect(await previewStaffImportAction(form(file))).toMatchObject({ ok: true, data: { toAdd: 1, toUpdate: 1 } });
      expect(await importStaffAction(form(file))).toEqual({ ok: true, data: { added: 1, updated: 1 } });
      const people = await db.select().from(pa.paEmployees).where(eq(pa.paEmployees.orgId, imp.id));
      const w2 = people.find((p) => p.fullName === "worker two" || p.fullName === "Worker Two")!;
      expect(w2.designationId).toBeTruthy();
      expect(w2.reportingManagerId).toBeTruthy(); // blank cell: left as it was
      expect((await db.select().from(pa.paEmployeeAuthorities).where(eq(pa.paEmployeeAuthorities.employeeId, w2.id)))).toHaveLength(2); // blank authorities: left as they were
      expect(people.filter((p) => /worker two/i.test(p.fullName))).toHaveLength(1); // not duplicated
      as(null);
    });

    it("unknown departments, branches, designations and authorities are reported and NEVER created; the save is all-or-nothing", async () => {
      as(imp.admin);
      const before = await counts();
      const file = await xlsxFile("bad.xlsx", "Staff", [
        header,
        ["Good Person", "", "Accounts", "", "", "", "", "", ""],
        ["Bad Dept", "", "Nowhere Dept", "", "", "", "", "", ""],
        ["Bad Branch", "", "", "Moon Base", "", "", "", "", ""],
        ["Bad Designation", "", "", "", "Wizard", "", "", "", ""],
        ["Bad Authority", "", "", "", "", "", "Nobody", "", ""],
      ]);
      const preview = await previewStaffImportAction(form(file));
      expect(preview.ok).toBe(true);
      if (!preview.ok) return;
      expect(preview.data.withProblems).toBe(4);
      expect(preview.data.rows.filter((r) => r.ok).map((r) => r.name)).toEqual(["Good Person"]);
      const problems = preview.data.rows.flatMap((r) => r.problems).join("\n");
      expect(problems).toMatch(/department “Nowhere Dept” isn't set up/);
      expect(problems).toMatch(/branch “Moon Base” isn't set up/);
      expect(problems).toMatch(/designation “Wizard” isn't set up/);
      expect(problems).toMatch(/recommending authority “Nobody” isn't set up/);
      const r = await importStaffAction(form(file));
      expect(r.ok).toBe(false);
      expect((r as { message: string }).message).toMatch(/^Nothing was imported: 4 rows have problems/);
      expect(await counts()).toEqual(before); // not even the good row, and nothing was created
      const fix = await staffProblemRowsAction(form(file));
      expect(fix.ok && fix.data.fileName).toBe("Staff-to-fix-4-rows.xlsx");
      as(null);
    });

    it("the lists are the signed-in organisation's own: another organisation's department name is unknown here", async () => {
      as(A.admin);
      const file = await xlsxFile("cross.xlsx", "Staff", [header, ["Cross Org Person", "", "Planning Beta Only", "", "", "", "", "", ""]]);
      // 'Accounts' exists in both; a name that exists only in organisation B is unknown to A.
      await db.insert(pa.paDepartments).values({ orgId: B.id, name: "Planning Beta Only" });
      const p = await previewStaffImportAction(form(file));
      expect(p).toMatchObject({ ok: true, data: { withProblems: 1 } });
      as(null);
    });

    it("a person who open requests depend on can't be switched off by a file (the warn-then-confirm rule can't be confirmed in a file)", async () => {
      as(imp.admin);
      const [auth] = await db.select().from(pa.paAuthorities).where(and(eq(pa.paAuthorities.orgId, imp.id), eq(pa.paAuthorities.name, "Director")));
      await insertRequest(imp.id, auth.id, { submittedByName: "Boss One" });
      const file = await xlsxFile("off.xlsx", "Staff", [header, ["Boss One", "boss@import.test", "", "", "", "", "", "", "No"]]);
      const r = await previewStaffImportAction(form(file));
      expect(r).toMatchObject({ ok: true, data: { withProblems: 1 } });
      expect(r.ok && r.data.rows[0].problems[0]).toMatch(/1 submission\(s\) still in progress/);
      expect((await db.select().from(pa.paEmployees).where(and(eq(pa.paEmployees.orgId, imp.id), eq(pa.paEmployees.fullName, "Boss One"))))[0].isActive).toBe(true);
      as(null);
    });

    it("rows from the file's reporting managers that would loop, and the same person twice, are problems", async () => {
      as(imp.admin);
      const file = await xlsxFile("loop.xlsx", "Staff", [header, ["Loop A", "", "", "", "", "Loop B", "", "", ""], ["Loop B", "", "", "", "", "Loop A", "", "", ""], ["Loop A", "", "", "", "", "", "", "", ""]]);
      const p = await previewStaffImportAction(form(file));
      expect(p.ok && p.data.withProblems).toBeGreaterThan(0);
      as(null);
    });

    it("the writer itself refuses ids of another organisation and writes nothing", async () => {
      const before = await counts();
      await expect(importStaffRows(db, imp.id, [{ rowNo: 3, existingId: null, fullName: "Writer Cross", departmentId: bDept.id }])).rejects.toThrow(/could not be found/);
      await expect(importStaffRows(db, imp.id, [{ rowNo: 3, existingId: bEmp.id, fullName: "Writer Cross Existing" }])).rejects.toThrow(/could not be found/);
      await expect(importStaffRows(db, imp.id, [{ rowNo: 3, existingId: null, fullName: "Writer Cross Auth", authorityIds: [bAuth.id] }])).rejects.toThrow(/could not be found/);
      expect(await counts()).toEqual(before);
      expect((await db.select().from(pa.paEmployees).where(eq(pa.paEmployees.id, bEmp.id)))[0].fullName).toBe("Beta Person");
    });

    it("vendors: adds and updates from a CSV, reports bad cells, and refuses the whole file if any row is bad", async () => {
      as(imp.admin);
      await saveVendor(db, imp.id, null, { companyName: "Existing Vendor", gstin: "27AAAPL1234C1ZV", address: "Old address", contactPerson: "Keep Me" });
      const good = csvFile("vendors.csv", ["Company name,Contact phone,Address,Email,GSTIN,Udyam / MSME No.,MSME (Yes/No),Active (Yes/No)", "New Vendor Pvt Ltd,9822012345,\"12, Example Road, Pune\",a@new.test,29AAAPL1234C1ZX,UDYAM-MH-26-0000001,Yes,", "Name Differs,,New address,,27AAAPL1234C1ZV,,,"].join("\r\n"));
      expect(await previewVendorImportAction(form(good))).toMatchObject({ ok: true, data: { toAdd: 1, toUpdate: 1, withProblems: 0 } });
      expect(await importVendorsAction(form(good))).toEqual({ ok: true, data: { added: 1, updated: 1 } });
      const rows = await db.select().from(pa.paVendors).where(eq(pa.paVendors.orgId, imp.id));
      expect(rows).toHaveLength(2);
      expect(rows.find((v) => v.companyName === "New Vendor Pvt Ltd")).toMatchObject({ address: "12, Example Road, Pune", isMsme: true, isActive: true, udyamNumber: "UDYAM-MH-26-0000001" });
      const updated = rows.find((v) => v.gstin === "27AAAPL1234C1ZV")!;
      expect(updated).toMatchObject({ companyName: "Name Differs", address: "New address", contactPerson: "Keep Me" }); // blank cells left alone

      const bad = csvFile("bad.csv", ["Company name,GSTIN,Contact phone", "Fine Vendor,,", "Broken Vendor,NOTGST,12"].join("\n"));
      expect(await previewVendorImportAction(form(bad))).toMatchObject({ ok: true, data: { withProblems: 1 } });
      expect(await msg(importVendorsAction(form(bad)))).toMatch(/^Nothing was imported: 1 row has problems/);
      expect(await countOf(pa.paVendors, imp.id)).toBe(2);
      as(null);
    });

    it("refuses a file that is too big, has too many rows, is the wrong type or has no required column", async () => {
      as(imp.admin);
      const many = csvFile("many.csv", ["Full name", ...Array.from({ length: MAX_STAFF_IMPORT_ROWS + 1 }, (_, i) => `Person ${i}`)].join("\n"));
      expect(await msg(previewStaffImportAction(form(many)))).toMatch(/at most 1000/);
      expect(await msg(previewStaffImportAction(form(new File([new Uint8Array(901 * 1024)], "big.csv"))))).toMatch(/900 KB/);
      expect(await msg(previewStaffImportAction(form(new File([new Uint8Array([1, 2, 3])], "old.xls"))))).toMatch(/\.xlsx/);
      expect(await msg(previewStaffImportAction(form(csvFile("nocolumn.csv", "Email\na@b.org"))))).toMatch(/Full name/);
      expect(await msg(previewStaffImportAction(new FormData()))).toMatch(/choose the filled-in file/);
      as(null);
    });
  });
});
