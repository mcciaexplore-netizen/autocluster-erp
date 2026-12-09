import { and, eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { addOrgMember, createOrganization, updateOrganization } from "@/db/payadv/org-writer";
import * as s from "@/db/schema";
import * as pa from "@/db/schema-payadv";
import { createAuth } from "@/lib/auth/better-auth";
import { DEFAULT_PA_ROLES, DEFAULT_REQUEST_TYPE_LABELS, PA_REQUEST_TYPES } from "@/lib/payadv/permissions";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();
const pw = () => "river lanterns 2026";

describe.skipIf(skip)("Payment Desk organisations (database)", () => {
  afterAll(() => pool.end());

  it("every pa_ table except pa_organizations has a NOT NULL org_id (so no query can forget the organisation)", async () => {
    const rows = await db.execute<{ table_name: string; has_org: boolean }>(sql`
      select t.table_name,
        exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t.table_name and c.column_name = 'org_id' and c.is_nullable = 'NO') as has_org
      from information_schema.tables t where t.table_schema = 'public' and t.table_name like 'pa\\_%' and t.table_type = 'BASE TABLE'`);
    const without = rows.rows.filter((r) => !r.has_org).map((r) => r.table_name);
    expect(without).toEqual(["pa_organizations"]);
  });

  it("a new organisation starts with the original roles, request types, document rules, lists and the standard approval workflows", async () => {
    const org = await createOrganization(db, { name: "  Demo   Chamber ", code: "demo", address: "Pune" });
    expect(org).toMatchObject({ name: "Demo Chamber", code: "DEMO" });

    const roles = await db.select().from(pa.paRoles).where(eq(pa.paRoles.orgId, org.id));
    expect(roles.map((r) => r.key).sort()).toEqual(DEFAULT_PA_ROLES.map((r) => r.key).sort());
    expect(roles.find((r) => r.key === "ORG_ADMIN")?.permissions).toContain("org.workflows");

    const types = await db.select().from(pa.paRequestTypes).where(eq(pa.paRequestTypes.orgId, org.id));
    expect(Object.fromEntries(types.map((t) => [t.type, t.serialPrefix]))).toEqual({ PAYMENT_ADVICE: "DEMO", CASH_VOUCHER: "CASH/DEMO", REIMBURSEMENT: "DEMO", REFUND: "REF/DEMO" });
    expect(types.map((t) => t.label).sort()).toEqual(PA_REQUEST_TYPES.map((t) => DEFAULT_REQUEST_TYPE_LABELS[t]).sort());

    const rules = await db.select().from(pa.paDocumentRules).where(and(eq(pa.paDocumentRules.orgId, org.id), eq(pa.paDocumentRules.requestType, "PAYMENT_ADVICE")));
    expect(rules.find((r) => r.docType === "TAX_INVOICE")).toMatchObject({ minCount: 1, maxCount: 1 });
    expect(rules.find((r) => r.docType === "OTHER")).toMatchObject({ minCount: 0, maxCount: 3 });

    const tds = await db.select().from(pa.paOptions).where(and(eq(pa.paOptions.orgId, org.id), eq(pa.paOptions.listKey, "TDS_RATE")));
    expect(tds.map((o) => o.value).sort()).toEqual(["0", "1", "10", "2", "31.2", "5"]);

    const wfs = await db.select().from(pa.paWorkflows).where(eq(pa.paWorkflows.orgId, org.id));
    expect(wfs).toHaveLength(4);
    const stages = await db.select().from(pa.paWorkflowStages).where(eq(pa.paWorkflowStages.orgId, org.id)).orderBy(pa.paWorkflowStages.position);
    const advice = wfs.find((w) => w.requestType === "PAYMENT_ADVICE")!;
    expect(stages.filter((x) => x.workflowId === advice.id).map((x) => x.kind)).toEqual(["AUTHORITY", "RECEIVE", "VERIFY", "PAYMENT"]);
    const refund = wfs.find((w) => w.requestType === "REFUND")!;
    expect(stages.filter((x) => x.workflowId === refund.id).map((x) => x.kind)).toEqual(["AUTHORITY"]);
  });

  it("codes are unique and well formed; the code can't be changed once numbers exist", async () => {
    await createOrganization(db, { name: "First", code: "CODE1" });
    await expect(createOrganization(db, { name: "Second", code: "code1" })).rejects.toThrow(/already used/);
    await expect(createOrganization(db, { name: "Third", code: "a" })).rejects.toThrow(/2 to 12/);
    await expect(createOrganization(db, { name: "Third", code: "NO SPACES" })).rejects.toThrow(/2 to 12/);
    const [o] = await db.select().from(pa.paOrganizations).where(eq(pa.paOrganizations.code, "CODE1"));
    const changed = await updateOrganization(db, o.id, { name: "First (renamed)", code: "OTHER" });
    expect(changed).toMatchObject({ name: "First (renamed)", code: "CODE1" });
  });

  it("two organisations each get their own copy of everything", async () => {
    const a = await createOrganization(db, { name: "Org A", code: "ORGA" });
    const b = await createOrganization(db, { name: "Org B", code: "ORGB" });
    for (const t of [pa.paRoles, pa.paRequestTypes, pa.paDocumentRules, pa.paOptions, pa.paWorkflows, pa.paWorkflowStages]) {
      const ra = await db.select({ n: sql<number>`count(*)::int` }).from(t).where(eq(t.orgId, a.id));
      const rb = await db.select({ n: sql<number>`count(*)::int` }).from(t).where(eq(t.orgId, b.id));
      expect(ra[0].n).toBe(rb[0].n);
      expect(ra[0].n).toBeGreaterThan(0);
    }
    const stagesOfA = await db.select().from(pa.paWorkflowStages).where(eq(pa.paWorkflowStages.orgId, a.id));
    const workflowsOfB = new Set((await db.select({ id: pa.paWorkflows.id }).from(pa.paWorkflows).where(eq(pa.paWorkflows.orgId, b.id))).map((w) => w.id));
    expect(stagesOfA.some((st) => workflowsOfB.has(st.workflowId))).toBe(false);
  });

  it("adding a person makes a sign-in that can only open the Payment Desk, and links it to the organisation with its roles", async () => {
    const org = await createOrganization(db, { name: "People Org", code: "PEOPLE" });
    const roles = await db.select().from(pa.paRoles).where(eq(pa.paRoles.orgId, org.id));
    const roleId = (key: string) => roles.find((r) => r.key === key)!.id;
    const auth = createAuth(db);

    const r = await addOrgMember(db, auth, org.id, { name: "Asha Kulkarni", email: "Asha@People.test", roleIds: [roleId("EMPLOYEE")] }, pw);
    expect(r.tempPassword).toBe(pw());
    const [user] = await db.select().from(s.appUsers).where(eq(s.appUsers.id, r.appUserId));
    expect(user).toMatchObject({ email: "asha@people.test", canSignIn: true, mustChangePassword: true });
    const erpRoles = await db.select({ name: s.roles.name, perm: s.rolePermissions.permission }).from(s.userRoles).innerJoin(s.roles, eq(s.roles.id, s.userRoles.roleId)).leftJoin(s.rolePermissions, eq(s.rolePermissions.roleId, s.roles.id)).where(eq(s.userRoles.userId, r.appUserId));
    expect(erpRoles).toEqual([{ name: "Payment Desk", perm: "payadv.access" }]);
    const [tm] = await db.select().from(s.teamMembers).where(eq(s.teamMembers.id, user.teamMemberId));
    expect(tm.isActive).toBe(false); // never shows in the ERP's own assignee lists
    const member = await db.select().from(pa.paMemberRoles).where(eq(pa.paMemberRoles.memberId, r.memberId));
    expect(member.map((m) => m.roleId)).toEqual([roleId("EMPLOYEE")]);

    await expect(addOrgMember(db, auth, org.id, { name: "Asha Again", email: "asha@people.test", roleIds: [roleId("EMPLOYEE")] }, pw)).rejects.toThrow(/already uses this email/);
    await expect(addOrgMember(db, auth, org.id, { name: "No Role", email: "norole@people.test", roleIds: [] }, pw)).rejects.toThrow(/at least one role/);
    await expect(addOrgMember(db, auth, org.id, { name: "Branch Head", email: "branch@people.test", roleIds: [roleId("BRANCH")] }, pw)).rejects.toThrow(/choose the branch/);
    await expect(addOrgMember(db, auth, org.id, { name: "An Authority", email: "auth@people.test", roleIds: [roleId("AUTHORITY")] }, pw)).rejects.toThrow(/Recommending Authority/);
  });

  it("a role from another organisation can't be given to a person", async () => {
    const a = await createOrganization(db, { name: "Role A", code: "ROLEA" });
    const b = await createOrganization(db, { name: "Role B", code: "ROLEB" });
    const bRoles = await db.select().from(pa.paRoles).where(eq(pa.paRoles.orgId, b.id));
    await expect(addOrgMember(db, createAuth(db), a.id, { name: "Cross Over", email: "cross@role.test", roleIds: [bRoles[0].id] }, pw)).rejects.toThrow(/at least one role/);
  });
});
