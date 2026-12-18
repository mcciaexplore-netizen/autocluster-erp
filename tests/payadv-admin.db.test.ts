/**
 * Payment Desk back office (platform + organisation administration), end to end against a real
 * database. The signed-in person is switched with `current` (the same way tests/users-admin.db.test.ts
 * does it), and the REAL access layer (lib/payadv/context.ts) decides what they may do, so these
 * tests exercise the loaders and server actions as the browser would:
 *  - an organisation can never read or change another organisation's members, roles, lists, documents or settings by passing its ids;
 *  - an organisation administrator can't use the platform pages, and a person with only submit rights can't open any back-office page or action;
 *  - a role can't be given to a person from another organisation;
 *  - sign-ins made here carry only the ERP1 role "Payment Desk";
 *  - the last Organisation Administrator can't be removed; a role in use can't be deleted.
 */
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { addOption, listOptions, saveDocumentRules, saveOrgProfile, saveOrgSettings, saveRequestTypes, setOptionActive, updateOption, reorderOptions, writeAudit } from "@/db/payadv/config-writer";
import { activeAdminMemberIds, createOrgMember, getOrgMember, listOrgMembers, resetOrgMemberPassword, setOrgMemberActive, signInOwnedBy, updateOrgMember } from "@/db/payadv/members-writer";
import { attachMember } from "@/db/payadv/org-writer";
import { addOrganizationAdmin, adminPlatformAccessMissing, createOrganizationWithAdmin, ensureAdminPlatformAccess, getOrganizationSummary, listOrganizations, setOrganizationActive } from "@/db/payadv/platform-writer";
import { copyOrgRole, deleteOrgRole, getOrgRole, listOrgRoles, saveOrgRole } from "@/db/payadv/roles-writer";
import { ensureDefaultRoles, setUserRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import * as pa from "@/db/schema-payadv";
import { createSignInUser } from "@/db/user-writer";
import { readAccess } from "@/lib/auth/access";
import { createAuth } from "@/lib/auth/better-auth";
import type { CurrentUser } from "@/lib/auth/current-user";
import { readOrgSettings } from "@/lib/payadv/org-settings";
import { ALL_PA_PERMISSIONS } from "@/lib/payadv/permissions";

let current: CurrentUser | null = null;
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
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const skip = !!process.env.SKIP_DB_TESTS;
const { db } = await import("@/db");
const auth = createAuth(db);
const adminData = await import("@/lib/payadv/data/admin");
const platformData = await import("@/lib/payadv/data/platform");
const membersActions = await import("@/lib/payadv/actions/members");
const rolesActions = await import("@/lib/payadv/actions/roles");
const configActions = await import("@/lib/payadv/actions/config");
const orgActions = await import("@/lib/payadv/actions/organisation");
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

/** A page loader or action must be refused: forbidden (403) or sent to sign in. */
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
const countUsers = async () => (await db.select({ n: sql<number>`count(*)::int` }).from(s.appUsers))[0].n;

describe.skipIf(skip)("Payment Desk back office (database)", () => {
  afterAll(async () => {
    current = null;
    await (db as unknown as { $client: { end: () => Promise<void> } }).$client.end();
  });

  let A: pa.PaOrganization;
  let B: pa.PaOrganization;
  let rolesA: Record<string, string>;
  let rolesB: Record<string, string>;
  let adminA: string; // member ids
  let adminB: string;
  let empA: string;
  let empB: string;
  let platformUser: string; // app user id of the platform person (ERP Admin)
  let erp: Record<string, number>;
  const branch = { A: "Pune", B: "Mumbai" };

  beforeAll(async () => {
    erp = await ensureDefaultRoles(db);
    const a = await createOrganizationWithAdmin(db, auth, { name: "Alpha Chamber", code: "ALPHA", address: "Pune" }, { name: "Asha Admin", email: "asha@alpha.test" }, pw);
    const b = await createOrganizationWithAdmin(db, auth, { name: "Beta Trust", code: "beta" }, { name: "Bala Admin", email: "bala@beta.test" }, pw);
    A = a.org;
    B = b.org;
    adminA = a.admin.memberId;
    adminB = b.admin.memberId;
    rolesA = await rolesOf(A.id);
    rolesB = await rolesOf(B.id);
    for (const [org, br, dept] of [[A, branch.A, "Accounts"], [B, branch.B, "Sales"]] as const) {
      await db.insert(pa.paBranches).values({ orgId: org.id, name: br });
      await db.insert(pa.paDepartments).values({ orgId: org.id, name: dept });
    }
    const [authA] = await db.insert(pa.paAuthorities).values({ orgId: A.id, name: "Dr Rao" }).returning();
    await db.insert(pa.paAuthorities).values({ orgId: B.id, name: "Mr Shah" });
    await db.insert(pa.paEmployees).values([{ orgId: A.id, fullName: "Ravi Roster" }, { orgId: B.id, fullName: "Rita Roster" }]);
    void authA;
    empA = (await createOrgMember(db, auth, A.id, { name: "Esha Employee", email: "esha@alpha.test", roleIds: [rolesA.EMPLOYEE] }, pw)).memberId;
    empB = (await createOrgMember(db, auth, B.id, { name: "Eknath Employee", email: "eknath@beta.test", roleIds: [rolesB.EMPLOYEE] }, pw)).memberId;
    // The platform person: an ERP user with the ERP1 Admin role (no organisation).
    await ensureAdminPlatformAccess(db);
    const u = await createSignInUser(db, auth, { name: "Plato Platform", email: "plato@erp.test", password: pw() });
    await setUserRoles(db, u.id, [erp.Admin]);
    platformUser = u.id;
  }, 120_000);

  // -------------------------------------------------------------------------------------------
  describe("platform", () => {
    it("creates an organisation and its first administrator in one step; the sign-in carries only the Payment Desk role", async () => {
      expect(A).toMatchObject({ name: "Alpha Chamber", code: "ALPHA", isActive: true });
      expect(B.code).toBe("BETA");
      const [member] = await db.select().from(pa.paOrgMembers).where(eq(pa.paOrgMembers.id, adminA));
      expect(member.orgId).toBe(A.id);
      const held = await db.select({ key: pa.paRoles.key }).from(pa.paMemberRoles).innerJoin(pa.paRoles, eq(pa.paRoles.id, pa.paMemberRoles.roleId)).where(eq(pa.paMemberRoles.memberId, adminA));
      expect(held).toEqual([{ key: "ORG_ADMIN" }]);
      const erpRoles = await db.select({ name: s.roles.name, perm: s.rolePermissions.permission }).from(s.userRoles).innerJoin(s.roles, eq(s.roles.id, s.userRoles.roleId)).leftJoin(s.rolePermissions, eq(s.rolePermissions.roleId, s.roles.id)).where(eq(s.userRoles.userId, member.appUserId));
      expect(erpRoles).toEqual([{ name: "Payment Desk", perm: "payadv.access" }]);
    });

    it("the first administrator can sign in with the temporary password, and must change it", async () => {
      const made = await createOrganizationWithAdmin(db, auth, { name: "Gamma Guild", code: "GAMMA" }, { name: "Gita Admin", email: "gita@gamma.test", mobile: "+91 98220 12345" }, () => "gamma temporary password 1");
      expect(made.admin.tempPassword).toBe("gamma temporary password 1");
      const session = await auth.api.signInEmail({ body: { email: "gita@gamma.test", password: "gamma temporary password 1" } });
      expect(session.user.email).toBe("gita@gamma.test");
      const [u] = await db.select().from(s.appUsers).where(eq(s.appUsers.email, "gita@gamma.test"));
      expect(u).toMatchObject({ mustChangePassword: true, mobile: "9822012345" });
    });

    it("checks everything before writing: a clash on the administrator's email or the code leaves nothing behind", async () => {
      const orgs = (await db.select().from(pa.paOrganizations)).length;
      const users = await countUsers();
      await expect(createOrganizationWithAdmin(db, auth, { name: "Delta", code: "DELTA" }, { name: "Dev", email: "ASHA@alpha.test" }, pw)).rejects.toThrow(/already uses this email/);
      await expect(createOrganizationWithAdmin(db, auth, { name: "Delta", code: "ALPHA" }, { name: "Dev", email: "dev@delta.test" }, pw)).rejects.toThrow(/already used/);
      await expect(createOrganizationWithAdmin(db, auth, { name: "Delta", code: "D" }, { name: "Dev", email: "dev@delta.test" }, pw)).rejects.toThrow(/2 to 12/);
      await expect(createOrganizationWithAdmin(db, auth, { name: "Delta", code: "DELTA" }, { name: "Dev", email: "not-an-email" }, pw)).rejects.toThrow(/email address/);
      expect((await db.select().from(pa.paOrganizations)).length).toBe(orgs);
      expect(await countUsers()).toBe(users);
    });

    it("lists organisations with people counts, shows counts only, adds another administrator, and switches an organisation off and on", async () => {
      const list = await listOrganizations(db);
      expect(list.find((o) => o.id === A.id)).toMatchObject({ name: "Alpha Chamber", code: "ALPHA", isActive: true });
      const sum = (await getOrganizationSummary(db, A.id))!;
      expect(sum.admins.map((x) => x.name)).toEqual(["Asha Admin"]);
      expect(sum.counts).toMatchObject({ requests: 0 });
      expect(JSON.stringify(sum)).not.toMatch(/Bala Admin|Beta Trust/); // nothing of another organisation

      const second = await addOrganizationAdmin(db, auth, A.id, { name: "Anil Admin", email: "anil@alpha.test" }, pw);
      expect(second.tempPassword).toBeTruthy();
      expect((await getOrganizationSummary(db, A.id))!.admins.map((x) => x.name).sort()).toEqual(["Anil Admin", "Asha Admin"]);

      await setOrganizationActive(db, A.id, false);
      await asMember(adminA);
      await refused(adminData.getAdminHub()); // a switched-off organisation is closed to its people
      await setOrganizationActive(db, A.id, true);
      await asMember(adminA);
      expect((await adminData.getAdminHub()).orgName).toBe("Alpha Chamber");
      await expect(setOrganizationActive(db, "00000000-0000-4000-8000-000000000000", false)).rejects.toThrow(/could not be found/);
    });

    it("the Admin role is given access once, only when it lacks it, and repeating changes nothing", async () => {
      expect(await adminPlatformAccessMissing(db)).toEqual([]);
      await db.delete(s.rolePermissions).where(and(eq(s.rolePermissions.roleId, erp.Admin), sql`${s.rolePermissions.permission} in ('payadv.access', 'payadv.platform')`));
      expect((await adminPlatformAccessMissing(db)).sort()).toEqual(["payadv.access", "payadv.platform"]);
      current = await asPerson(platformUser);
      await refused(platformData.getPlatformHome()); // without the grant the platform person is locked out too
      await ensureAdminPlatformAccess(db);
      expect((await ensureAdminPlatformAccess(db)).added).toEqual([]);
      expect(await adminPlatformAccessMissing(db)).toEqual([]);
      current = await asPerson(platformUser);
      expect((await platformData.getPlatformHome()).adminAccessMissing).toEqual([]);
      // Missing only one: only that one is added.
      await db.delete(s.rolePermissions).where(and(eq(s.rolePermissions.roleId, erp.Admin), eq(s.rolePermissions.permission, "payadv.platform")));
      expect((await ensureAdminPlatformAccess(db)).added).toEqual(["payadv.platform"]);
    });

    it("the platform person runs the platform actions; the person without the platform permission cannot", async () => {
      current = await asPerson(platformUser);
      const made = await okOf(platformActions.createOrganizationAction({ org: { name: "Epsilon Society", code: "eps", address: "Nashik" }, admin: { name: "Esther Admin", email: "esther@eps.test" } }));
      expect(made.data).toMatchObject({ orgName: "Epsilon Society", adminName: "Esther Admin", adminEmail: "esther@eps.test" });
      expect(made.data.tempPassword).toMatch(/\w+-\w+-\w+-\w+-\d\d/);
      const orgId = made.data.orgId;
      await okOf(platformActions.updateOrganizationAction(orgId, { name: "Epsilon Society of India", address: "Nashik", email: null }));
      const [org] = await db.select().from(pa.paOrganizations).where(eq(pa.paOrganizations.id, orgId));
      expect(org).toMatchObject({ name: "Epsilon Society of India", code: "EPS" }); // the code never changes
      await okOf(platformActions.setOrganizationActiveAction(orgId, false));
      await okOf(platformActions.setOrganizationActiveAction(orgId, true));
      const more = await okOf(platformActions.addOrganizationAdminAction(orgId, { name: "Ela Admin", email: "ela@eps.test" }));
      const reset = await okOf(platformActions.resetOrganizationAdminPasswordAction(orgId, (await getOrganizationSummary(db, orgId))!.admins.find((a) => a.name === "Esther Admin")!.memberId));
      expect(reset.data.tempPassword).not.toBe(more.data.tempPassword);
      await auth.api.signInEmail({ body: { email: "esther@eps.test", password: reset.data.tempPassword } });
      const audit = await db.select().from(pa.paAuditLog).where(eq(pa.paAuditLog.orgId, orgId));
      expect(audit.map((r) => r.action)).toEqual(expect.arrayContaining(["ORG_CREATED", "ORG_DETAILS_CHANGED", "ORG_SWITCHED_OFF", "ORG_SWITCHED_ON", "ADMIN_ADDED_BY_PLATFORM", "MEMBER_PASSWORD_RESET"]));
      expect(JSON.stringify(audit)).not.toContain(made.data.tempPassword); // a password is never written down
      // A platform administrator can't reset an administrator of an organisation by naming another organisation's member id.
      await failed(platformActions.resetOrganizationAdminPasswordAction(orgId, adminA), /could not be found/);
    });

    it("an organisation administrator can't use the platform pages or actions", async () => {
      await asMember(adminA);
      await refused(platformData.getPlatformHome());
      await refused(platformData.getPlatformNewOrganization());
      await refused(platformData.getPlatformOrganization(B.id));
      await failed(platformActions.createOrganizationAction({ org: { name: "Sneaky", code: "SNEAK" }, admin: { name: "Sneaky Person", email: "sneaky@x.test" } }), /permission/);
      await failed(platformActions.updateOrganizationAction(B.id, { name: "Renamed by A" }), /permission/);
      await failed(platformActions.setOrganizationActiveAction(B.id, false), /permission/);
      await failed(platformActions.addOrganizationAdminAction(B.id, { name: "Intruder", email: "intruder@x.test" }), /permission/);
      await failed(platformActions.resetOrganizationAdminPasswordAction(B.id, adminB), /permission/);
      await failed(platformActions.ensureAdminPlatformAccessAction(), /permission/);
      expect((await db.select().from(pa.paOrganizations).where(eq(pa.paOrganizations.id, B.id)))[0]).toMatchObject({ name: "Beta Trust", isActive: true });
    });
  });

  // -------------------------------------------------------------------------------------------
  describe("organisation settings, request types, documents and lists", () => {
    it("saves the profile (never the code), the logo only as https, and the settings with plain errors", async () => {
      const r = await saveOrgProfile(db, A.id, { name: " Alpha  Chamber of Commerce ", address: "1 Main Road, Pune", email: "office@alpha.test", phone: "020 1234 5678", gstin: "27aaaaa0000a1z5", letterheadTitle: "Alpha Chamber of Commerce & Industry", formNumber: "F-12", logoUrl: "https://cdn.alpha.test/logo.png" });
      expect(r.org).toMatchObject({ name: "Alpha Chamber of Commerce", code: "ALPHA", gstin: "27AAAAA0000A1Z5", formNumber: "F-12", logoUrl: "https://cdn.alpha.test/logo.png" });
      expect(r.changes).toEqual(expect.arrayContaining(["name", "address", "GSTIN", "logo"]));
      await expect(saveOrgProfile(db, A.id, { name: "Alpha", logoUrl: "http://insecure.test/logo.png" })).rejects.toThrow(/https/);
      await expect(saveOrgProfile(db, A.id, { name: "Alpha", logoUrl: "javascript:alert(1)" })).rejects.toThrow(/https/);
      await expect(saveOrgProfile(db, A.id, { name: "Alpha", gstin: "123" })).rejects.toThrow(/GSTIN/);
      await expect(saveOrgProfile(db, A.id, { name: "A" })).rejects.toThrow(/name/);
      const cleared = await saveOrgProfile(db, A.id, { name: "Alpha Chamber of Commerce", logoUrl: "" });
      expect(cleared.org.logoUrl).toBeNull();
      expect((await db.select().from(pa.paOrganizations).where(eq(pa.paOrganizations.id, B.id)))[0].name).toBe("Beta Trust");

      await db.update(pa.paOrganizations).set({ settings: { somethingElse: 7 } }).where(eq(pa.paOrganizations.id, A.id));
      const saved = await saveOrgSettings(db, A.id, { authorityLinkDays: "30", editLinkDays: "7", staleAfterDays: "5", bulkLimit: "25", maxCashVoucherRows: "12", maxReimbursementRows: "22", maxFileMb: "8", refundTotalMb: "20", emailFromName: "Alpha Accounts", msmeCc: "msme@alpha.test" });
      expect(saved.changes).toEqual(expect.arrayContaining(["authorityLinkDays", "bulkLimit", "emailFromName"]));
      const [row] = await db.select().from(pa.paOrganizations).where(eq(pa.paOrganizations.id, A.id));
      expect(readOrgSettings(row.settings)).toMatchObject({ authorityLinkDays: 30, bulkLimit: 25, maxFileMb: 8, emailFromName: "Alpha Accounts", msmeCc: "msme@alpha.test" });
      expect(row.settings).toMatchObject({ somethingElse: 7 }); // keys this screen doesn't know are kept
      await expect(saveOrgSettings(db, A.id, { authorityLinkDays: "0", editLinkDays: "7", staleAfterDays: "5", bulkLimit: "25", maxCashVoucherRows: "12", maxReimbursementRows: "22", maxFileMb: "8", refundTotalMb: "20", emailFromName: "", msmeCc: "" })).rejects.toThrow(/from 1 to 365/);
      expect(readOrgSettings((await db.select().from(pa.paOrganizations).where(eq(pa.paOrganizations.id, A.id)))[0].settings).authorityLinkDays).toBe(30);
      expect(readOrgSettings((await db.select().from(pa.paOrganizations).where(eq(pa.paOrganizations.id, B.id)))[0].settings)).toEqual(readOrgSettings({}));
    });

    it("changes a number prefix for new numbers only, keeps counters, refuses clashes, and never touches another organisation", async () => {
      await db.insert(pa.paSerialCounters).values({ orgId: A.id, financialYear: "2026-27", series: "PAYMENT_ADVICE", lastNumber: 41 });
      const before = await db.select().from(pa.paRequestTypes).where(eq(pa.paRequestTypes.orgId, A.id));
      const edits = before.map((t) => ({ type: t.type, label: t.label, enabled: t.enabled, serialPrefix: t.serialPrefix }));
      const r = await saveRequestTypes(db, A.id, edits.map((e) => (e.type === "PAYMENT_ADVICE" ? { ...e, serialPrefix: "alp/pa", label: "Payment Advice (NEFT)" } : e.type === "REFUND" ? { ...e, enabled: false } : e)));
      expect(r.changes).toHaveLength(2);
      const after = Object.fromEntries((await db.select().from(pa.paRequestTypes).where(eq(pa.paRequestTypes.orgId, A.id))).map((t) => [t.type, t]));
      expect(after.PAYMENT_ADVICE).toMatchObject({ serialPrefix: "ALP/PA", label: "Payment Advice (NEFT)" });
      expect(after.REFUND.enabled).toBe(false);
      expect(after.CASH_VOUCHER.serialPrefix).toBe("CASH/ALPHA");
      const [counter] = await db.select().from(pa.paSerialCounters).where(eq(pa.paSerialCounters.orgId, A.id));
      expect(counter.lastNumber).toBe(41); // the digits carry on from where they were
      await expect(saveRequestTypes(db, A.id, [{ type: "CASH_VOUCHER", label: "Cash Voucher", enabled: true, serialPrefix: "ALP/PA" }])).rejects.toThrow(/same number prefix/);
      await expect(saveRequestTypes(db, A.id, edits.map((e) => ({ ...e, enabled: false })))).rejects.toThrow(/at least one request type/);
      await expect(saveRequestTypes(db, A.id, [{ type: "ADVANCE", label: "Advance", enabled: true, serialPrefix: "ADV" }])).rejects.toThrow();
      const b = Object.fromEntries((await db.select().from(pa.paRequestTypes).where(eq(pa.paRequestTypes.orgId, B.id))).map((t) => [t.type, t.serialPrefix]));
      expect(b).toEqual({ PAYMENT_ADVICE: "BETA", CASH_VOUCHER: "CASH/BETA", REIMBURSEMENT: "BETA", REFUND: "REF/BETA" });
      // The same prefix in two ORGANISATIONS is fine (numbers are unique per organisation).
      await saveRequestTypes(db, B.id, [{ type: "PAYMENT_ADVICE", label: "Payment Advice", enabled: true, serialPrefix: "ALP/PA" }]);
    });

    it("edits document rules within limits, and only rules of its own organisation", async () => {
      const rulesA = await db.select().from(pa.paDocumentRules).where(and(eq(pa.paDocumentRules.orgId, A.id), eq(pa.paDocumentRules.requestType, "PAYMENT_ADVICE")));
      const invoice = rulesA.find((x) => x.docType === "TAX_INVOICE")!;
      const other = rulesA.find((x) => x.docType === "OTHER")!;
      const r = await saveDocumentRules(db, A.id, [{ id: invoice.id, label: "Invoice", minCount: 1, maxCount: 2 }, { id: other.id, label: other.label, minCount: 0, maxCount: 5 }]);
      expect(r.changes).toHaveLength(2);
      const [changed] = await db.select().from(pa.paDocumentRules).where(eq(pa.paDocumentRules.id, invoice.id));
      expect(changed).toMatchObject({ label: "Invoice", minCount: 1, maxCount: 2 });
      await expect(saveDocumentRules(db, A.id, [{ id: invoice.id, label: "Invoice", minCount: 3, maxCount: 2 }])).rejects.toThrow(/can't be more than the most/);
      await expect(saveDocumentRules(db, A.id, [{ id: invoice.id, label: "Invoice", minCount: 0, maxCount: 51 }])).rejects.toThrow(/above 50/);
      const rulesB = await db.select().from(pa.paDocumentRules).where(eq(pa.paDocumentRules.orgId, B.id));
      const bRule = rulesB[0];
      await expect(saveDocumentRules(db, A.id, [{ id: bRule.id, label: "Hacked", minCount: 0, maxCount: 9 }])).rejects.toThrow(/could not be found/);
      // Nothing in the failed batch was applied, even for the valid row in it.
      await expect(saveDocumentRules(db, A.id, [{ id: invoice.id, label: "Should not stick", minCount: 1, maxCount: 1 }, { id: bRule.id, label: "Hacked", minCount: 0, maxCount: 9 }])).rejects.toThrow();
      expect((await db.select().from(pa.paDocumentRules).where(eq(pa.paDocumentRules.id, invoice.id)))[0].label).toBe("Invoice");
      expect((await db.select().from(pa.paDocumentRules).where(eq(pa.paDocumentRules.id, bRule.id)))[0]).toMatchObject({ label: bRule.label, maxCount: bRule.maxCount });
    });

    it("adds, edits, reorders and switches off choices in the TDS list; keeps one active; refuses another organisation's ids", async () => {
      const list = () => listOptions(db, A.id).then((o) => o.filter((x) => x.listKey === "TDS_RATE"));
      const start = await list();
      expect(start.map((o) => o.value)).toEqual(["0", "1", "2", "5", "10", "31.2"]);
      await addOption(db, A.id, "TDS_RATE", { value: "7.50" });
      expect((await list()).at(-1)).toMatchObject({ label: "7.5", value: "7.5", sortOrder: 7 });
      await expect(addOption(db, A.id, "TDS_RATE", { value: "7.5" })).rejects.toThrow(/already in this list/);
      await expect(addOption(db, A.id, "TDS_RATE", { value: "150" })).rejects.toThrow(/0 to 100/);
      await expect(addOption(db, A.id, "TDS_RATE", { value: "abc" })).rejects.toThrow(/percentage/);
      await expect(addOption(db, A.id, "NO_SUCH_LIST", { label: "x" })).rejects.toThrow(/could not be found/);

      const seven = (await list()).find((o) => o.value === "7.5")!;
      await updateOption(db, A.id, seven.id, { value: "8" });
      expect((await list()).find((o) => o.id === seven.id)).toMatchObject({ label: "8", value: "8" });
      await expect(updateOption(db, A.id, seven.id, { value: "5" })).rejects.toThrow(/already in this list/);

      const ids = (await list()).map((o) => o.id);
      await reorderOptions(db, A.id, "TDS_RATE", [...ids].reverse());
      expect((await list()).map((o) => o.value)).toEqual(["8", "31.2", "10", "5", "2", "1", "0"]);
      await expect(reorderOptions(db, A.id, "TDS_RATE", ids.slice(1))).rejects.toThrow(/has changed/);
      const bIds = (await listOptions(db, B.id)).map((o) => o.id);
      await expect(reorderOptions(db, A.id, "TDS_RATE", [...ids.slice(1), bIds[0]])).rejects.toThrow(/has changed/);

      await setOptionActive(db, A.id, seven.id, false);
      expect((await list()).find((o) => o.id === seven.id)!.isActive).toBe(false);
      // Switch everything but one off, then the last one can't go.
      const rest = (await list()).filter((o) => o.id !== seven.id);
      for (const o of rest.slice(1)) await setOptionActive(db, A.id, o.id, false);
      await expect(setOptionActive(db, A.id, rest[0].id, false)).rejects.toThrow(/at least one choice/);
      for (const o of rest.slice(1)) await setOptionActive(db, A.id, o.id, true);
      await setOptionActive(db, A.id, seven.id, true);

      // Organisation B's choices can't be reached by id from A.
      const bFive = (await listOptions(db, B.id)).find((o) => o.value === "5")!;
      await expect(updateOption(db, A.id, bFive.id, { value: "6" })).rejects.toThrow(/could not be found/);
      await expect(setOptionActive(db, A.id, bFive.id, false)).rejects.toThrow(/could not be found/);
      expect((await listOptions(db, B.id)).find((o) => o.id === bFive.id)).toMatchObject({ value: "5", isActive: true });
    });

    it("the same things through the server actions, as the organisation administrator, and by B's ids they fail", async () => {
      await asMember(adminA);
      await okOf(orgActions.saveOrgProfileAction({ name: "Alpha Chamber", address: "2 Station Road", email: null, phone: null, gstin: null, letterheadTitle: null, formNumber: null, logoUrl: null }));
      expect((await db.select().from(pa.paOrganizations).where(eq(pa.paOrganizations.id, A.id)))[0]).toMatchObject({ address: "2 Station Road", email: null });
      await failed(orgActions.saveOrgSettingsAction({ authorityLinkDays: "abc" }), /number|whole/);
      await okOf(orgActions.saveOrgSettingsAction({ authorityLinkDays: "40", editLinkDays: "7", staleAfterDays: "5", bulkLimit: "25", maxCashVoucherRows: "12", maxReimbursementRows: "22", maxFileMb: "8", refundTotalMb: "20", emailFromName: "", msmeCc: "" }));
      const page = await adminData.getOrganisationPage();
      expect(page.settings.authorityLinkDays).toBe("40");
      expect(page.profile.address).toBe("2 Station Road");
      expect(page.code).toBe("ALPHA");

      const types = await adminData.getRequestTypesPage();
      await okOf(configActions.saveRequestTypesAction(types.types.map((t) => (t.type === "CASH_VOUCHER" ? { ...t, serialPrefix: "pcash/alpha" } : t))));
      expect((await adminData.getRequestTypesPage()).types.find((t) => t.type === "CASH_VOUCHER")!.serialPrefix).toBe("PCASH/ALPHA");
      expect((await db.select().from(pa.paRequestTypes).where(and(eq(pa.paRequestTypes.orgId, B.id), eq(pa.paRequestTypes.type, "CASH_VOUCHER"))))[0].serialPrefix).toBe("CASH/BETA");

      const docs = await adminData.getDocumentRulesPage();
      expect(docs.groups.flatMap((g) => g.rules).length).toBeGreaterThan(10);
      const bRule = (await db.select().from(pa.paDocumentRules).where(eq(pa.paDocumentRules.orgId, B.id)))[0];
      await failed(configActions.saveDocumentRulesAction([{ id: bRule.id, label: "x1", minCount: 0, maxCount: 3 }]), /could not be found/);
      await failed(configActions.saveDocumentRulesAction([{ id: "not-an-id", label: "x1", minCount: 0, maxCount: 3 }]), /could not be found/);

      const lists = await adminData.getListsPage();
      expect(lists.lists.map((l) => l.listKey)).toContain("TDS_RATE");
      const bOpt = (await listOptions(db, B.id))[0];
      await failed(configActions.updateOptionAction(bOpt.id, "99"), /could not be found/);
      await failed(configActions.setOptionActiveAction(bOpt.id, false), /could not be found/);
      await failed(configActions.reorderOptionsAction("TDS_RATE", [bOpt.id]), /has changed/);
      await okOf(configActions.addOptionAction("TDS_RATE", "12.5"));
      expect((await listOptions(db, B.id)).map((o) => o.value)).not.toContain("12.5");
      expect((await db.select().from(pa.paAuditLog).where(and(eq(pa.paAuditLog.orgId, A.id), eq(pa.paAuditLog.action, "LIST_CHOICE_ADDED")))).length).toBe(1);
    });
  });

  // -------------------------------------------------------------------------------------------
  describe("people", () => {
    let authorityA: string;
    let employeeA: string;

    beforeAll(async () => {
      authorityA = (await db.select().from(pa.paAuthorities).where(eq(pa.paAuthorities.orgId, A.id)))[0].id;
      employeeA = (await db.select().from(pa.paEmployees).where(eq(pa.paEmployees.orgId, A.id)))[0].id;
    });

    it("adds a person with a temporary password; the sign-in carries only the Payment Desk role; the branch must be one of the organisation's", async () => {
      const made = await createOrgMember(db, auth, A.id, { name: "Bina Branch", email: "bina@alpha.test", mobile: "9822012345", roleIds: [rolesA.BRANCH], scopes: { [rolesA.BRANCH]: branch.A }, employeeId: employeeA }, pw);
      const [user] = await db.select().from(s.appUsers).where(eq(s.appUsers.id, made.appUserId));
      expect(user).toMatchObject({ email: "bina@alpha.test", mustChangePassword: true, canSignIn: true });
      const erpRoles = await db.select({ name: s.roles.name }).from(s.userRoles).innerJoin(s.roles, eq(s.roles.id, s.userRoles.roleId)).where(eq(s.userRoles.userId, made.appUserId));
      expect(erpRoles).toEqual([{ name: "Payment Desk" }]);
      const row = (await getOrgMember(db, A.id, made.memberId))!;
      expect(row).toMatchObject({ name: "Bina Branch", isActive: true, employeeName: "Ravi Roster", ownSignIn: true });
      expect(row.roles).toEqual([expect.objectContaining({ key: "BRANCH", scopeValue: branch.A })]);
      await auth.api.signInEmail({ body: { email: "bina@alpha.test", password: made.tempPassword } });

      // Another organisation's branch, or one that doesn't exist, can't be used.
      await expect(createOrgMember(db, auth, A.id, { name: "Wrong Branch", email: "wrongbranch@alpha.test", roleIds: [rolesA.BRANCH], scopes: { [rolesA.BRANCH]: branch.B } }, pw)).rejects.toThrow(/not one of this organisation's branches/);
      await expect(createOrgMember(db, auth, A.id, { name: "No Dept", email: "nodept@alpha.test", roleIds: [rolesA.DEPARTMENT], scopes: { [rolesA.DEPARTMENT]: "Sales" } }, pw)).rejects.toThrow(/not one of this organisation's departments/);
      await expect(createOrgMember(db, auth, A.id, { name: "No Scope", email: "noscope@alpha.test", roleIds: [rolesA.BRANCH] }, pw)).rejects.toThrow(/choose the branch/);
    });

    it("checks everything before the sign-in is made: a role of another organisation, a staff member of another organisation, a missing authority leave no orphan sign-in", async () => {
      const users = await countUsers();
      await expect(createOrgMember(db, auth, A.id, { name: "Cross Role", email: "crossrole@alpha.test", roleIds: [rolesB.EMPLOYEE] }, pw)).rejects.toThrow(/could not be found/);
      await expect(createOrgMember(db, auth, A.id, { name: "Cross Role", email: "crossrole@alpha.test", roleIds: [rolesA.EMPLOYEE, rolesB.ORG_ADMIN] }, pw)).rejects.toThrow(/could not be found/);
      const bEmployee = (await db.select().from(pa.paEmployees).where(eq(pa.paEmployees.orgId, B.id)))[0].id;
      await expect(createOrgMember(db, auth, A.id, { name: "Cross Staff", email: "crossstaff@alpha.test", roleIds: [rolesA.EMPLOYEE], employeeId: bEmployee }, pw)).rejects.toThrow(/staff member you chose could not be found/);
      const bAuthority = (await db.select().from(pa.paAuthorities).where(eq(pa.paAuthorities.orgId, B.id)))[0].id;
      await expect(createOrgMember(db, auth, A.id, { name: "Cross Authority", email: "crossauth@alpha.test", roleIds: [rolesA.AUTHORITY], authorityId: bAuthority }, pw)).rejects.toThrow(/Recommending Authority you chose could not be found/);
      await expect(createOrgMember(db, auth, A.id, { name: "No Authority", email: "noauth@alpha.test", roleIds: [rolesA.AUTHORITY] }, pw)).rejects.toThrow(/linked to a Recommending Authority/);
      await expect(createOrgMember(db, auth, A.id, { name: "No Roles", email: "noroles@alpha.test", roleIds: [] }, pw)).rejects.toThrow(/at least one role/);
      await expect(createOrgMember(db, auth, A.id, { name: "Same Staff", email: "samestaff@alpha.test", roleIds: [rolesA.EMPLOYEE], employeeId: employeeA }, pw)).rejects.toThrow(/already linked/);
      await expect(createOrgMember(db, auth, A.id, { name: "Bad Mobile", email: "badmobile@alpha.test", mobile: "123", roleIds: [rolesA.EMPLOYEE] }, pw)).rejects.toThrow(/10-digit/);
      await expect(createOrgMember(db, auth, A.id, { name: "Dup", email: "ESHA@alpha.test", roleIds: [rolesA.EMPLOYEE] }, pw)).rejects.toThrow(/already uses this email/);
      expect(await countUsers()).toBe(users);
      // A person added with the authority role and link works.
      const ok = await createOrgMember(db, auth, A.id, { name: "Rao Authority", email: "rao@alpha.test", roleIds: [rolesA.AUTHORITY], authorityId: authorityA }, pw);
      expect((await getOrgMember(db, A.id, ok.memberId))!.authorityName).toBe("Dr Rao");
    });

    it("never shows or changes another organisation's person, by id", async () => {
      expect(await getOrgMember(db, A.id, empB)).toBeNull();
      expect((await listOrgMembers(db, A.id)).some((m) => m.memberId === empB || m.memberId === adminB)).toBe(false);
      await expect(updateOrgMember(db, A.id, empB, { roleIds: [rolesA.EMPLOYEE] })).rejects.toThrow(/could not be found/);
      await expect(updateOrgMember(db, A.id, empB, { roleIds: [rolesB.ORG_ADMIN] })).rejects.toThrow(/could not be found/);
      await expect(setOrgMemberActive(db, A.id, empB, false, null)).rejects.toThrow(/could not be found/);
      await expect(resetOrgMemberPassword(db, auth, A.id, empB, pw, null)).rejects.toThrow(/could not be found/);
      const beforeRoles = await db.select().from(pa.paMemberRoles).where(eq(pa.paMemberRoles.memberId, empB));
      expect(beforeRoles.map((r) => r.roleId)).toEqual([rolesB.EMPLOYEE]);
      expect((await db.select().from(pa.paOrgMembers).where(eq(pa.paOrgMembers.id, empB)))[0].isActive).toBe(true);
    });

    it("changes roles and links; a role from another organisation is refused; the person's roles apply on their next click", async () => {
      await asMember(empA);
      await refused(adminData.getAuditPage({ page: 1 })); // a plain employee has no audit access
      const auditRole = await saveOrgRole(db, A.id, null, { name: "Auditor", description: "Reads the audit log.", permissions: ["org.audit", "view.own"], dashboardScope: null });
      await expect(updateOrgMember(db, A.id, empA, { roleIds: [rolesA.EMPLOYEE, rolesB.FINANCE_ALL] })).rejects.toThrow(/could not be found/);
      const r = await updateOrgMember(db, A.id, empA, { roleIds: [rolesA.EMPLOYEE, auditRole.id] });
      expect(r.changes).toEqual([expect.stringContaining("roles: ")]);
      // No sign-in again: the very next page load sees the new permission.
      await asMember(empA);
      expect((await adminData.getAuditPage({ page: 1 })).total).toBeGreaterThanOrEqual(0);
      await refused(adminData.getMembersPage({})); // ...but only the permission it was given
      await updateOrgMember(db, A.id, empA, { roleIds: [rolesA.EMPLOYEE] });
      await asMember(empA);
      await refused(adminData.getAuditPage({ page: 1 }));
      await deleteOrgRole(db, A.id, auditRole.id);
    });

    it("name, mobile and email of an own sign-in can be corrected; a shared sign-in can't be touched, and a password can't be reset for it", async () => {
      const made = await createOrgMember(db, auth, A.id, { name: "Typo Person", email: "typo@alpha.test", roleIds: [rolesA.EMPLOYEE] }, pw);
      const done = await updateOrgMember(db, A.id, made.memberId, { roleIds: [rolesA.EMPLOYEE], name: "Tina Person", email: "Tina@Alpha.test", mobile: "98220 54321" });
      expect(done.changes).toEqual(expect.arrayContaining(["name", "email", "mobile"]));
      const [u] = await db.select().from(s.appUsers).where(eq(s.appUsers.id, made.appUserId));
      expect(u).toMatchObject({ fullName: "Tina Person", email: "tina@alpha.test", mobile: "9822054321" });
      expect((await db.select().from(s.authUsers).where(eq(s.authUsers.id, u.authUserId!)))[0]).toMatchObject({ name: "Tina Person", email: "tina@alpha.test" });
      await expect(updateOrgMember(db, A.id, made.memberId, { roleIds: [rolesA.EMPLOYEE], email: "esha@alpha.test" })).rejects.toThrow(/already uses this email/);
      const pwd = await resetOrgMemberPassword(db, auth, A.id, made.memberId, pw, null);
      await auth.api.signInEmail({ body: { email: "tina@alpha.test", password: pwd.tempPassword } });
      expect((await db.select().from(s.appUsers).where(eq(s.appUsers.id, made.appUserId)))[0].mustChangePassword).toBe(true);

      // The same sign-in also belongs to organisation B: now it is shared.
      await attachMember(db, B.id, made.appUserId, { roleIds: [rolesB.EMPLOYEE] });
      expect((await signInOwnedBy(db, A.id, [made.appUserId])).size).toBe(0);
      await expect(resetOrgMemberPassword(db, auth, A.id, made.memberId, pw, null)).rejects.toThrow(/also used outside this organisation/);
      await expect(updateOrgMember(db, A.id, made.memberId, { roleIds: [rolesA.EMPLOYEE], name: "Changed By A" })).rejects.toThrow(/also used outside this organisation/);
      expect((await db.select().from(s.appUsers).where(eq(s.appUsers.id, made.appUserId)))[0].fullName).toBe("Tina Person");
      // Roles and the membership of THIS organisation can still be managed, and doing so leaves the other organisation alone.
      await updateOrgMember(db, A.id, made.memberId, { roleIds: [rolesA.AUTHORITY], authorityId: authorityA });
      await setOrgMemberActive(db, A.id, made.memberId, false, null);
      expect((await db.select().from(pa.paOrgMembers).where(and(eq(pa.paOrgMembers.orgId, B.id), eq(pa.paOrgMembers.appUserId, made.appUserId))))[0].isActive).toBe(true);
      expect((await db.select().from(s.appUsers).where(eq(s.appUsers.id, made.appUserId)))[0].deactivatedAt).toBeNull(); // the ERP sign-in is never switched off
    });

    it("an ERP user with other ERP roles (e.g. the platform person added to an organisation) can't have the password reset by that organisation", async () => {
      const mid = await attachMember(db, A.id, platformUser, { roleIds: [rolesA.EMPLOYEE] });
      expect((await signInOwnedBy(db, A.id, [platformUser])).size).toBe(0);
      await expect(resetOrgMemberPassword(db, auth, A.id, mid, pw, null)).rejects.toThrow(/also used outside this organisation/);
      await expect(updateOrgMember(db, A.id, mid, { roleIds: [rolesA.EMPLOYEE], email: "plato.new@erp.test" })).rejects.toThrow(/also used outside this organisation/);
      expect((await db.select().from(s.appUsers).where(eq(s.appUsers.id, platformUser)))[0].email).toBe("plato@erp.test");
      await db.delete(pa.paMemberRoles).where(eq(pa.paMemberRoles.memberId, mid));
      await db.delete(pa.paOrgMembers).where(eq(pa.paOrgMembers.id, mid));
    });

    it("the last Organisation Administrator can't be removed, switched off or demoted; with a second one it can", async () => {
      // An organisation of its own, so that the other tests' administrators don't count here.
      const c = await createOrganizationWithAdmin(db, auth, { name: "Lone Admin Org", code: "LONE" }, { name: "Lara Admin", email: "lara@lone.test" }, pw);
      const org = c.org.id;
      const lone = c.admin.memberId;
      const rolesC = await rolesOf(org);
      await expect(setOrgMemberActive(db, org, lone, false, null)).rejects.toThrow(/at least one active Organisation Administrator/);
      await expect(updateOrgMember(db, org, lone, { roleIds: [rolesC.EMPLOYEE] })).rejects.toThrow(/at least one active Organisation Administrator/);
      await expect(setOrgMemberActive(db, org, lone, false, lone)).rejects.toThrow(/own access|at least one/);
      const second = await addOrganizationAdmin(db, auth, org, { name: "Second Admin", email: "second@lone.test" }, pw);
      await updateOrgMember(db, org, lone, { roleIds: [rolesC.EMPLOYEE] }); // demoted: allowed now
      await expect(setOrgMemberActive(db, org, second.memberId, false, null)).rejects.toThrow(/at least one active Organisation Administrator/);
      await expect(updateOrgMember(db, org, second.memberId, { roleIds: [rolesC.EMPLOYEE] })).rejects.toThrow(/at least one active Organisation Administrator/);
      await expect(setOrgMemberActive(db, org, second.memberId, false, second.memberId)).rejects.toThrow(/own access|at least one/);
      await updateOrgMember(db, org, lone, { roleIds: [rolesC.ORG_ADMIN] }); // and back (an administrator needs no authority link)
      await setOrgMemberActive(db, org, second.memberId, false, lone);
      await setOrgMemberActive(db, org, second.memberId, true, lone);
      // Two administrators acting at once can't both leave: the second one is refused.
      const results = await Promise.allSettled([setOrgMemberActive(db, org, lone, false, second.memberId), setOrgMemberActive(db, org, second.memberId, false, lone)]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
      expect((await activeAdminMemberIds(db, org)).length).toBe(1);
      // An administrator whose ERP sign-in is switched off doesn't count as an active administrator.
      const left = (await activeAdminMemberIds(db, org))[0];
      await db.update(s.appUsers).set({ canSignIn: false }).where(eq(s.appUsers.id, await appUserOf(left)));
      expect(await activeAdminMemberIds(db, org)).toEqual([]);
      await db.update(s.appUsers).set({ canSignIn: true }).where(eq(s.appUsers.id, await appUserOf(left)));
      // And another organisation's administrators never count for this one.
      expect((await activeAdminMemberIds(db, org)).every((id) => id !== adminA && id !== adminB)).toBe(true);
    });

    it("through the actions: add, edit, switch off and reset; B's person by id fails; a person who is not an administrator can't", async () => {
      await asMember(adminA);
      const added = await okOf(membersActions.addMemberAction({ name: "Action Person", email: "action@alpha.test", roleIds: [rolesA.EMPLOYEE] }));
      expect(added.data.tempPassword).toBeTruthy();
      await auth.api.signInEmail({ body: { email: "action@alpha.test", password: added.data.tempPassword } });
      await okOf(membersActions.saveMemberAction(added.data.memberId, { name: "Action Person", roleIds: [rolesA.EMPLOYEE, rolesA.AUTHORITY], authorityId: authorityA }));
      const page = await adminData.getMembersPage({ q: "action" });
      expect(page.members.map((m) => m.name)).toEqual(["Action Person"]);
      expect((await adminData.getMembersPage({ status: "off" })).members.every((m) => !m.isActive)).toBe(true);
      expect((await adminData.getMembersPage({})).members.map((m) => m.memberId)).not.toContain(empB);
      await okOf(membersActions.resetMemberPasswordAction(added.data.memberId));
      await failed(membersActions.resetMemberPasswordAction(adminA), /your own password/);
      await failed(membersActions.setMemberActiveAction(adminA, false), /own access|at least one/);
      await okOf(membersActions.setMemberActiveAction(added.data.memberId, false));
      await okOf(membersActions.setMemberActiveAction(added.data.memberId, true));

      await failed(membersActions.saveMemberAction(empB, { roleIds: [rolesA.EMPLOYEE] }), /could not be found/);
      await failed(membersActions.saveMemberAction(empB, { roleIds: [rolesB.ORG_ADMIN] }), /could not be found/);
      await failed(membersActions.setMemberActiveAction(empB, false), /could not be found/);
      await failed(membersActions.resetMemberPasswordAction(empB), /could not be found/);
      await failed(membersActions.saveMemberAction(added.data.memberId, { roleIds: [rolesB.EMPLOYEE] }), /could not be found/);
      await failed(membersActions.addMemberAction({ name: "Cross", email: "cross2@alpha.test", roleIds: [rolesB.EMPLOYEE] }), /could not be found/);
      await failed(membersActions.saveMemberAction("not-a-uuid", { roleIds: [] }), /could not be found/);
      expect((await db.select().from(pa.paOrgMembers).where(eq(pa.paOrgMembers.id, empB)))[0]).toMatchObject({ isActive: true });
      expect(await getOrgMember(db, A.id, empB)).toBeNull();
      expect((await adminData.getMemberPage(empB))).toBeNull(); // B's person, by id, from A's administrator
      expect((await adminData.getMemberPage(added.data.memberId))?.member.name).toBe("Action Person");

      const audit = await db.select().from(pa.paAuditLog).where(and(eq(pa.paAuditLog.orgId, A.id), eq(pa.paAuditLog.action, "MEMBER_ADDED")));
      expect(JSON.stringify(audit)).not.toContain(added.data.tempPassword);
      // Everything A's administrator did is written to A's audit log, none of it to B's.
      expect(await db.select().from(pa.paAuditLog).where(and(eq(pa.paAuditLog.orgId, B.id), eq(pa.paAuditLog.action, "MEMBER_ADDED")))).toHaveLength(0);
    });
  });

  // -------------------------------------------------------------------------------------------
  describe("roles", () => {
    it("creates, changes, copies and deletes a role; permissions come in the screen's order; names are unique per organisation", async () => {
      const made = await saveOrgRole(db, A.id, null, { name: "  Clerk ", description: "Prepares requests.", permissions: ["view.own", "submit.create", "bogus.permission"], dashboardScope: null });
      expect(made.created).toBe(true);
      const role = (await getOrgRole(db, A.id, made.id))!;
      expect(role).toMatchObject({ name: "Clerk", key: null, isSystem: false, permissions: ["submit.create", "view.own"] });
      await expect(saveOrgRole(db, A.id, null, { name: "clerk", description: "", permissions: [], dashboardScope: null })).rejects.toThrow(/already a role called/);
      // The same name in another organisation is fine.
      await saveOrgRole(db, B.id, null, { name: "Clerk", description: "", permissions: [], dashboardScope: null });
      const ch = await saveOrgRole(db, A.id, made.id, { name: "Senior Clerk", description: "Prepares requests.", permissions: ["submit.create", "view.own", "vendors.manage"], dashboardScope: null });
      expect(ch.changes).toEqual(expect.arrayContaining([expect.stringContaining("renamed from Clerk"), expect.stringContaining("added: Add and change vendors")]));
      const copy = await copyOrgRole(db, A.id, made.id);
      expect(copy.name).toBe("Senior Clerk (copy)");
      expect((await getOrgRole(db, A.id, copy.id))!.permissions).toEqual(["submit.create", "view.own", "vendors.manage"]);
      expect((await copyOrgRole(db, A.id, made.id)).name).toBe("Senior Clerk (copy 2)");
      const listed = await listOrgRoles(db, A.id);
      expect(listed.find((r) => r.id === made.id)).toMatchObject({ peopleActive: 0 });
      await expect(saveOrgRole(db, A.id, null, { name: "x", description: "", permissions: [], dashboardScope: null })).rejects.toThrow(/role's name/);
      await expect(saveOrgRole(db, A.id, null, { name: "Odd", description: "", permissions: [], dashboardScope: "self" })).rejects.toThrow(/dashboard/);
      for (const id of [made.id, copy.id]) await deleteOrgRole(db, A.id, id);
      expect(await getOrgRole(db, A.id, made.id)).toBeNull();
    });

    it("the Organisation Administrator role keeps every permission, can't be renamed, limited or deleted", async () => {
      const admin = (await getOrgRole(db, A.id, rolesA.ORG_ADMIN))!;
      expect(admin).toMatchObject({ isSystem: true, key: "ORG_ADMIN" });
      expect(admin.permissions.sort()).toEqual([...ALL_PA_PERMISSIONS].sort());
      const all = [...ALL_PA_PERMISSIONS];
      await expect(saveOrgRole(db, A.id, rolesA.ORG_ADMIN, { name: admin.name, description: admin.description, permissions: all.filter((p) => p !== "org.users"), dashboardScope: null })).rejects.toThrow(/always keeps every permission/);
      await expect(saveOrgRole(db, A.id, rolesA.ORG_ADMIN, { name: "Boss", description: "", permissions: all, dashboardScope: null })).rejects.toThrow(/can't be renamed/);
      await expect(saveOrgRole(db, A.id, rolesA.ORG_ADMIN, { name: admin.name, description: "", permissions: all, dashboardScope: "branch" })).rejects.toThrow(/whole organisation/);
      await expect(deleteOrgRole(db, A.id, rolesA.ORG_ADMIN)).rejects.toThrow(/can't be deleted/);
      // The description may change.
      await saveOrgRole(db, A.id, rolesA.ORG_ADMIN, { name: admin.name, description: "Runs everything.", permissions: all, dashboardScope: null });
      expect((await getOrgRole(db, A.id, rolesA.ORG_ADMIN))!.description).toBe("Runs everything.");
    });

    it("a role in use (or named by a workflow step) can't be deleted; limits and authority rules protect the people who hold it", async () => {
      const used = await saveOrgRole(db, A.id, null, { name: "In use", description: "", permissions: ["submit.create"], dashboardScope: null });
      const holder = await createOrgMember(db, auth, A.id, { name: "Holder Person", email: "holder@alpha.test", roleIds: [used.id] }, pw);
      await expect(deleteOrgRole(db, A.id, used.id)).rejects.toThrow(/1 person has this role/);
      // It can't suddenly become a branch role: the holder has no branch chosen for it.
      await expect(saveOrgRole(db, A.id, used.id, { name: "In use", description: "", permissions: ["submit.create", "view.branch"], dashboardScope: "branch" })).rejects.toThrow(/Copy role/);
      // It can't suddenly require an authority the holder doesn't have.
      await expect(saveOrgRole(db, A.id, used.id, { name: "In use", description: "", permissions: ["submit.create", "authority.act"], dashboardScope: null })).rejects.toThrow(/Holder Person .* isn't linked to a Recommending Authority/);
      await updateOrgMember(db, A.id, holder.memberId, { roleIds: [used.id], authorityId: (await db.select().from(pa.paAuthorities).where(eq(pa.paAuthorities.orgId, A.id)))[0].id });
      await saveOrgRole(db, A.id, used.id, { name: "In use", description: "", permissions: ["submit.create", "authority.act"], dashboardScope: null });
      // Switching a branch role to "no limit" clears the people's branch.
      const branchRole = await saveOrgRole(db, A.id, null, { name: "Branch viewer", description: "", permissions: ["view.branch"], dashboardScope: "branch" });
      const viewer = await createOrgMember(db, auth, A.id, { name: "Viewer Person", email: "viewer@alpha.test", roleIds: [branchRole.id], scopes: { [branchRole.id]: branch.A } }, pw);
      await saveOrgRole(db, A.id, branchRole.id, { name: "Branch viewer", description: "", permissions: ["view.branch"], dashboardScope: null });
      expect((await db.select().from(pa.paMemberRoles).where(eq(pa.paMemberRoles.memberId, viewer.memberId)))[0].scopeValue).toBeNull();
      // Free the roles, then a workflow step that names a role stops its deletion.
      await db.delete(pa.paMemberRoles).where(eq(pa.paMemberRoles.memberId, holder.memberId));
      await db.delete(pa.paMemberRoles).where(eq(pa.paMemberRoles.memberId, viewer.memberId));
      const [wf] = await db.select().from(pa.paWorkflows).where(eq(pa.paWorkflows.orgId, A.id));
      const [stage] = await db.insert(pa.paWorkflowStages).values({ orgId: A.id, workflowId: wf.id, position: 99, kind: "APPROVAL", name: "Extra level", approverMode: "ROLE", approverRoleId: used.id }).returning();
      await expect(deleteOrgRole(db, A.id, used.id)).rejects.toThrow(/approves a step in the workflow/);
      await db.delete(pa.paWorkflowStages).where(eq(pa.paWorkflowStages.id, stage.id));
      await deleteOrgRole(db, A.id, used.id);
      await deleteOrgRole(db, A.id, branchRole.id);
    });

    it("another organisation's role can't be read, changed, copied or deleted by id, and a role change in A leaves B alone", async () => {
      expect(await getOrgRole(db, A.id, rolesB.EMPLOYEE)).toBeNull();
      expect((await listOrgRoles(db, A.id)).some((r) => r.id === rolesB.EMPLOYEE)).toBe(false);
      await expect(saveOrgRole(db, A.id, rolesB.EMPLOYEE, { name: "Hacked", description: "", permissions: [...ALL_PA_PERMISSIONS], dashboardScope: null })).rejects.toThrow(/could not be found/);
      await expect(copyOrgRole(db, A.id, rolesB.EMPLOYEE)).rejects.toThrow(/could not be found/);
      await expect(deleteOrgRole(db, A.id, rolesB.FINANCE_NEFT)).rejects.toThrow(/could not be found/);
      const b = (await db.select().from(pa.paRoles).where(eq(pa.paRoles.id, rolesB.EMPLOYEE)))[0];
      expect(b).toMatchObject({ name: "Employee", permissions: ["submit.create", "view.own"] });

      await asMember(adminA);
      expect((await adminData.getRolePage(rolesB.EMPLOYEE))).toBeNull();
      expect((await adminData.getRolePage(rolesA.EMPLOYEE))?.name).toBe("Employee");
      expect((await adminData.getRolesPage()).roles.map((r) => r.id)).not.toContain(rolesB.EMPLOYEE);
      await failed(rolesActions.saveRoleAction(rolesB.EMPLOYEE, { name: "Hacked", description: "", permissions: [], dashboardScope: null }), /could not be found/);
      await failed(rolesActions.copyRoleAction(rolesB.EMPLOYEE), /could not be found/);
      await failed(rolesActions.deleteRoleAction(rolesB.EMPLOYEE), /could not be found/);
      await failed(rolesActions.deleteRoleAction("nope"), /could not be found/);
      const created = await okOf(rolesActions.saveRoleAction(null, { name: "Action role", description: "", permissions: ["org.audit"], dashboardScope: null }));
      expect((await db.select().from(pa.paRoles).where(eq(pa.paRoles.id, created.data.id)))[0].orgId).toBe(A.id);
      await okOf(rolesActions.copyRoleAction(created.data.id));
      await okOf(rolesActions.deleteRoleAction(created.data.id));
      const audit = await db.select().from(pa.paAuditLog).where(and(eq(pa.paAuditLog.orgId, A.id), eq(pa.paAuditLog.action, "ROLE_CREATED")));
      expect(audit.length).toBeGreaterThanOrEqual(2);
    });
  });

  // -------------------------------------------------------------------------------------------
  describe("audit log", () => {
    it("is searchable by date (India days), action, person and request number, paged, and shows only this organisation", async () => {
      const [authA] = await db.select().from(pa.paAuthorities).where(eq(pa.paAuthorities.orgId, A.id));
      const [authB] = await db.select().from(pa.paAuthorities).where(eq(pa.paAuthorities.orgId, B.id));
      const request = (orgId: string, authorityId: string, serial: string) =>
        db
          .insert(pa.paRequests)
          .values({
            orgId, requestType: "PAYMENT_ADVICE", serialNo: serial, financialYear: "2026-27", status: "SUBMITTED", formDate: "2026-04-10", payeeName: "Vendor", payeeAddress: "Pune", billNo: "B1", billDate: "2026-04-09", amount: "100.00",
            natureOfExpenditure: "Stationery", paymentMode: "NEFT", submittedByName: "Esha", submittedByEmail: "esha@alpha.test", submittedByDepartment: "Accounts", recommendingAuthorityId: authorityId, submittedAt: new Date("2026-04-10T05:00:00Z"),
          })
          .returning();
      const [ra] = await request(A.id, authA.id, "ALP/PA/2026-27/0001");
      const [rb] = await request(B.id, authB.id, "ALP/PA/2026-27/0001"); // the same number in another organisation
      const mk = (orgId: string, over: Partial<typeof pa.paAuditLog.$inferInsert>) => db.insert(pa.paAuditLog).values({ orgId, action: "SUBMITTED", actor: "Esha Employee", ...over });
      await mk(A.id, { requestId: ra.id, createdAt: new Date("2026-04-09T19:00:00Z") }); // 00:30 on 10 April in India
      await mk(A.id, { requestId: ra.id, action: "FINANCE_RECEIVED", actor: "Fiona Finance", createdAt: new Date("2026-04-12T05:00:00Z") });
      await mk(B.id, { requestId: rb.id, action: "PAYMENT_DONE", actor: "Bhavna Beta", createdAt: new Date("2026-04-12T05:00:00Z") });
      for (let i = 0; i < 55; i++) await mk(A.id, { action: "PDF_GENERATED", actor: "Bulk Person", createdAt: new Date(`2026-05-01T05:${String(i % 60).padStart(2, "0")}:00Z`) });

      await asMember(adminA);
      const all = await adminData.getAuditPage({ page: 1 });
      expect(all.rows.length).toBe(50);
      expect(all.pages).toBeGreaterThanOrEqual(2);
      expect(all.rows.every((r) => r.actor !== "Bhavna Beta")).toBe(true);
      expect(all.actions).not.toContain("PAYMENT_DONE");
      expect(all.actions).toEqual(expect.arrayContaining(["SUBMITTED", "FINANCE_RECEIVED", "PDF_GENERATED", "MEMBER_ADDED"]));
      const last = await adminData.getAuditPage({ page: all.pages });
      expect(last.rows.length).toBeGreaterThan(0);
      expect((await adminData.getAuditPage({ page: 9999 })).page).toBe(all.pages); // out-of-range pages are clamped
      const ordered = all.rows.map((r) => r.at);
      expect([...ordered].sort().reverse()).toEqual(ordered);

      const day = await adminData.getAuditPage({ from: "2026-04-10", to: "2026-04-10", page: 1 });
      expect(day.rows.map((r) => r.action)).toEqual(["SUBMITTED"]); // the 00:30 IST row belongs to 10 April
      expect((await adminData.getAuditPage({ from: "2026-04-11", to: "2026-04-11", page: 1 })).rows).toEqual([]);
      expect((await adminData.getAuditPage({ to: "2026-04-09", page: 1 })).rows.filter((r) => r.action === "SUBMITTED")).toEqual([]);
      expect((await adminData.getAuditPage({ from: "2026-04-12", to: "2026-04-12", page: 1 })).rows.map((r) => r.actor)).toEqual(["Fiona Finance"]);
      expect((await adminData.getAuditPage({ action: "FINANCE_RECEIVED", page: 1 })).total).toBe(1);
      expect((await adminData.getAuditPage({ actor: "fiona", page: 1 })).rows.map((r) => r.actor)).toEqual(["Fiona Finance"]);
      expect((await adminData.getAuditPage({ actor: "100%_", page: 1 })).total).toBe(0); // typed % and _ are matched literally
      const bySerial = await adminData.getAuditPage({ serial: "PA/2026-27/0001", page: 1 });
      expect(bySerial.total).toBe(2); // A's two rows for the request, never B's row for the same number
      expect(bySerial.rows.every((r) => r.serial === "ALP/PA/2026-27/0001")).toBe(true);
      expect((await adminData.getAuditPage({ serial: "no-such-number", page: 1 })).total).toBe(0);

      await asMember(adminB);
      expect((await adminData.getAuditPage({ serial: "PA/2026-27/0001", page: 1 })).rows.map((r) => r.actor)).toEqual(["Bhavna Beta"]);
      void writeAudit;
    });
  });

  // -------------------------------------------------------------------------------------------
  describe("who may open what", () => {
    it("a person with only submit rights can't open any back-office page or use any action", async () => {
      await asMember(empA); // Employee: submit.create + view.own
      await refused(adminData.getAdminHub());
      await refused(adminData.getOrganisationPage());
      await refused(adminData.getRequestTypesPage());
      await refused(adminData.getDocumentRulesPage());
      await refused(adminData.getListsPage());
      await refused(adminData.getMembersPage({}));
      await refused(adminData.getMemberFormPage());
      await refused(adminData.getMemberPage(adminA));
      await refused(adminData.getRolesPage());
      await refused(adminData.getRoleNewPage());
      await refused(adminData.getRolePage(rolesA.ORG_ADMIN));
      await refused(adminData.getAuditPage({ page: 1 }));
      await refused(platformData.getPlatformHome());

      const nope = /permission/;
      await failed(orgActions.saveOrgProfileAction({ name: "Mine now", address: "", email: null, phone: null, gstin: null, letterheadTitle: null, formNumber: null, logoUrl: null }), nope);
      await failed(orgActions.saveOrgSettingsAction({ authorityLinkDays: "10" }), nope);
      await failed(configActions.saveRequestTypesAction([]), nope);
      await failed(configActions.saveDocumentRulesAction([]), nope);
      await failed(configActions.addOptionAction("TDS_RATE", "3"), nope);
      await failed(configActions.updateOptionAction((await listOptions(db, A.id))[0].id, "4"), nope);
      await failed(configActions.setOptionActiveAction((await listOptions(db, A.id))[0].id, false), nope);
      await failed(configActions.reorderOptionsAction("TDS_RATE", []), nope);
      await failed(membersActions.addMemberAction({ name: "Backdoor", email: "backdoor@alpha.test", roleIds: [rolesA.ORG_ADMIN] }), nope);
      await failed(membersActions.saveMemberAction(empA, { roleIds: [rolesA.ORG_ADMIN] }), nope);
      await failed(membersActions.setMemberActiveAction(adminA, false), nope);
      await failed(membersActions.resetMemberPasswordAction(adminA), nope);
      await failed(rolesActions.saveRoleAction(rolesA.EMPLOYEE, { name: "Employee", description: "", permissions: [...ALL_PA_PERMISSIONS], dashboardScope: null }), nope);
      await failed(rolesActions.copyRoleAction(rolesA.EMPLOYEE), nope);
      await failed(rolesActions.deleteRoleAction(rolesA.EMPLOYEE), nope);
      // And nothing was changed by those calls.
      expect((await db.select().from(pa.paOrgMembers).where(eq(pa.paOrgMembers.id, empA)))[0].isActive).toBe(true);
      expect((await getOrgMember(db, A.id, empA))!.roles.map((r) => r.key)).toEqual(["EMPLOYEE"]);
      expect((await db.select().from(pa.paRoles).where(eq(pa.paRoles.id, rolesA.EMPLOYEE)))[0].permissions).toEqual(["submit.create", "view.own"]);
    });

    it("each back-office permission opens only its own area (settings, users, audit)", async () => {
      const make = async (key: string, perms: (typeof ALL_PA_PERMISSIONS)[number][]) => {
        const role = await saveOrgRole(db, A.id, null, { name: `Only ${key}`, description: "", permissions: perms, dashboardScope: null });
        const m = await createOrgMember(db, auth, A.id, { name: `Only ${key} Person`, email: `only.${key}@alpha.test`, roleIds: [role.id] }, pw);
        return m.memberId;
      };
      const settingsOnly = await make("settings", ["org.settings"]);
      const usersOnly = await make("users", ["org.users"]);
      const auditOnly = await make("audit", ["org.audit"]);

      await asMember(settingsOnly);
      expect((await adminData.getAdminHub()).sections.map((x) => x.perm)).toEqual(expect.arrayContaining(["org.settings"]));
      expect((await adminData.getAdminHub()).sections.some((x) => x.perm === "org.users" || x.perm === "org.audit")).toBe(false);
      await adminData.getOrganisationPage();
      await adminData.getListsPage();
      await refused(adminData.getMembersPage({}));
      await refused(adminData.getRolesPage());
      await refused(adminData.getAuditPage({ page: 1 }));
      await failed(membersActions.addMemberAction({ name: "X Y", email: "xy@alpha.test", roleIds: [rolesA.EMPLOYEE] }), /permission/);
      await failed(rolesActions.deleteRoleAction(rolesA.EMPLOYEE), /permission/);
      await okOf(configActions.addOptionAction("TDS_RATE", "3"));

      await asMember(usersOnly);
      await adminData.getMembersPage({});
      await adminData.getRolesPage();
      await refused(adminData.getOrganisationPage());
      await refused(adminData.getListsPage());
      await refused(adminData.getAuditPage({ page: 1 }));
      await failed(orgActions.saveOrgSettingsAction({ authorityLinkDays: "10" }), /permission/);
      await failed(configActions.addOptionAction("TDS_RATE", "4"), /permission/);
      await okOf(membersActions.addMemberAction({ name: "Added By Users", email: "addedbyusers@alpha.test", roleIds: [rolesA.EMPLOYEE] }));

      await asMember(auditOnly);
      await adminData.getAuditPage({ page: 1 });
      await refused(adminData.getMembersPage({}));
      await refused(adminData.getOrganisationPage());
      await failed(membersActions.setMemberActiveAction(adminA, false), /permission/);
    });

    it("the platform person has no organisation and so can't open an organisation's back office; a person in no organisation can't either", async () => {
      current = await asPerson(platformUser);
      await refused(adminData.getAdminHub());
      await refused(adminData.getMembersPage({}));
      await failed(membersActions.addMemberAction({ name: "Plato Plan", email: "platoplan@x.test", roleIds: [rolesA.EMPLOYEE] }), /Payment Desk organisation|permission/);
      await failed(rolesActions.deleteRoleAction(rolesA.EMPLOYEE), /Payment Desk organisation|permission/);
      current = null;
      await refused(adminData.getAdminHub());
      await failed(membersActions.addMemberAction({ name: "Signed Out", email: "signedout@x.test", roleIds: [] }), /sign/i);
      await refused(platformData.getPlatformHome());
    });

    it("a person who belongs to two organisations only ever acts in the one chosen: B's members stay out of A's list even for a shared sign-in", async () => {
      const shared = await createOrgMember(db, auth, A.id, { name: "Shared Person", email: "shared@alpha.test", roleIds: [rolesA.ORG_ADMIN] }, pw);
      await attachMember(db, B.id, shared.appUserId, { roleIds: [rolesB.EMPLOYEE] });
      await asMember(shared.memberId);
      const list = (await adminData.getMembersPage({})).members.map((m) => m.memberId);
      expect(list).toContain(shared.memberId);
      expect(list).not.toContain(empB);
      expect(list).not.toContain(adminB);
      // In A the person is an administrator; in B only an employee (the cookie decides which, defaulting to the first by name).
      const summary = await listOrgMembers(db, B.id);
      expect(summary.find((m) => m.name === "Shared Person")!.roles.map((r) => r.key)).toEqual(["EMPLOYEE"]);
      // As administrator of A they cannot touch B's membership of themselves through A's screens.
      await expect(updateOrgMember(db, A.id, summary.find((m) => m.name === "Shared Person")!.memberId, { roleIds: [rolesA.ORG_ADMIN] })).rejects.toThrow(/could not be found/);
    });
  });
});
