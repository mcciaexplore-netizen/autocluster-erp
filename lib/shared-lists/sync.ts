/**
 * Shared lists: the ERP's people, departments, branches, designations and suppliers are the single source; Payment Desk's own
 * lists follow them, in every Payment Desk organisation.
 *
 *  - Departments, branches, designations: one Payment Desk row per ERP item (linked by erp_code / erp_id; an existing row with the
 *    same name is adopted). Name, order and on/off follow the ERP. A Payment Desk row with no ERP item is switched off (things already
 *    using it keep it). The department head stays a Payment Desk setting.
 *  - Staff: one staff member per ERP user (linked by app_user_id; an existing one with the same email is adopted). Name, email and
 *    on/off follow the ERP; department, branch and designation follow it when the ERP has one. Reporting manager and Recommending
 *    Authorities stay Payment Desk settings. Payment Desk may still keep staff who don't use the ERP.
 *  - Vendors: the ERP's suppliers (Inventory) and Payment Desk's vendors are one list (linked by inv_supplier_id). The shared
 *    details (company, contact, phone, email, GSTIN, address, on/off) follow whichever side changed last; a vendor with no ERP
 *    supplier gets one. Bank accounts, MSME and Udyam stay Payment Desk details.
 *
 * Idempotent: running it again changes nothing. Plain module (no Next.js), used by actions, scripts and tests.
 */
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { DB, Tx } from "../../db/client";
import { appUsers, branches, departments, designations, invSuppliers, userDepartments } from "../../db/schema";
import { paBranches, paDepartments, paDesignations, paEmployees, paOrganizations, paOrgMembers, paVendors } from "../../db/schema-payadv";

export interface PaSyncResult {
  organisations: number;
  structure: number;
  staff: number;
  vendors: number;
  suppliersAdded: number;
}

const lower = (v: string | null | undefined) => (v ?? "").trim().toLowerCase();

type StructureTable = typeof paBranches;
type ErpItem = { key: string; name: string; code: string | null; sortOrder: number; isActive: boolean };

async function syncStructure(tx: Tx, orgId: string, table: StructureTable, linkColumn: "erpId" | "erpCode", items: ErpItem[]): Promise<{ changed: number; idOf: Map<string, string> }> {
  const t = table as unknown as typeof paDepartments;
  const rows = (await tx.select().from(t).where(eq(t.orgId, orgId))) as unknown as (typeof paDepartments.$inferSelect & { erpId?: string | null })[];
  const linkOf = (r: (typeof rows)[number]) => (linkColumn === "erpCode" ? r.erpCode : (r as { erpId?: string | null }).erpId) ?? null;
  const idOf = new Map<string, string>();
  let changed = 0;
  const used = new Set<string>();
  for (const item of items) {
    let row = rows.find((r) => linkOf(r) === item.key) ?? rows.find((r) => !linkOf(r) && lower(r.name) === lower(item.name));
    // Another (unlinked) row already has this name: rename it out of the way, so the unique name stays free.
    const clash = rows.find((r) => r !== row && lower(r.name) === lower(item.name));
    if (clash && !linkOf(clash)) {
      const freed = `${clash.name} (old)`;
      await tx.update(t).set({ name: freed, isActive: false } as never).where(eq(t.id, clash.id));
      clash.name = freed;
      changed++;
    }
    const want = { name: item.name, sortOrder: item.sortOrder, isActive: item.isActive, [linkColumn]: item.key, ...(item.code !== null && linkColumn === "erpId" && table === paBranches ? { code: item.code } : {}) };
    if (!row) {
      const [made] = await tx.insert(t).values({ orgId, ...want } as never).returning();
      row = made as unknown as (typeof rows)[number];
      rows.push(row);
      changed++;
    } else if (row.name !== want.name || row.sortOrder !== want.sortOrder || row.isActive !== want.isActive || linkOf(row) !== item.key) {
      await tx.update(t).set(want as never).where(eq(t.id, row.id));
      Object.assign(row, want);
      changed++;
    }
    idOf.set(item.key, row.id);
    used.add(row.id);
  }
  // Rows the ERP doesn't have: switched off (never deleted).
  for (const r of rows) {
    if (!used.has(r.id) && r.isActive) {
      await tx.update(t).set({ isActive: false } as never).where(eq(t.id, r.id));
      changed++;
    }
  }
  return { changed, idOf };
}

/** Brings every Payment Desk organisation's lists in line with the ERP's shared lists. */
export async function syncPaymentDeskLists(db: DB): Promise<PaSyncResult> {
  const result: PaSyncResult = { organisations: 0, structure: 0, staff: 0, vendors: 0, suppliersAdded: 0 };
  await db.transaction(async (tx) => {
    // One sync at a time; Payment Desk's own list changes take the same per-organisation locks.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('erp-shared-lists'))`);
    const orgs = await tx.select({ id: paOrganizations.id }).from(paOrganizations).where(eq(paOrganizations.isActive, true));
    if (!orgs.length) return;
    const [depts, brs, desigs, people, links] = await Promise.all([
      tx.select().from(departments).orderBy(asc(departments.sortOrder), asc(departments.name)),
      tx.select().from(branches).orderBy(asc(branches.sortOrder), asc(branches.name)),
      tx.select().from(designations).orderBy(asc(designations.sortOrder), asc(designations.name)),
      tx.select().from(appUsers),
      tx.select().from(userDepartments),
    ]);
    const deptOrder = new Map(depts.map((d, i) => [d.code, i]));

    // Suppliers first: every Payment Desk vendor without an ERP supplier gets one (matched by name, else added).
    let suppliers = await tx.select().from(invSuppliers);
    for (const org of orgs) {
      for (const v of await tx.select().from(paVendors).where(and(eq(paVendors.orgId, org.id), isNull(paVendors.invSupplierId)))) {
        let s = suppliers.find((x) => lower(x.name) === lower(v.companyName));
        if (!s) {
          [s] = await tx
            .insert(invSuppliers)
            .values({ name: v.companyName, contactName: v.contactPerson, phone: v.contactPhone, email: v.email, gstin: v.gstin, address: v.address, isActive: v.isActive, notes: "Added from the Payment Desk." })
            .returning();
          suppliers.push(s);
          result.suppliersAdded++;
        }
        const taken = await tx.select({ id: paVendors.id }).from(paVendors).where(and(eq(paVendors.orgId, org.id), eq(paVendors.invSupplierId, s.id)));
        if (!taken.length) await tx.update(paVendors).set({ invSupplierId: s.id }).where(eq(paVendors.id, v.id));
      }
    }
    // A vendor edited in the Payment Desk after the supplier was: its shared details go to the ERP supplier.
    for (const org of orgs) {
      for (const v of await tx.select().from(paVendors).where(eq(paVendors.orgId, org.id))) {
        const s = suppliers.find((x) => x.id === v.invSupplierId);
        if (!s || !v.updatedAt || v.updatedAt <= s.updatedAt) continue;
        const shared = { name: v.companyName, contactName: v.contactPerson, phone: v.contactPhone, email: v.email, gstin: v.gstin, address: v.address, isActive: v.isActive };
        if (Object.entries(shared).some(([k, val]) => (s as Record<string, unknown>)[k] !== val)) {
          const [u] = await tx.update(invSuppliers).set({ ...shared, updatedAt: v.updatedAt }).where(eq(invSuppliers.id, s.id)).returning();
          suppliers = suppliers.map((x) => (x.id === u.id ? u : x));
        }
      }
    }

    for (const org of orgs) {
      result.organisations++;
      const d = await syncStructure(tx, org.id, paDepartments as unknown as StructureTable, "erpCode", depts.map((x) => ({ key: x.code, name: x.name, code: null, sortOrder: x.sortOrder, isActive: x.isActive })));
      const b = await syncStructure(tx, org.id, paBranches, "erpId", brs.map((x) => ({ key: x.id, name: x.name, code: x.code, sortOrder: x.sortOrder, isActive: x.isActive })));
      const g = await syncStructure(tx, org.id, paDesignations as unknown as StructureTable, "erpId", desigs.map((x) => ({ key: x.id, name: x.name, code: null, sortOrder: x.sortOrder, isActive: x.isActive })));
      result.structure += d.changed + b.changed + g.changed;

      // Staff: one per ERP user.
      const staff = await tx.select().from(paEmployees).where(eq(paEmployees.orgId, org.id));
      for (const p of people) {
        const mine = p.allDepartments ? [] : links.filter((l) => l.userId === p.id).sort((x, y) => (deptOrder.get(x.deptCode) ?? 0) - (deptOrder.get(y.deptCode) ?? 0));
        const email = p.email ? lower(p.email) : null;
        let row = staff.find((s) => s.appUserId === p.id) ?? (email ? staff.find((s) => !s.appUserId && lower(s.email) === email) : undefined);
        const want = {
          appUserId: p.id,
          fullName: p.fullName,
          email: p.email,
          isActive: !p.deactivatedAt,
          departmentId: mine.length ? (d.idOf.get(mine[0].deptCode) ?? row?.departmentId ?? null) : (row?.departmentId ?? null),
          branchId: p.branchId ? (b.idOf.get(p.branchId) ?? null) : (row?.branchId ?? null),
          designationId: p.designationId ? (g.idOf.get(p.designationId) ?? null) : (row?.designationId ?? null),
        };
        if (!row) {
          [row] = await tx.insert(paEmployees).values({ orgId: org.id, ...want }).returning();
          staff.push(row);
          result.staff++;
        } else if (Object.entries(want).some(([k, v]) => (row as Record<string, unknown>)[k] !== v)) {
          await tx.update(paEmployees).set({ ...want, updatedAt: new Date() }).where(eq(paEmployees.id, row.id));
          result.staff++;
        }
        // The person's membership points at their staff record.
        await tx.update(paOrgMembers).set({ employeeId: row.id }).where(and(eq(paOrgMembers.orgId, org.id), eq(paOrgMembers.appUserId, p.id), isNull(paOrgMembers.employeeId)));
      }

      // Vendors: one per ERP supplier; the supplier's details are the shared ones.
      const vendors = await tx.select().from(paVendors).where(eq(paVendors.orgId, org.id));
      for (const s of suppliers) {
        const v = vendors.find((x) => x.invSupplierId === s.id) ?? vendors.find((x) => !x.invSupplierId && lower(x.companyName) === lower(s.name));
        const want = { invSupplierId: s.id, companyName: s.name, contactPerson: s.contactName, contactPhone: s.phone, email: s.email, gstin: s.gstin, address: s.address, isActive: s.isActive };
        if (!v) {
          await tx.insert(paVendors).values({ orgId: org.id, ...want, updatedAt: s.updatedAt });
          result.vendors++;
        } else if (Object.entries(want).some(([k, val]) => (v as Record<string, unknown>)[k] !== val)) {
          await tx.update(paVendors).set({ ...want, updatedAt: s.updatedAt }).where(eq(paVendors.id, v.id));
          result.vendors++;
        }
      }
    }
  });
  return result;
}
