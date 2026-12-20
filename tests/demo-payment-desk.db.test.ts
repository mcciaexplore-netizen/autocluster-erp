import { eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import * as pa from "@/db/schema-payadv";
import { demoEmail } from "@/db/demo-users";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { DemoRun } from "@/scripts/demo-kit";
import { loadPaymentDeskDemo } from "@/scripts/demo-payment-desk";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
afterAll(async () => {
  await pool.end();
});

describe.skipIf(skip)("Payment Desk demo (database)", () => {
  it("one organisation for the demo company; the demo people are members with their matching role; requests at each step", async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await loadDemoData(tx, { quiet: true });
    });
    // Stand-ins for the demo users (setUpDemoUsers needs demo mode and Better Auth): the four whose roles matter, plus one more.
    for (const name of ["Demo Admin", "Sunita Joshi", "Vikram Shah", "Neha Kulkarni", "Meera Iyer"]) {
      const [tm] = await db.insert(s.teamMembers).values({ name, email: demoEmail(name), isActive: true }).returning();
      await db.insert(s.appUsers).values({ teamMemberId: tm.id, fullName: name, email: demoEmail(name), canSignIn: true });
    }
    const { orgId: made } = await loadPaymentDeskDemo(db, () => {}, new DemoRun(db, () => {}, { fresh: true })); // a database just emptied
    const orgId = made!;

    const [org] = await db.select().from(pa.paOrganizations).where(eq(pa.paOrganizations.id, orgId));
    expect(org).toMatchObject({ name: "Demo Manufacturing Co., Pune", code: "DEMO" });
    const roleOf = await db.execute<{ name: string; key: string; authority: string | null }>(sql`
      select u.full_name as name, r.key, m.authority_id as authority from pa_org_members m join app_users u on u.id = m.app_user_id
      join pa_member_roles mr on mr.member_id = m.id join pa_roles r on r.id = mr.role_id where m.org_id = ${orgId}`);
    const by = Object.fromEntries(roleOf.rows.map((r) => [r.name, r]));
    expect(by["Demo Admin"].key).toBe("ORG_ADMIN");
    expect(by["Sunita Joshi"]).toMatchObject({ key: "AUTHORITY" });
    expect(by["Sunita Joshi"].authority).not.toBeNull(); // so her Approvals tab lists what waits on her
    expect(by["Vikram Shah"].key).toBe("FINANCE_ALL");
    expect(by["Neha Kulkarni"].key).toBe("EMPLOYEE");

    // Shared lists: every ERP user is a staff member, every ERP supplier a vendor, linked to the ERP rows.
    const staff = await db.select().from(pa.paEmployees).where(eq(pa.paEmployees.orgId, orgId));
    expect(staff).toHaveLength(5);
    expect(staff.every((x) => x.appUserId && x.branchId && x.designationId)).toBe(true);
    const vendors = await db.select().from(pa.paVendors).where(eq(pa.paVendors.orgId, orgId));
    const suppliers = await db.select().from(s.invSuppliers);
    expect(vendors.length).toBe(suppliers.length);
    expect(vendors.every((v) => v.invSupplierId)).toBe(true);
    expect(vendors.find((v) => v.companyName === "Sharma Printers")?.isMsme).toBe(true);

    const requests = await db.select().from(pa.paRequests).where(eq(pa.paRequests.orgId, orgId));
    expect(requests).toHaveLength(6);
    expect(new Set(requests.map((r) => r.status))).toEqual(new Set(["SUBMITTED", "APPROVED", "SENT_BACK"]));
    expect(requests.every((r) => r.serialNo.length > 0 && r.stagePlan.length === 4)).toBe(true);
    expect(requests.filter((r) => r.status === "SUBMITTED" && !r.authorityApprovedAt)).toHaveLength(2); // waiting on the authority
  }, 120_000);
});
