/**
 * ERPOne shared lists: the ERP's departments, branches, designations, users and suppliers are the single source;
 * Payment Desk follows them (lib/shared-lists/sync.ts), and its own screens can't change what the ERP owns (pa-guards).
 */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { moveListItem, saveListItem } from "@/db/list-writer";
import { createOrganization } from "@/db/payadv/org-writer";
import { saveVendor } from "@/db/payadv/vendor-writer";
import * as s from "@/db/schema";
import * as pa from "@/db/schema-payadv";
import { guardStaffActive, guardStaffSave, guardStructureChange, guardStructureSave } from "@/lib/shared-lists/pa-guards";
import { syncPaymentDeskLists } from "@/lib/shared-lists/sync";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
afterAll(async () => {
  await pool.end();
});

describe.skipIf(skip)("shared lists (database)", () => {
  let orgId = "";
  let ravi = "";
  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await loadDemoData(tx, { quiet: true });
    });
    orgId = (await createOrganization(db, { name: "Lists Co", code: "LST" })).id;
    // Payment Desk already had its own lists: one with an ERP name (adopted), one the ERP doesn't have (switched off).
    await db.insert(pa.paBranches).values([{ orgId, name: "Pune" }, { orgId, name: "Old depot" }]);
    const [tm] = await db.insert(s.teamMembers).values({ name: "Ravi Rao", email: "ravi@lists.example" }).returning();
    ravi = (await db.insert(s.appUsers).values({ teamMemberId: tm.id, fullName: "Ravi Rao", email: "ravi@lists.example", canSignIn: true }).returning())[0].id;
    // An existing Payment Desk staff member with Ravi's email is adopted, not duplicated.
    await db.insert(pa.paEmployees).values({ orgId, fullName: "R. Rao", email: "RAVI@lists.example" });
  }, 120_000);

  it("Settings > Lists: add, rename, switch off and reorder; names stay unique", async () => {
    const pune = await saveListItem(db, "branch", null, { name: "Pune", code: "pune" });
    await saveListItem(db, "branch", null, { name: "Chakan" });
    await expect(saveListItem(db, "branch", null, { name: " pune " })).rejects.toThrow(/already a branch called/);
    await moveListItem(db, "branch", pune, "down");
    const rows = await db.select().from(s.branches).orderBy(s.branches.sortOrder);
    expect(rows.map((r) => [r.name, r.code])).toEqual([["Chakan", null], ["Pune", "PUNE"]]);
    await expect(saveListItem(db, "department", null, { name: "Human Resources", code: "h" })).rejects.toThrow(/short code/);
    expect(await saveListItem(db, "department", null, { name: "Human Resources", code: "hr" })).toBe("HR");
    await saveListItem(db, "designation", null, { name: "Engineer" });
  });

  it("Payment Desk follows the ERP: adopts by name and email, links everything, switches off what the ERP doesn't have; running again changes nothing", async () => {
    const [hr] = await db.select().from(s.departments).where(eq(s.departments.code, "HR"));
    const [eng] = await db.select().from(s.designations);
    const [pune] = await db.select().from(s.branches).where(eq(s.branches.name, "Pune"));
    await db.insert(s.userDepartments).values({ userId: ravi, deptCode: hr.code });
    await db.update(s.appUsers).set({ allDepartments: false, branchId: pune.id, designationId: eng.id }).where(eq(s.appUsers.id, ravi));

    const first = await syncPaymentDeskLists(db);
    expect(first.organisations).toBeGreaterThan(0);
    const branches = await db.select().from(pa.paBranches).where(eq(pa.paBranches.orgId, orgId));
    expect(branches.find((b) => b.name === "Pune")).toMatchObject({ erpId: pune.id, code: "PUNE", isActive: true });
    expect(branches.find((b) => b.name === "Old depot")).toMatchObject({ erpId: null, isActive: false });
    const staff = await db.select().from(pa.paEmployees).where(eq(pa.paEmployees.orgId, orgId));
    expect(staff).toHaveLength(1);
    const deptRow = (await db.select().from(pa.paDepartments).where(eq(pa.paDepartments.orgId, orgId))).find((d) => d.erpCode === "HR")!;
    expect(staff[0]).toMatchObject({ appUserId: ravi, fullName: "Ravi Rao", email: "ravi@lists.example", departmentId: deptRow.id, branchId: branches.find((b) => b.name === "Pune")!.id });
    const suppliers = await db.select().from(s.invSuppliers);
    const vendors = await db.select().from(pa.paVendors).where(eq(pa.paVendors.orgId, orgId));
    expect(vendors.map((v) => v.invSupplierId).sort()).toEqual(suppliers.map((x) => x.id).sort());

    const again = await syncPaymentDeskLists(db);
    expect([again.structure, again.staff, again.vendors, again.suppliersAdded]).toEqual([0, 0, 0, 0]);
  });

  it("vendors and suppliers are one list: a Payment Desk vendor gets an ERP supplier; the newer edit wins", async () => {
    const v = await saveVendor(db, orgId, null, { companyName: "New Vendor From Desk", contactPerson: "Asha" });
    const r = await syncPaymentDeskLists(db);
    expect(r.suppliersAdded).toBe(1);
    const [sup] = await db.select().from(s.invSuppliers).where(eq(s.invSuppliers.name, "New Vendor From Desk"));
    expect(sup.contactName).toBe("Asha");
    // Changed in Inventory: the vendor follows.
    await db.update(s.invSuppliers).set({ phone: "9800000001" }).where(eq(s.invSuppliers.id, sup.id));
    await syncPaymentDeskLists(db);
    const [after] = await db.select().from(pa.paVendors).where(eq(pa.paVendors.id, v.id));
    expect(after.contactPhone).toBe("9800000001");
    // Changed in the Payment Desk: the supplier follows.
    await saveVendor(db, orgId, v.id, { companyName: "New Vendor From Desk", contactPerson: "Asha K", contactPhone: "9800000001" });
    await syncPaymentDeskLists(db);
    const [sup2] = await db.select().from(s.invSuppliers).where(eq(s.invSuppliers.id, sup.id));
    expect(sup2.contactName).toBe("Asha K");
  });

  it("Payment Desk's screens can't change what the ERP owns", async () => {
    const [branch] = await db.select().from(pa.paBranches).where(eq(pa.paBranches.orgId, orgId));
    await expect(guardStructureSave(db, orgId, "branch", null, { name: "Sneaky" })).rejects.toThrow(/Settings > Lists/);
    await expect(guardStructureSave(db, orgId, "branch", branch.id, { name: "Renamed" })).rejects.toThrow(/Settings > Lists/);
    await expect(guardStructureChange(db, orgId, "branch", branch.id)).rejects.toThrow(/Settings > Lists/);
    const dept = (await db.select().from(pa.paDepartments).where(eq(pa.paDepartments.orgId, orgId))).find((d) => d.erpCode === "HR")!;
    // A department's head is still chosen in the Payment Desk.
    await expect(guardStructureSave(db, orgId, "department", dept.id, { name: dept.name, headEmployeeId: null })).resolves.toMatchObject({ name: dept.name });
    await expect(guardStructureSave(db, orgId, "department", dept.id, { name: "Other" })).rejects.toThrow(/Settings > Lists/);

    const [emp] = await db.select().from(pa.paEmployees).where(eq(pa.paEmployees.appUserId, ravi));
    const locked = await guardStaffSave(db, orgId, emp.id, { fullName: "Someone Else", email: "x@y.example", departmentId: null, reportingManagerId: null });
    expect(locked).toMatchObject({ fullName: "Ravi Rao", email: "ravi@lists.example", departmentId: emp.departmentId });
    await expect(guardStaffActive(db, orgId, emp.id)).rejects.toThrow(/Settings > Users/);
    await expect(guardStaffSave(db, orgId, null, { fullName: "Ravi Again", email: "ravi@lists.example" })).rejects.toThrow(/ERP user/);
    await expect(guardStaffSave(db, orgId, null, { fullName: "Outside Person", email: "outside@else.example" })).resolves.toBeTruthy();
  });
});
