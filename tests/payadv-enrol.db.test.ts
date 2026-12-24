/**
 * Putting EXISTING ERP sign-ins (Manager, Viewer, Sales, Operator ...) into a Payment Desk
 * organisation, from the platform side, against a real database.
 *  - only the platform administrator can see the list of ERP sign-ins or add them; an organisation's own administrator can't;
 *  - the person's ERP roles, team-member row, password and sign-in are never touched;
 *  - an already-active member keeps their roles, a switched-off membership is switched back on;
 *  - an enrolled person sees THEIR organisation in the Payment Desk and nothing of any other.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { activeAdminMemberIds, setOrgMemberActive } from "@/db/payadv/members-writer";
import { ALREADY_MEMBER, NOT_FOUND_PERSON, NO_ERP_SIGN_IN, enrolErpUsers, enrolRoleChoices, listEnrollableErpUsers, listPlatformMembers } from "@/db/payadv/enrol-writer";
import { createOrganizationWithAdmin, ensureAdminPlatformAccess, ensureAllRolesPaymentDeskAccess, rolesLackingPaymentDeskAccess } from "@/db/payadv/platform-writer";
import { ensureDefaultRoles, setUserRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import * as pa from "@/db/schema-payadv";
import { createSignInUser } from "@/db/user-writer";
import { readAccess } from "@/lib/auth/access";
import { createAuth } from "@/lib/auth/better-auth";
import type { CurrentUser } from "@/lib/auth/current-user";
import { wipe } from "@/scripts/demo-data";

let current: CurrentUser | null = null;
let orgCookie: string | undefined;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", async () => {
  const { testDb } = await import("./helpers");
  return { db: testDb().db };
});
vi.mock("@/lib/auth/server", async () => {
  const { db } = await import("@/db");
  const { createAuth } = await import("@/lib/auth/better-auth");
  return { auth: createAuth(db) };
});
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: (name: string) => (name === "pa_org" && orgCookie ? { name, value: orgCookie } : undefined), set: () => {}, delete: () => {} }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const skip = !!process.env.SKIP_DB_TESTS;
const { db } = await import("@/db");
const auth = createAuth(db);
const platformData = await import("@/lib/payadv/data/platform");
const adminData = await import("@/lib/payadv/data/admin");
const { getDeskHome } = await import("@/lib/payadv/data/home");
const platformActions = await import("@/lib/payadv/actions/platform");

let n = 0;
const pw = () => `temporary password ${++n} river`;

async function asPerson(appUserId: string): Promise<CurrentUser> {
  const [u] = await db.select().from(s.appUsers).where(eq(s.appUsers.id, appUserId));
  const a = (await readAccess(db, u.authUserId!))!;
  return { id: u.id, authUserId: u.authUserId!, sessionId: "t", name: u.fullName, email: u.email!, mobile: null, teamMemberId: u.teamMemberId, mustChangePassword: false, isDemo: false, allDepartments: u.allDepartments, departments: a.departments, roles: a.roles, grants: a.grants };
}
const appUserOf = async (memberId: string) => (await db.select().from(pa.paOrgMembers).where(eq(pa.paOrgMembers.id, memberId)))[0].appUserId;
const asMember = async (memberId: string) => void (current = await asPerson(await appUserOf(memberId)));

/** A page loader must be refused: forbidden (403) or sent to sign in. */
async function refused(p: Promise<unknown>) {
  const e = await p.then(() => null, (err: unknown) => err);
  expect(e, "this should have been refused").not.toBeNull();
  expect(String((e as { digest?: string })?.digest ?? e)).toMatch(/403|NEXT_REDIRECT/);
}
async function failed(p: Promise<{ ok: boolean; message?: string }>, message?: RegExp) {
  const r = await p;
  expect(r.ok, `expected a refusal, got ${JSON.stringify(r)}`).toBe(false);
  if (message) expect(r.message).toMatch(message);
}
const okOf = async <T extends { ok: boolean }>(p: Promise<T>) => {
  const r = await p;
  expect(r.ok, JSON.stringify(r)).toBe(true);
  return r as Extract<T, { ok: true }>;
};

const rolesOf = async (orgId: string) => Object.fromEntries((await db.select().from(pa.paRoles).where(eq(pa.paRoles.orgId, orgId))).map((r) => [r.key ?? r.name, r.id])) as Record<string, string>;
const members = (orgId: string) => db.select().from(pa.paOrgMembers).where(eq(pa.paOrgMembers.orgId, orgId));
const memberOf = async (orgId: string, appUserId: string) => (await db.select().from(pa.paOrgMembers).where(and(eq(pa.paOrgMembers.orgId, orgId), eq(pa.paOrgMembers.appUserId, appUserId))))[0];
const roleKeysOf = async (memberId: string) =>
  (await db.select({ key: pa.paRoles.key, scope: pa.paMemberRoles.scopeValue }).from(pa.paMemberRoles).innerJoin(pa.paRoles, eq(pa.paRoles.id, pa.paMemberRoles.roleId)).where(eq(pa.paMemberRoles.memberId, memberId))).map((r) => r.key);
const auditOf = (orgId: string, action?: string) => db.select().from(pa.paAuditLog).where(and(eq(pa.paAuditLog.orgId, orgId), action ? eq(pa.paAuditLog.action, action) : sql`true`)).orderBy(pa.paAuditLog.createdAt);

/** Everything about these people that enrolment must never change. */
async function erpState(appUserIds: string[]) {
  const users = await db.select().from(s.appUsers).where(inArray(s.appUsers.id, appUserIds)).orderBy(s.appUsers.id);
  const authIds = users.map((u) => u.authUserId!).filter(Boolean);
  return {
    users,
    team: await db.select().from(s.teamMembers).where(inArray(s.teamMembers.id, users.map((u) => u.teamMemberId))).orderBy(s.teamMembers.id),
    roles: await db.select().from(s.userRoles).where(inArray(s.userRoles.userId, appUserIds)).orderBy(s.userRoles.userId, s.userRoles.roleId),
    authUsers: await db.select().from(s.authUsers).where(inArray(s.authUsers.id, authIds)).orderBy(s.authUsers.id),
    accounts: await db.select().from(s.authAccounts).where(inArray(s.authAccounts.userId, authIds)).orderBy(s.authAccounts.id),
  };
}

describe.skipIf(skip)("Payment Desk: enrolling existing ERP users (database)", () => {
  afterAll(async () => {
    current = null;
    await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end();
  });

  let A: pa.PaOrganization;
  let B: pa.PaOrganization;
  let rolesA: Record<string, string>;
  let rolesB: Record<string, string>;
  let adminA: string; // member id of Alpha's first administrator
  let erp: Record<string, number>;
  let platformUser: string;
  const u: Record<"manager" | "viewer" | "sales" | "operator" | "deactivated" | "noSignIn" | "demo" | "nameOnly", string> = {} as never;
  const actor = () => ({ name: "Plato Platform", userId: platformUser });

  async function makeErpUser(name: string, email: string, roleNames: string[], extra: { isDemo?: boolean } = {}) {
    const r = await createSignInUser(db, auth, { name, email, password: pw(), isDemo: extra.isDemo });
    await setUserRoles(db, r.id, roleNames.map((x) => erp[x]));
    return r.id;
  }
  async function newOrg(label: string) {
    const made = await createOrganizationWithAdmin(db, auth, { name: `${label} Org`, code: label.toUpperCase() }, { name: `${label} Admin`, email: `${label.toLowerCase()}.admin@org.test` }, pw);
    return { org: made.org, adminMember: made.admin.memberId, roles: await rolesOf(made.org.id) };
  }

  beforeAll(async () => {
    delete process.env.DEMO_MODE;
    // This test counts EVERY real sign-in in the database ("the list of ERP sign-ins that can be added"), so it starts from an empty one: the
    // test files share one database and another file's sign-ins (the onboarding import leaves three) would otherwise be counted too (Issue #109).
    await wipe(db);
    const { rows } = await db.execute<{ tablename: string }>(sql`select tablename from pg_tables where schemaname = 'public' and tablename like 'pa\_%'`);
    if (rows.length) await db.execute(sql.raw(`truncate ${rows.map((r) => `"${r.tablename}"`).join(", ")} restart identity cascade`));
    erp = await ensureDefaultRoles(db);
    await ensureAdminPlatformAccess(db);
    const a = await createOrganizationWithAdmin(db, auth, { name: "Alpha Chamber", code: "ALPHA" }, { name: "Asha Admin", email: "asha@enrol-alpha.test" }, pw);
    const b = await createOrganizationWithAdmin(db, auth, { name: "Beta Trust", code: "BETA" }, { name: "Bala Admin", email: "bala@enrol-beta.test" }, pw);
    A = a.org;
    B = b.org;
    adminA = a.admin.memberId;
    rolesA = await rolesOf(A.id);
    rolesB = await rolesOf(B.id);
    await db.update(pa.paRequestTypes).set({ label: "Alpha Advice" }).where(and(eq(pa.paRequestTypes.orgId, A.id), eq(pa.paRequestTypes.type, "PAYMENT_ADVICE")));
    await db.update(pa.paRequestTypes).set({ label: "Beta Advice" }).where(and(eq(pa.paRequestTypes.orgId, B.id), eq(pa.paRequestTypes.type, "PAYMENT_ADVICE")));

    u.manager = await makeErpUser("Manu Manager", "manu@erp.test", ["Manager"]);
    u.viewer = await makeErpUser("Vina Viewer", "vina@erp.test", ["Viewer"]);
    u.sales = await makeErpUser("Sana Sales", "sana@erp.test", ["Sales"]);
    u.operator = await makeErpUser("Omkar Operator", "omkar@erp.test", ["Operator"]);
    platformUser = await makeErpUser("Plato Platform", "plato@enrol-erp.test", ["Admin"]);
    u.deactivated = await makeErpUser("Dev Deactivated", "dev@erp.test", ["Viewer"]);
    await db.update(s.appUsers).set({ deactivatedAt: new Date() }).where(eq(s.appUsers.id, u.deactivated));
    u.noSignIn = await makeErpUser("Nora NoSignIn", "nora@erp.test", ["Viewer"]);
    await db.update(s.appUsers).set({ canSignIn: false }).where(eq(s.appUsers.id, u.noSignIn));
    u.demo = await makeErpUser("Dina Demo", "dina@erp.test", ["Manager"], { isDemo: true });
    const [tm] = await db.insert(s.teamMembers).values({ name: "Nameless Person", isActive: true }).returning();
    u.nameOnly = (await db.insert(s.appUsers).values({ teamMemberId: tm.id, fullName: "Nameless Person", canSignIn: false }).returning())[0].id;
  }, 120_000);

  // -------------------------------------------------------------------------------------------
  describe("the list of ERP sign-ins that can be added", () => {
    it("shows real, active sign-ins that are not yet active members, with their ERP roles; never deactivated, name-only, no-sign-in or demo accounts", async () => {
      const r = await listEnrollableErpUsers(db, A.id);
      expect(r.users.map((x) => x.name)).toEqual(["Bala Admin", "Manu Manager", "Omkar Operator", "Plato Platform", "Sana Sales", "Vina Viewer"]);
      expect(r.everyone).toBe(6);
      expect(r.matching).toBe(6);
      const manager = r.users.find((x) => x.name === "Manu Manager")!;
      expect(manager).toMatchObject({ appUserId: u.manager, email: "manu@erp.test", erpRoles: ["Manager"], erpRoleAllowsDesk: true, otherOrganisations: [], switchedOffHere: false });
      // A sign-in that belongs to another organisation can be added too (a person may belong to several): it says so.
      expect(r.users.find((x) => x.name === "Bala Admin")).toMatchObject({ erpRoles: ["Payment Desk"], otherOrganisations: ["Beta Trust"] });
      expect(r.everyoneElsewhere).toBe(1);
      // Already an active member of THIS organisation: not offered; but still offered for the other one.
      expect(r.users.map((x) => x.name)).not.toContain("Asha Admin");
      expect((await listEnrollableErpUsers(db, B.id)).users.map((x) => x.name)).toEqual(["Asha Admin", "Manu Manager", "Omkar Operator", "Plato Platform", "Sana Sales", "Vina Viewer"]);
    });

    it("search by name or email ignores case, treats % and _ literally, and limits what is shown while still counting", async () => {
      expect((await listEnrollableErpUsers(db, A.id, { q: "MANAGER" })).users.map((x) => x.name)).toEqual(["Manu Manager"]);
      expect((await listEnrollableErpUsers(db, A.id, { q: "vina@erp" })).users.map((x) => x.name)).toEqual(["Vina Viewer"]);
      expect((await listEnrollableErpUsers(db, A.id, { q: "  sana " })).users.map((x) => x.name)).toEqual(["Sana Sales"]);
      expect((await listEnrollableErpUsers(db, A.id, { q: "%" })).matching).toBe(0);
      expect((await listEnrollableErpUsers(db, A.id, { q: "_" })).matching).toBe(0);
      const two = await listEnrollableErpUsers(db, A.id, { limit: 2 });
      expect(two.users).toHaveLength(2);
      expect(two.matching).toBe(6);
      expect(two.everyone).toBe(6);
    });

    it("lists demo accounts only on the demo site", async () => {
      process.env.DEMO_MODE = "true";
      try {
        expect((await listEnrollableErpUsers(db, A.id)).users.map((x) => x.name)).toContain("Dina Demo");
      } finally {
        delete process.env.DEMO_MODE;
      }
      expect((await listEnrollableErpUsers(db, A.id)).users.map((x) => x.name)).not.toContain("Dina Demo");
    });

    it("offers only the plain roles of THIS organisation, starting with Employee", async () => {
      const c = await enrolRoleChoices(db, A.id);
      expect(c.roles.map((r) => r.key).sort()).toEqual(["EMPLOYEE", "FINANCE_ALL", "FINANCE_CASH", "FINANCE_NEFT", "ORG_ADMIN"]);
      expect(c.defaultRoleId).toBe(rolesA.EMPLOYEE);
      expect(c.roles.every((r) => Object.values(rolesA).includes(r.id))).toBe(true); // none of B's
      expect(c.roles.some((r) => r.key === "AUTHORITY" || r.key === "BRANCH" || r.key === "DEPARTMENT")).toBe(false);
    });
  });

  // -------------------------------------------------------------------------------------------
  describe("enrolling", () => {
    it("adds several people with the chosen role, never touching their ERP roles, team-member row or password, and writes the audit rows", async () => {
      const before = await erpState([u.manager, u.viewer]);
      const r = await enrolErpUsers(db, A.id, { appUserIds: [u.manager, u.viewer], roleId: rolesA.EMPLOYEE }, actor());
      expect(r).toMatchObject({ enrolled: 2, reactivated: 0, skipped: [], role: { id: rolesA.EMPLOYEE, name: "Employee" }, alsoInOtherOrganisations: 0 });
      expect(r.enrolledNames.sort()).toEqual(["Manu Manager", "Vina Viewer"]);
      for (const id of [u.manager, u.viewer]) {
        const m = await memberOf(A.id, id);
        expect(m).toMatchObject({ isActive: true, employeeId: null, authorityId: null });
        expect(await roleKeysOf(m.id)).toEqual(["EMPLOYEE"]);
      }
      expect(await erpState([u.manager, u.viewer])).toEqual(before); // ERP roles, team members, auth users and passwords unchanged

      const each = await auditOf(A.id, "ERP_USER_ENROLLED");
      expect(each.map((x) => (x.details as { person: string }).person).sort()).toEqual(["Manu Manager", "Vina Viewer"]);
      expect(each.every((x) => x.actor === "Plato Platform" && x.actorUserId === platformUser && (x.details as { role: string }).role === "Employee")).toBe(true);
      const summary = await auditOf(A.id, "ERP_USERS_ENROLLED");
      expect(summary).toHaveLength(1);
      expect(summary[0].details).toMatchObject({ mode: "selected", role: "Employee", enrolled: 2, skipped: 0 });
      expect(JSON.stringify([...each, ...summary])).not.toContain("@"); // no emails or passwords in the log
      // Nothing for the other organisation.
      expect(await auditOf(B.id, "ERP_USER_ENROLLED")).toHaveLength(0);
      expect(await memberOf(B.id, u.manager)).toBeUndefined();
      // They no longer appear in A's list, and still do in B's.
      expect((await listEnrollableErpUsers(db, A.id)).users.map((x) => x.appUserId)).not.toContain(u.manager);
      expect((await listEnrollableErpUsers(db, B.id)).users.map((x) => x.appUserId)).toContain(u.manager);
    });

    it("an active member is skipped and keeps their roles; a one-person add writes no summary row", async () => {
      const m = await memberOf(A.id, u.manager);
      await db.delete(pa.paMemberRoles).where(eq(pa.paMemberRoles.memberId, m.id));
      await db.insert(pa.paMemberRoles).values({ orgId: A.id, memberId: m.id, roleId: rolesA.FINANCE_ALL });
      const summariesBefore = (await auditOf(A.id, "ERP_USERS_ENROLLED")).length;
      const r = await enrolErpUsers(db, A.id, { appUserIds: [u.manager, u.sales], roleId: rolesA.EMPLOYEE }, actor());
      expect(r).toMatchObject({ enrolled: 1, enrolledNames: ["Sana Sales"], skipped: [{ name: "Manu Manager", reason: ALREADY_MEMBER }] });
      expect(await roleKeysOf(m.id)).toEqual(["FINANCE_ALL"]); // not overwritten
      expect(await roleKeysOf((await memberOf(A.id, u.sales)).id)).toEqual(["EMPLOYEE"]);
      expect((await auditOf(A.id, "ERP_USERS_ENROLLED")).length).toBe(summariesBefore);
      expect((await auditOf(A.id, "ERP_USER_ENROLLED")).filter((x) => (x.details as { person: string }).person === "Manu Manager")).toHaveLength(1); // only the first time
      // Repeating the same request changes nothing at all.
      const again = await enrolErpUsers(db, A.id, { appUserIds: [u.manager, u.sales], roleId: rolesA.EMPLOYEE }, actor());
      expect(again.enrolled).toBe(0);
      expect(again.skipped.map((x) => x.reason)).toEqual([ALREADY_MEMBER, ALREADY_MEMBER]);
    });

    it("a switched-off membership is switched back on with the chosen role, keeping the staff-roster link", async () => {
      const [emp] = await db.insert(pa.paEmployees).values({ orgId: A.id, fullName: "Manu Roster" }).returning();
      const m = await memberOf(A.id, u.manager);
      await db.update(pa.paOrgMembers).set({ isActive: false, employeeId: emp.id }).where(eq(pa.paOrgMembers.id, m.id));
      const listed = (await listEnrollableErpUsers(db, A.id)).users.find((x) => x.appUserId === u.manager)!;
      expect(listed.switchedOffHere).toBe(true);
      const before = await erpState([u.manager]);
      const r = await enrolErpUsers(db, A.id, { appUserIds: [u.manager], roleId: rolesA.EMPLOYEE }, actor());
      expect(r).toMatchObject({ enrolled: 1, reactivated: 1, skipped: [] });
      const after = await memberOf(A.id, u.manager);
      expect(after).toMatchObject({ id: m.id, isActive: true, employeeId: emp.id });
      expect(await roleKeysOf(m.id)).toEqual(["EMPLOYEE"]); // the role chosen now, not the old one
      expect(await erpState([u.manager])).toEqual(before);
      const last = (await auditOf(A.id, "ERP_USER_ENROLLED")).filter((x) => (x.details as { person: string }).person === "Manu Manager").at(-1)!;
      expect(last.details).toMatchObject({ switchedBackOn: true, replacedRoles: ["Finance Admin (all)"] });
    });

    it("'everyone' adds each person who is not yet an active member, refuses when the number has changed, and is harmless to repeat", async () => {
      const d = await newOrg("Delta");
      const shown = (await listEnrollableErpUsers(db, d.org.id)).everyone;
      expect(shown).toBeGreaterThan(6);
      const before = await erpState([u.manager, u.viewer, u.sales, u.operator, platformUser]);
      await expect(enrolErpUsers(db, d.org.id, { appUserIds: "ALL", roleId: d.roles.EMPLOYEE, expectedCount: shown + 1 }, actor())).rejects.toThrow(/list has changed/);
      expect((await members(d.org.id)).length).toBe(1); // nothing was added by the refused request
      const r = await enrolErpUsers(db, d.org.id, { appUserIds: "ALL", roleId: d.roles.EMPLOYEE, expectedCount: shown }, actor());
      expect(r).toMatchObject({ enrolled: shown, reactivated: 0, skipped: [] });
      expect(r.alsoInOtherOrganisations).toBeGreaterThan(0); // Alpha's and Beta's people keep those memberships
      expect((await members(d.org.id)).length).toBe(1 + shown);
      expect(await erpState([u.manager, u.viewer, u.sales, u.operator, platformUser])).toEqual(before);
      // Excluded accounts never came in.
      const names = (await listPlatformMembers(db, d.org.id)).members.map((x) => x.name);
      for (const bad of ["Dev Deactivated", "Nora NoSignIn", "Dina Demo", "Nameless Person"]) expect(names).not.toContain(bad);
      expect(names).toEqual(expect.arrayContaining(["Manu Manager", "Vina Viewer", "Sana Sales", "Omkar Operator", "Plato Platform", "Asha Admin", "Bala Admin", "Delta Admin"]));
      // Their other memberships are untouched.
      expect(await roleKeysOf((await memberOf(A.id, u.viewer)).id)).toEqual(["EMPLOYEE"]);
      expect((await memberOf(B.id, u.viewer)) === undefined).toBe(true);

      const summary = await auditOf(d.org.id, "ERP_USERS_ENROLLED");
      expect(summary).toHaveLength(1);
      expect(summary[0].details).toMatchObject({ mode: "everyone", role: "Employee", enrolled: shown });
      expect(await auditOf(d.org.id, "ERP_USER_ENROLLED")).toHaveLength(shown);

      const again = await enrolErpUsers(db, d.org.id, { appUserIds: "ALL", roleId: d.roles.EMPLOYEE, expectedCount: 0 }, actor());
      expect(again).toMatchObject({ enrolled: 0, skipped: [] });
      expect(await auditOf(d.org.id, "ERP_USERS_ENROLLED")).toHaveLength(1); // nothing new to log
    });

    it("the Organisation Administrator role can be given, and the last-administrator rules still apply to those people", async () => {
      const e = await newOrg("Echo");
      const r = await enrolErpUsers(db, e.org.id, { appUserIds: [u.sales], roleId: e.roles.ORG_ADMIN }, actor());
      expect(r.enrolled).toBe(1);
      const sales = await memberOf(e.org.id, u.sales);
      expect(await roleKeysOf(sales.id)).toEqual(["ORG_ADMIN"]);
      expect(await activeAdminMemberIds(db, e.org.id)).toHaveLength(2);
      await setOrgMemberActive(db, e.org.id, e.adminMember, false, null); // allowed: another administrator is left
      await expect(setOrgMemberActive(db, e.org.id, sales.id, false, null)).rejects.toThrow(/at least one active Organisation Administrator/);
      // Switched off as an administrator, then enrolled again with a plain role: no administrator is lost by enrolling.
      await setOrgMemberActive(db, e.org.id, e.adminMember, true, null);
      const again = await enrolErpUsers(db, e.org.id, { appUserIds: [u.viewer], roleId: e.roles.EMPLOYEE }, actor());
      expect(again.enrolled).toBe(1);
      expect(await activeAdminMemberIds(db, e.org.id)).toHaveLength(2);
    });

    it("roles that need more than a role name are refused in plain words; a role of another organisation or a made-up one is refused; bad input is refused", async () => {
      const count = (await members(A.id)).length;
      await expect(enrolErpUsers(db, A.id, { appUserIds: [u.operator], roleId: rolesA.AUTHORITY }, actor())).rejects.toThrow(/Recommending Authority.*under People/);
      await expect(enrolErpUsers(db, A.id, { appUserIds: [u.operator], roleId: rolesA.BRANCH }, actor())).rejects.toThrow(/limited to one branch/);
      await expect(enrolErpUsers(db, A.id, { appUserIds: [u.operator], roleId: rolesA.DEPARTMENT }, actor())).rejects.toThrow(/limited to one department/);
      await expect(enrolErpUsers(db, A.id, { appUserIds: [u.operator], roleId: rolesB.EMPLOYEE }, actor())).rejects.toThrow(/role you chose could not be found/);
      await expect(enrolErpUsers(db, A.id, { appUserIds: [u.operator], roleId: "00000000-0000-4000-8000-000000000000" }, actor())).rejects.toThrow(/could not be found/);
      await expect(enrolErpUsers(db, A.id, { appUserIds: [u.operator], roleId: "not-an-id" }, actor())).rejects.toThrow(/could not be found/);
      await expect(enrolErpUsers(db, A.id, { appUserIds: [], roleId: rolesA.EMPLOYEE }, actor())).rejects.toThrow(/at least one person/);
      await expect(enrolErpUsers(db, A.id, { appUserIds: Array.from({ length: 501 }, () => u.operator), roleId: rolesA.EMPLOYEE }, actor())).rejects.toThrow(/at most 500/);
      await expect(enrolErpUsers(db, "00000000-0000-4000-8000-000000000000", { appUserIds: [u.operator], roleId: rolesA.EMPLOYEE }, actor())).rejects.toThrow(/organisation could not be found/);
      await expect(enrolErpUsers(db, "nope", { appUserIds: [u.operator], roleId: rolesA.EMPLOYEE }, actor())).rejects.toThrow(/organisation could not be found/);
      expect((await members(A.id)).length).toBe(count);
      expect(await memberOf(A.id, u.operator)).toBeUndefined();
    });

    it("people who can't be added are skipped with a reason and nothing is written for them", async () => {
      const count = (await members(A.id)).length;
      const logged = (await auditOf(A.id)).length;
      const r = await enrolErpUsers(
        db,
        A.id,
        { appUserIds: [u.deactivated, u.noSignIn, u.demo, u.nameOnly, "00000000-0000-4000-8000-000000000000", "not-a-uuid", u.operator], roleId: rolesA.EMPLOYEE },
        actor(),
      );
      expect(r.enrolledNames).toEqual(["Omkar Operator"]);
      expect(r.skipped).toEqual([
        { name: "Dev Deactivated", reason: NO_ERP_SIGN_IN },
        { name: "Nora NoSignIn", reason: NO_ERP_SIGN_IN },
        { name: "Dina Demo", reason: NO_ERP_SIGN_IN },
        { name: "Nameless Person", reason: NO_ERP_SIGN_IN },
        { name: "Someone", reason: NOT_FOUND_PERSON },
        { name: "Someone", reason: NOT_FOUND_PERSON },
      ]);
      expect((await members(A.id)).length).toBe(count + 1);
      expect((await auditOf(A.id)).length).toBe(logged + 1); // one row for the one person added
      for (const bad of [u.deactivated, u.noSignIn, u.demo, u.nameOnly]) expect(await memberOf(A.id, bad)).toBeUndefined();
      // The operator is now in A: put them back so the later tests start clean.
      await db.delete(pa.paMemberRoles).where(eq(pa.paMemberRoles.memberId, (await memberOf(A.id, u.operator)).id));
      await db.delete(pa.paOrgMembers).where(eq(pa.paOrgMembers.id, (await memberOf(A.id, u.operator)).id));
    });
  });

  // -------------------------------------------------------------------------------------------
  describe("what an enrolled person sees", () => {
    // People made for these tests only, so the earlier "everyone" enrolments don't colour them.
    const w: Record<"manager" | "viewer" | "operator", string> = {} as never;

    it("lands in THEIR organisation, with that organisation's request types, and nothing of another", async () => {
      w.manager = await makeErpUser("Mira Manager", "mira@erp.test", ["Manager"]);
      w.viewer = await makeErpUser("Wanda Viewer", "wanda@erp.test", ["Viewer"]);
      w.operator = await makeErpUser("Olga Operator", "olga@erp.test", ["Operator"]);

      // Before: nobody belongs anywhere, so there is no organisation to show.
      for (const who of [w.manager, w.viewer, w.operator]) {
        current = await asPerson(who);
        expect(await getDeskHome()).toMatchObject({ org: null, types: [], canSubmit: false, platform: false });
      }

      // A Manager enrolled in Alpha only.
      await enrolErpUsers(db, A.id, { appUserIds: [w.manager], roleId: rolesA.EMPLOYEE }, actor());
      current = await asPerson(w.manager);
      const alpha = await getDeskHome();
      expect(alpha.org).toEqual({ id: A.id, name: "Alpha Chamber" });
      expect(alpha.types.map((t) => t.label)).toContain("Alpha Advice");
      expect(JSON.stringify(alpha)).not.toMatch(/Beta/);
      expect(alpha.canSubmit).toBe(true); // Employee role: submit.create

      // A Viewer enrolled in Beta only.
      await enrolErpUsers(db, B.id, { appUserIds: [w.viewer], roleId: rolesB.EMPLOYEE }, actor());
      current = await asPerson(w.viewer);
      const beta = await getDeskHome();
      expect(beta.org).toEqual({ id: B.id, name: "Beta Trust" });
      expect(beta.types.map((t) => t.label)).toContain("Beta Advice");
      expect(JSON.stringify(beta)).not.toMatch(/Alpha/);

      // An Operator in both chooses with the organisation switcher; otherwise the first by name.
      await enrolErpUsers(db, A.id, { appUserIds: [w.operator], roleId: rolesA.EMPLOYEE }, actor());
      await enrolErpUsers(db, B.id, { appUserIds: [w.operator], roleId: rolesB.EMPLOYEE }, actor());
      current = await asPerson(w.operator);
      orgCookie = undefined;
      expect((await getDeskHome()).org?.id).toBe(A.id);
      orgCookie = B.id;
      const chosen = await getDeskHome();
      expect(chosen.org?.id).toBe(B.id);
      expect(JSON.stringify(chosen)).not.toMatch(/Alpha/);
      orgCookie = "00000000-0000-4000-8000-000000000000"; // an organisation they don't belong to
      expect((await getDeskHome()).org?.id).toBe(A.id);
      orgCookie = undefined;
    });

    it("an enrolled person has only what the role gives: no back office, no platform screens", async () => {
      for (const who of [w.manager, w.viewer, w.operator]) {
        current = await asPerson(who);
        await refused(adminData.getAdminHub());
        await refused(adminData.getMembersPage({}));
        await refused(adminData.getRolesPage());
        await refused(platformData.getPlatformHome());
        await refused(platformData.getPlatformEnrolment(A.id));
      }
    });

    it("an enrolled person whose ERP role lacks the Payment Desk door is shut out until 'every ERP role' is given it", async () => {
      await db.delete(s.rolePermissions).where(and(eq(s.rolePermissions.roleId, erp.Viewer), eq(s.rolePermissions.permission, "payadv.access")));
      current = await asPerson(w.viewer);
      await refused(getDeskHome());
      // The picker warns about it.
      const listed = (await listEnrollableErpUsers(db, A.id)).users.find((x) => x.appUserId === w.viewer)!;
      expect(listed.erpRoleAllowsDesk).toBe(false);
      await ensureAllRolesPaymentDeskAccess(db);
      current = await asPerson(w.viewer);
      expect((await getDeskHome()).org?.id).toBe(B.id);
    });
  });

  // -------------------------------------------------------------------------------------------
  describe("members of an organisation (platform view)", () => {
    it("lists each organisation's own members with their ERP roles and organisation roles, never the other's", async () => {
      const a = await listPlatformMembers(db, A.id);
      const b = await listPlatformMembers(db, B.id);
      expect(a.members.map((x) => x.name)).toContain("Manu Manager");
      expect(a.members.find((x) => x.name === "Manu Manager")).toMatchObject({ erpRoles: ["Manager"], orgRoles: ["Employee"], isActive: true });
      expect(a.members.find((x) => x.name === "Asha Admin")).toMatchObject({ erpRoles: ["Payment Desk"], orgRoles: ["Organisation Administrator"] });
      expect(a.members.map((x) => x.name)).not.toContain("Bala Admin");
      expect(b.members.map((x) => x.name)).not.toContain("Asha Admin");
      expect(b.members.map((x) => x.name)).toEqual(expect.arrayContaining(["Bala Admin", "Wanda Viewer", "Olga Operator"]));
      expect(b.members.map((x) => x.name)).not.toContain("Mira Manager"); // Alpha only
      expect(a.total).toBe((await members(A.id)).length);
      expect((await listPlatformMembers(db, A.id, 2)).members).toHaveLength(2); // the limit applies, the total stays
      expect((await listPlatformMembers(db, A.id, 2)).total).toBe(a.total);
    });
  });

  // -------------------------------------------------------------------------------------------
  describe("who may do this", () => {
    it("the platform administrator can: the page data, the picker, and both actions", async () => {
      current = await asPerson(platformUser);
      const home = await platformData.getPlatformHome();
      expect(home.orgs.length).toBeGreaterThanOrEqual(2);
      const page = (await platformData.getPlatformEnrolment(B.id, { q: "manu" }))!;
      expect(page).toMatchObject({ orgId: B.id, orgName: "Beta Trust", q: "manu", defaultRoleId: rolesB.EMPLOYEE });
      expect(page.picker.users.map((x) => x.name)).toEqual(["Manu Manager"]);
      expect(page.members.map((x) => x.name)).toContain("Bala Admin");
      expect(await platformData.getPlatformEnrolment("not-a-uuid")).toBeNull();
      expect(await platformData.getPlatformEnrolment("00000000-0000-4000-8000-000000000000")).toBeNull();

      const r = await okOf(platformActions.enrolErpUsersAction(B.id, [u.manager, u.sales], rolesB.EMPLOYEE));
      expect(r.data).toMatchObject({ enrolled: 2, skipped: [] });
      expect(await roleKeysOf((await memberOf(B.id, u.manager)).id)).toEqual(["EMPLOYEE"]);
      const g = await okOf(platformActions.enrolEveryErpUserAction(B.id, rolesB.EMPLOYEE, (await listEnrollableErpUsers(db, B.id)).everyone));
      expect(g.data.skipped).toEqual([]);
      expect((await listEnrollableErpUsers(db, B.id)).everyone).toBe(0);
      expect((await auditOf(B.id, "ERP_USERS_ENROLLED")).length).toBe(2);
      // Bad input through the action is refused in plain words.
      await failed(platformActions.enrolErpUsersAction(B.id, [], rolesB.EMPLOYEE), /at least one person/);
      await failed(platformActions.enrolErpUsersAction(B.id, ["nope"], rolesB.EMPLOYEE), /could not be found/);
      await failed(platformActions.enrolErpUsersAction("nope", [u.manager], rolesB.EMPLOYEE), /could not be found/);
      await failed(platformActions.enrolErpUsersAction(B.id, [u.manager], rolesA.EMPLOYEE), /could not be found/); // A's role for B
      await failed(platformActions.enrolErpUsersAction(B.id, [u.manager], rolesB.AUTHORITY), /Recommending Authority/);
      await failed(platformActions.enrolEveryErpUserAction(B.id, rolesB.EMPLOYEE, 5), /list has changed/);
    });

    it("an organisation's own administrator can't see the ERP sign-ins or add anyone: every new loader and action is refused", async () => {
      const x = await newOrg("Xi");
      const before = (await members(A.id)).length;
      for (const who of [adminA, x.adminMember]) {
        await asMember(who);
        await refused(platformData.getPlatformEnrolment(A.id));
        await refused(platformData.getPlatformEnrolment(x.org.id));
        await refused(platformData.getPlatformHome());
        await failed(platformActions.enrolErpUsersAction(A.id, [u.sales], rolesA.EMPLOYEE), /permission/);
        await failed(platformActions.enrolErpUsersAction(x.org.id, [u.sales], x.roles.EMPLOYEE), /permission/);
        await failed(platformActions.enrolEveryErpUserAction(x.org.id, x.roles.EMPLOYEE, 3), /permission/);
        await failed(platformActions.ensureAllRolesPaymentDeskAccessAction(), /permission/);
      }
      expect((await members(A.id)).length).toBe(before);
      expect(await memberOf(x.org.id, u.sales)).toBeUndefined();
    });

    it("nothing in an organisation administrator's own pages lists ERP sign-ins who are not in their organisation", async () => {
      const x = await newOrg("Yankee");
      await asMember(x.adminMember);
      const page = JSON.stringify(await adminData.getMembersPage({}));
      const form = JSON.stringify(await adminData.getMemberFormPage());
      const searched = await adminData.getMembersPage({ q: "erp.test" });
      for (const text of [page, form]) {
        expect(text).not.toMatch(/erp\.test|Manu Manager|Vina Viewer|Sana Sales|Omkar|Plato/);
      }
      expect(searched.members).toEqual([]);
      expect((await adminData.getMembersPage({})).members.map((m) => m.name)).toEqual(["Yankee Admin"]);
    });

    it("a Manager, a Viewer or a person with only submit rights is refused too (no platform permission)", async () => {
      const before = (await members(A.id)).length;
      for (const who of [u.manager, u.viewer, u.sales]) {
        current = await asPerson(who);
        await refused(platformData.getPlatformEnrolment(A.id));
        await failed(platformActions.enrolErpUsersAction(A.id, [u.operator], rolesA.EMPLOYEE), /permission/);
        await failed(platformActions.enrolEveryErpUserAction(A.id, rolesA.EMPLOYEE, 1), /permission/);
      }
      current = null;
      await refused(platformData.getPlatformEnrolment(A.id));
      await failed(platformActions.enrolErpUsersAction(A.id, [u.operator], rolesA.EMPLOYEE), /sign/i);
      expect((await members(A.id)).length).toBe(before);
    });
  });

  // -------------------------------------------------------------------------------------------
  describe("giving every ERP role the Payment Desk door", () => {
    it("adds payadv.access to every ERP role that lacks it; only Admin also gets the platform permission; repeating changes nothing", async () => {
      const [custom] = await db.insert(s.roles).values({ name: "Auditor X", description: "", isSystem: false }).returning();
      await db.insert(s.rolePermissions).values({ roleId: custom.id, permission: "customers.view" });
      const permOf = async (roleId: number) => (await db.select({ p: s.rolePermissions.permission }).from(s.rolePermissions).where(eq(s.rolePermissions.roleId, roleId))).map((r) => r.p).sort();
      const managerBefore = (await permOf(erp.Manager)).filter((p) => p !== "payadv.access");
      await db.delete(s.rolePermissions).where(and(inArray(s.rolePermissions.roleId, [erp.Manager, erp.Viewer, erp.Sales, erp.Store]), eq(s.rolePermissions.permission, "payadv.access")));
      await db.delete(s.rolePermissions).where(and(eq(s.rolePermissions.roleId, erp.Admin), eq(s.rolePermissions.permission, "payadv.platform")));

      expect((await rolesLackingPaymentDeskAccess(db)).sort()).toEqual(["Auditor X", "Manager", "Sales", "Store", "Viewer"]);
      const r = await ensureAllRolesPaymentDeskAccess(db);
      expect([...r.rolesChanged].sort()).toEqual(["Admin", "Auditor X", "Manager", "Sales", "Store", "Viewer"]);
      expect(await rolesLackingPaymentDeskAccess(db)).toEqual([]);
      for (const id of [erp.Manager, erp.Viewer, erp.Sales, erp.Store, custom.id]) expect(await permOf(id)).toContain("payadv.access");
      // Their other permissions are unchanged.
      expect((await permOf(erp.Manager)).filter((p) => p !== "payadv.access")).toEqual(managerBefore);
      expect(await permOf(custom.id)).toEqual(["customers.view", "payadv.access"]);
      // Platform is for Admin only.
      const withPlatform = await db.select({ name: s.roles.name }).from(s.rolePermissions).innerJoin(s.roles, eq(s.roles.id, s.rolePermissions.roleId)).where(eq(s.rolePermissions.permission, "payadv.platform"));
      expect(withPlatform.map((x) => x.name)).toEqual(["Admin"]);

      expect((await ensureAllRolesPaymentDeskAccess(db)).rolesChanged).toEqual([]);
    });

    it("through the action: the platform administrator can, the home page stops offering it, an organisation administrator can't", async () => {
      await db.delete(s.rolePermissions).where(and(eq(s.rolePermissions.roleId, erp.Planner), eq(s.rolePermissions.permission, "payadv.access")));
      await asMember(adminA);
      await failed(platformActions.ensureAllRolesPaymentDeskAccessAction(), /permission/);
      expect(await rolesLackingPaymentDeskAccess(db)).toEqual(["Planner"]); // the refused call changed nothing

      current = await asPerson(platformUser);
      expect((await platformData.getPlatformHome()).rolesLackingAccess).toEqual(["Planner"]);
      const r = await okOf(platformActions.ensureAllRolesPaymentDeskAccessAction());
      expect(r.data.rolesChanged).toEqual(["Planner"]);
      expect((await platformData.getPlatformHome()).rolesLackingAccess).toEqual([]);
      expect((await okOf(platformActions.ensureAllRolesPaymentDeskAccessAction())).data.rolesChanged).toEqual([]);
    });
  });
});
