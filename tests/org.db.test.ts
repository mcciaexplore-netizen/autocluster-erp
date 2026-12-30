/**
 * Foundation (Settings > Organisation):
 * - the 13 authority levels exist as roles, numbered 1 to 13, and one cannot be deleted;
 * - ACDRI's departments and the 23 approval rows are added once, never twice, and never MET or CMM;
 * - a department's head and Assistant Managers, the AGM and MD: saved, checked, and read back as "who is who";
 * - the HR & Admin head (Issue #31) is one person given in Settings; rows 18, 20 and 21 go to them; the page warns while nobody holds it;
 * - an approval row only takes codes from the lists offered, needs someone at every step, and says what changed;
 * - the emergency goods receipt limit starts at Rs 5,000 and takes only whole rupees;
 * - every change needs the "org.setup" permission AND a reason, which the History pop-up shows; filling an empty place (a
 *   department's head or Assistant Managers, the AGM, the MD, the HR & Admin head) needs no reason, changing or removing somebody there does, and History keeps who and when in both cases;
 * - the History pop-up shows a kind of record only to someone who may see that kind.
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { deleteRole, ensureDefaultRoles } from "@/db/role-writer";
import { ensureFoundation, loadDirectory, saveApprovalRule, saveDeptPeople, saveEmergencyLimit, saveHrAdminHead, saveLeaders } from "@/db/org-writer";
import * as s from "@/db/schema";
import { setActorResolver } from "@/lib/auth/actor";
import { buildGrants } from "@/lib/auth/can";
import type { CurrentUser } from "@/lib/auth/current-user";
import { DEFAULT_ROLES } from "@/lib/auth/permissions";
import { resolveApprovers } from "@/lib/org/approval-table";
import { ACDRI_DEPARTMENTS } from "@/lib/org/departments";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ db }));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

let adminId = "";
let anilId = "";
let bhaktiId = "";
const as = (role: string): CurrentUser => {
  const r = DEFAULT_ROLES.find((x) => x.name === role)!;
  const grants = buildGrants([{ scopeOwnDepartments: r.scopeOwnDepartments, permissions: r.permissions as string[] }], { allDepartments: true, departments: [] });
  return { id: adminId, authUserId: "t", sessionId: "t", name: `Test ${role}`, email: "t@example.com", mobile: null, teamMemberId: "00000000-0000-4000-8000-0000000000bb", mustChangePassword: false, isDemo: false, allDepartments: true, departments: [], roles: [{ id: 1, name: role }], grants };
};
const person = async (name: string, over: Partial<typeof s.appUsers.$inferInsert> = {}) => {
  const [m] = await db.insert(s.teamMembers).values({ name }).returning({ id: s.teamMembers.id });
  const [u] = await db.insert(s.appUsers).values({ teamMemberId: m.id, fullName: name, email: `${name.toLowerCase().replace(/\W+/g, ".")}@example.com`, canSignIn: true, ...over }).returning({ id: s.appUsers.id });
  return u.id;
};

describe.skipIf(skip)("organisation (Foundation)", () => {
  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await loadDemoData(tx, { quiet: true });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    adminId = await person("Org Admin");
    anilId = await person("Anil Test");
    bhaktiId = await person("Bhakti Test");
  }, 180_000);
  afterAll(() => pool.end());

  it("the 13 authority levels are roles numbered 1 to 13, and one cannot be deleted", async () => {
    const levels = await db.select().from(s.roles).where(sql`${s.roles.authorityLevel} is not null`).orderBy(s.roles.authorityLevel);
    expect(levels.map((r) => r.authorityLevel)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    expect(levels[3].name).toBe("Level 4: HOD");
    const perms = await db.select().from(s.rolePermissions).where(eq(s.rolePermissions.roleId, levels[3].id));
    expect(perms.map((p) => p.permission)).toContain("money.sale_prices"); // every level sees prices and costs
    await expect(deleteRole(db, levels[3].id)).rejects.toThrow(/authority levels/);
    // The older roles are still there, untouched (the levels are new roles beside them).
    const names = (await db.select({ name: s.roles.name }).from(s.roles)).map((r) => r.name);
    expect(names).toEqual(expect.arrayContaining(["Admin", "HOD", "Store", "Accounts"]));
  });

  it("ACDRI's departments and the 23 approval rows are added once; never MET or CMM", async () => {
    const codes = (await db.select({ code: s.departments.code }).from(s.departments)).map((d) => d.code);
    for (const d of ACDRI_DEPARTMENTS) expect(codes.some((c) => c === d.code || c === d.sameAs), d.code).toBe(true);
    expect(await db.select().from(s.approvalRules)).toHaveLength(23);
    const again = await ensureFoundation(db);
    expect(again).toEqual({ departmentsAdded: 0, rulesAdded: 0 });
    expect(codes.filter((c) => c === "CMM")).toHaveLength(0);
  });

  it("a department's head and Assistant Managers are saved, replaced and read back", async () => {
    await expect(saveDeptPeople(db, "RPT", { head: anilId, assistants: [anilId] })).rejects.toThrow(/can't also be/);
    const said = await saveDeptPeople(db, "RPT", { head: anilId, assistants: [bhaktiId] });
    expect(said).toContain("head Anil Test (was nobody)");
    let dir = await loadDirectory(db);
    expect(dir.heads.get("RPT")).toEqual([anilId]);
    expect(dir.assistants.get("RPT")).toEqual([bhaktiId]);
    // One person may head several departments (the org chart has one head over RPT, PPF and Design).
    await saveDeptPeople(db, "PPF", { head: anilId, assistants: [] });
    dir = await loadDirectory(db);
    expect([...dir.heads.entries()].filter(([, v]) => v.includes(anilId)).map(([k]) => k).sort()).toEqual(["PPF", "RPT"]);
    // Replacing the head changes only that department.
    await saveDeptPeople(db, "RPT", { head: bhaktiId, assistants: [] });
    dir = await loadDirectory(db);
    expect(dir.heads.get("RPT")).toEqual([bhaktiId]);
    expect(dir.heads.get("PPF")).toEqual([anilId]);
    await expect(saveDeptPeople(db, "NOPE", { head: null, assistants: [] })).rejects.toThrow(/could not be found/);
    // Someone no longer active, or not a person, is refused.
    const gone = await person("Gone Test", { deactivatedAt: new Date() });
    await expect(saveDeptPeople(db, "RPT", { head: gone, assistants: [] })).rejects.toThrow(/no longer active/);
    await expect(saveDeptPeople(db, "RPT", { head: "not-a-person", assistants: [] })).rejects.toThrow(/choose the head from the list/);
  });

  it("the AGM and MD are saved, at most three each, and resolve as 'any one of them'", async () => {
    await saveLeaders(db, { AGM: [anilId], MD: [bhaktiId] });
    let dir = await loadDirectory(db);
    expect(dir.agm).toEqual([anilId]);
    expect(dir.md).toEqual([bhaktiId]);
    const said = await saveLeaders(db, { AGM: [anilId, bhaktiId], MD: [bhaktiId] });
    expect(said).toContain("AGM");
    dir = await loadDirectory(db);
    expect(resolveApprovers(["agm", "md"], {}, dir).userIds.sort()).toEqual([anilId, bhaktiId].sort());
    const many = [anilId, bhaktiId, adminId, await person("Fourth Test")];
    await expect(saveLeaders(db, { AGM: many, MD: [] })).rejects.toThrow(/at most 3/);
  });

  it("the HR & Admin head is one person; saving the AGM and MD leaves them alone; rows 18, 20 and 21 go to them; the page warns while nobody holds it (issue #31)", async () => {
    const steps = ["Training program (final approval)", "Incubation tenure extension (first approval)", "Rent or electricity rate change (first approval)"].sort();
    const { getOrganisationPage } = await import("@/lib/org-data");
    current = as("Admin");
    const leadersBefore = await loadDirectory(db);

    // Nobody holds the role at first: the rows have nobody to decide them, and Settings says so.
    await saveHrAdminHead(db, null);
    let dir = await loadDirectory(db);
    expect(dir.hrAdminHead).toEqual([]);
    const rows = await db.select().from(s.approvalRules).where(sql`${s.approvalRules.key} in ('training_program','incubation_extension','rent_electricity_rate')`);
    expect(rows).toHaveLength(3);
    expect(resolveApprovers(rows.find((r) => r.key === "training_program")!.finalApprovers, { deptCode: "SKILL" }, dir)).toEqual({ userIds: [], nobody: ["hr_admin_head"] });
    let page = await getOrganisationPage();
    expect(page.hrAdminHead).toBeNull();
    expect([...page.hrAdminHeadSteps].sort()).toEqual(steps);
    expect(page.rules.find((r) => r.key === "training_program")!.warnings.join(" ")).toContain("Nobody is assigned yet: HR & Admin head.");
    expect(page.approverOptions).toContainEqual({ value: "hr_admin_head", label: "HR & Admin head" });

    // One person is given the role: all three rows route to them, for any asking department, and the warning goes.
    expect(await saveHrAdminHead(db, anilId)).toContain("HR & Admin head Anil Test");
    dir = await loadDirectory(db);
    expect(dir.hrAdminHead).toEqual([anilId]);
    for (const r of rows) {
      const cell = r.key === "training_program" ? r.finalApprovers : r.firstApprovers;
      expect(cell, r.key).toEqual(["hr_admin_head"]);
      for (const deptCode of ["SKILL", "INC", "ADM", "RPT"]) expect(resolveApprovers(cell, { deptCode }, dir).userIds, `${r.key} ${deptCode}`).toEqual([anilId]);
    }
    page = await getOrganisationPage();
    expect(page.hrAdminHead).toBe(anilId);
    expect(page.rules.find((r) => r.key === "training_program")!.warnings.join(" ")).not.toContain("HR & Admin head");

    // Saving the AGM and the MD does not touch the HR & Admin head, and the other way round.
    await saveLeaders(db, { AGM: [bhaktiId], MD: [] });
    expect((await loadDirectory(db)).hrAdminHead).toEqual([anilId]);
    expect(await saveHrAdminHead(db, anilId)).toBe("HR & Admin head: no change.");
    expect(await saveHrAdminHead(db, bhaktiId)).toContain("(was Anil Test)");
    dir = await loadDirectory(db);
    expect(dir.hrAdminHead).toEqual([bhaktiId]);
    expect(dir.agm).toEqual([bhaktiId]);
    expect(await db.select().from(s.orgLeaders).where(eq(s.orgLeaders.position, "HR_ADMIN"))).toHaveLength(1);

    // Only a real, active person; and a person who has left the ERP drops out, so the warning comes back.
    await expect(saveHrAdminHead(db, "not-a-person")).rejects.toThrow(/choose the HR & Admin head from the list/);
    const gone = await person("Gone Head Test", { deactivatedAt: new Date() });
    await expect(saveHrAdminHead(db, gone)).rejects.toThrow(/no longer active/);
    const leaving = await person("Leaving Head Test");
    await saveHrAdminHead(db, leaving);
    await db.update(s.appUsers).set({ deactivatedAt: new Date() }).where(eq(s.appUsers.id, leaving));
    expect((await loadDirectory(db)).hrAdminHead).toEqual([]);
    expect((await getOrganisationPage()).hrAdminHead).toBeNull();
    await saveHrAdminHead(db, null);
    expect(await db.select().from(s.orgLeaders).where(eq(s.orgLeaders.position, "HR_ADMIN"))).toHaveLength(0);
    await saveLeaders(db, { AGM: [...leadersBefore.agm], MD: [...leadersBefore.md] }); // leave the AGM and MD as this test found them
  });

  it("an approval row takes only the offered codes, needs someone at every step, and says what changed", async () => {
    await expect(saveApprovalRule(db, "quote_special_rate", { requestedBy: ["level:4"], first: ["level:99"], final: ["md"], note: "" }, adminId)).rejects.toThrow(/lists offered/);
    await expect(saveApprovalRule(db, "quote_special_rate", { requestedBy: ["level:4"], first: [], final: ["md"], note: "" }, adminId)).rejects.toThrow(/first approval/);
    await expect(saveApprovalRule(db, "no_such_row", { requestedBy: ["level:4"], first: ["agm"], final: ["md"], note: "" }, adminId)).rejects.toThrow(/could not be found/);
    const said = await saveApprovalRule(db, "quote_special_rate", { requestedBy: ["level:4", "level:2"], first: ["agm"], final: ["md"], note: "Changed in a test" }, adminId);
    expect(said).toContain("asked by Level 4: HOD or Level 2: Quotation (was Level 4: HOD)");
    const [row] = await db.select().from(s.approvalRules).where(eq(s.approvalRules.key, "quote_special_rate"));
    expect(row).toMatchObject({ requestedBy: ["level:4", "level:2"], note: "Changed in a test", updatedBy: adminId });
    expect(await saveApprovalRule(db, "quote_special_rate", { requestedBy: ["level:4", "level:2"], first: ["agm"], final: ["md"], note: "Changed in a test" }, adminId)).toContain("no change");
    // A choice that needs two people together ("both") is kept in its one written form; a broken one is refused.
    const [start] = await db.select().from(s.approvalRules).where(eq(s.approvalRules.key, "rate_contract"));
    expect(start.firstApprovers).toEqual(["agm", "level:10+level:11"]); // row 17 starts as: the AGM alone, or Admin and Accounts both
    const same = { requestedBy: start.requestedBy, final: start.finalApprovers, note: start.note };
    expect(await saveApprovalRule(db, "rate_contract", { ...same, first: ["agm", "level:11+level:10"] }, adminId)).toContain("no change");
    const [rc] = await db.select().from(s.approvalRules).where(eq(s.approvalRules.key, "rate_contract"));
    expect(rc.firstApprovers).toEqual(["agm", "level:10+level:11"]);
    await expect(saveApprovalRule(db, "rate_contract", { ...same, first: ["level:10+level:10"] }, adminId)).rejects.toThrow(/lists offered/);
    const changed = await saveApprovalRule(db, "rate_contract", { ...same, first: ["agm", "level:10+level:11+level:12"] }, adminId);
    expect(changed).toContain("first approval AGM or both Level 10: Admin and Level 11: Finance and Level 12: AGM (was AGM or both Level 10: Admin and Level 11: Finance)");
    await saveApprovalRule(db, "rate_contract", { ...same, first: start.firstApprovers }, adminId);
  });

  it("the emergency goods receipt limit starts at Rs 5,000 and takes only whole rupees", async () => {
    const [before] = await db.select({ n: s.settings.emergencyReceiptLimit }).from(s.settings);
    expect(before.n).toBe(5000);
    expect(await saveEmergencyLimit(db, 6000)).toContain("Rs 6,000 (was Rs 5,000)");
    await expect(saveEmergencyLimit(db, 12.5)).rejects.toThrow(/whole number/);
    await expect(saveEmergencyLimit(db, -1)).rejects.toThrow(/whole number/);
    await expect(saveEmergencyLimit(db, "5000")).rejects.toThrow(/whole number/);
    // A top limit of Rs 10,00,000 (issue #39): the amount in the report, Rs 99,999,999,999,999, is refused in plain words.
    await expect(saveEmergencyLimit(db, 99_999_999_999_999)).rejects.toThrow("from 0 to 10,00,000");
    await expect(saveEmergencyLimit(db, 1_000_001)).rejects.toThrow(/whole number of rupees, from 0 to 10,00,000/);
    expect(await saveEmergencyLimit(db, 1_000_000)).toContain("Rs 10,00,000");
    await saveEmergencyLimit(db, 5000);
  });

  it("the first head and the first Assistant Managers of a department need no reason; changing or removing them does; History keeps who and when both times", async () => {
    const { saveDeptPeopleAction } = await import("@/lib/actions/org");
    const { historyAction } = await import("@/lib/actions/history");
    setActorResolver(async () => ({ userId: adminId, name: "Org Admin", teamMemberId: "" }));
    const chetan = await person("Chetan Test");
    const now = async () => {
      const dir = await loadDirectory(db);
      return { head: dir.heads.get("SKILL") ?? [], assistants: [...(dir.assistants.get("SKILL") ?? [])].sort() };
    };
    const log = () => db.select().from(s.activityLog).where(sql`${s.activityLog.entityType} = 'department' and ${s.activityLog.entityId} = 'SKILL'`).orderBy(s.activityLog.id);
    const refused = { ok: false, message: expect.stringMatching(/at least 5 letters/) };
    const save = (head: string | null, assistants: string[], reason?: string | null) => saveDeptPeopleAction({ deptCode: "SKILL", head, assistants, reason });
    try {
      current = as("Admin");
      expect(await now()).toEqual({ head: [], assistants: [] });
      expect(await save(anilId, [])).toEqual({ ok: true }); // the first head
      expect(await save(anilId, [bhaktiId])).toEqual({ ok: true }); // the first Assistant Manager; the head stays
      const first = await log();
      expect(first).toHaveLength(2);
      for (const l of first) expect(l).toMatchObject({ userId: adminId, createdAt: expect.any(Date), data: null, summary: expect.not.stringContaining("Reason:") });
      expect(first[0].summary).toContain("head Anil Test (was nobody)");

      // Somebody is there: changing or removing the head, or an Assistant Manager, or adding another, is refused without a reason.
      for (const [head, assistants] of [[chetan, [bhaktiId]], [null, [bhaktiId]], [anilId, [chetan]], [anilId, []], [anilId, [bhaktiId, chetan]], [null, []]] as [string | null, string[]][]) {
        expect(await save(head, assistants)).toMatchObject(refused);
        expect(await save(head, assistants, "no")).toMatchObject(refused);
      }
      expect(await now()).toEqual({ head: [anilId], assistants: [bhaktiId] });
      expect(await log()).toHaveLength(2);

      expect(await save(chetan, [bhaktiId], "Chetan takes over the department")).toEqual({ ok: true });
      expect(await save(chetan, [], "Bhakti moved to another department")).toEqual({ ok: true });
      const all = await log();
      expect(all).toHaveLength(4);
      expect(all[2]).toMatchObject({ userId: adminId, summary: expect.stringContaining("Reason: Chetan takes over the department"), data: { reason: "Chetan takes over the department" } });
      const shown = await historyAction("department", "SKILL");
      expect(shown.ok && shown.entries.length).toBe(4);
      if (shown.ok) for (const e of shown.entries) expect(e.who).toBe("Org Admin");

      // Two people fill the same empty place at once: only the first needs no reason, the other is asked.
      expect(await save(null, [], "Starting again for the test")).toEqual({ ok: true });
      const both = await Promise.all([save(anilId, []), save(bhaktiId, [])]);
      expect(both.filter((r) => r.ok)).toHaveLength(1);
      expect(both.find((r) => !r.ok)).toMatchObject(refused);
    } finally {
      setActorResolver(async () => null);
      current = null;
    }
  });

  it("the first HR & Admin head, AGM and MD need no reason; changing or removing them does; History keeps who and when both times", async () => {
    const { saveHrAdminHeadAction, saveLeadersAction } = await import("@/lib/actions/org");
    const refused = { ok: false, message: expect.stringMatching(/at least 5 letters/) };
    const was = await loadDirectory(db);
    await saveLeaders(db, { AGM: [], MD: [] });
    await saveHrAdminHead(db, null);
    const since = Number((await db.execute<{ n: number }>(sql`select coalesce(max(id), 0) as n from activity_log`)).rows[0].n);
    const log = () => db.select().from(s.activityLog).where(sql`${s.activityLog.entityType} = 'org_leaders' and ${s.activityLog.id} > ${since}`).orderBy(s.activityLog.id);
    setActorResolver(async () => ({ userId: adminId, name: "Org Admin", teamMemberId: "" }));
    try {
      current = as("Admin");
      expect(await saveHrAdminHeadAction({ person: anilId })).toEqual({ ok: true });
      expect(await saveLeadersAction({ agm: [anilId], md: [] })).toEqual({ ok: true }); // the first AGM
      expect(await saveLeadersAction({ agm: [anilId], md: [bhaktiId] })).toEqual({ ok: true }); // the first MD; the AGM stays
      const first = await log();
      expect(first).toHaveLength(3);
      for (const l of first) expect(l).toMatchObject({ userId: adminId, createdAt: expect.any(Date), data: null, summary: expect.not.stringContaining("Reason:") });

      for (const reason of [undefined, null, "", "no"]) {
        expect(await saveHrAdminHeadAction({ person: bhaktiId, reason })).toMatchObject(refused);
        expect(await saveHrAdminHeadAction({ person: null, reason })).toMatchObject(refused);
        for (const [agm, md] of [[[bhaktiId], [bhaktiId]], [[], [bhaktiId]], [[anilId, bhaktiId], [bhaktiId]], [[anilId], [anilId]], [[anilId], []]]) expect(await saveLeadersAction({ agm, md, reason })).toMatchObject(refused);
      }
      const dir = await loadDirectory(db);
      expect([dir.hrAdminHead, dir.agm, dir.md]).toEqual([[anilId], [anilId], [bhaktiId]]);
      expect(await log()).toHaveLength(3);

      expect(await saveHrAdminHeadAction({ person: bhaktiId, reason: "Bhakti takes over HR and Admin" })).toEqual({ ok: true });
      expect(await saveLeadersAction({ agm: [anilId], md: [], reason: "The MD has retired" })).toEqual({ ok: true });
      const all = await log();
      expect(all).toHaveLength(5);
      expect(all[3]).toMatchObject({ userId: adminId, summary: expect.stringContaining("Reason: Bhakti takes over HR and Admin"), data: { reason: "Bhakti takes over HR and Admin" } });
      expect(all[4]).toMatchObject({ userId: adminId, summary: expect.stringContaining("Reason: The MD has retired") });

      // Two people fill the same empty place at once: only the first needs no reason.
      expect(await saveHrAdminHeadAction({ person: null, reason: "Starting again for the test" })).toEqual({ ok: true });
      const both = await Promise.all([saveHrAdminHeadAction({ person: anilId }), saveHrAdminHeadAction({ person: bhaktiId })]);
      expect(both.filter((r) => r.ok)).toHaveLength(1);
      expect(both.find((r) => !r.ok)).toMatchObject(refused);
    } finally {
      setActorResolver(async () => null);
      current = null;
      await saveLeaders(db, { AGM: [...was.agm], MD: [...was.md] });
      await saveHrAdminHead(db, was.hrAdminHead[0] ?? null);
      await db.delete(s.activityLog).where(sql`${s.activityLog.entityType} = 'org_leaders' and ${s.activityLog.id} > ${since}`); // the next test counts these lines
    }
  });

  it("every change needs the permission and a reason; the History pop-up shows the reason, and only to someone who may see it", async () => {
    const { saveApprovalRuleAction, saveDeptPeopleAction, saveLeadersAction, saveHrAdminHeadAction, saveEmergencyLimitAction } = await import("@/lib/actions/org");
    const { historyAction } = await import("@/lib/actions/history");
    const input = { key: "project_cancel", requestedBy: ["level:4"], first: ["agm"], final: ["md", "agm"], note: "" };

    current = as("Manager"); // no org.setup
    expect(await saveApprovalRuleAction({ ...input, reason: "Because we decided so" })).toMatchObject({ ok: false, message: expect.stringMatching(/^You don't have permission to/) });
    expect(await saveDeptPeopleAction({ deptCode: "RPT", head: null, assistants: [], reason: "Because we decided so" })).toMatchObject({ ok: false, message: expect.stringMatching(/^You don't have permission to/) });
    expect(await saveLeadersAction({ agm: [], md: [], reason: "Because we decided so" })).toMatchObject({ ok: false, message: expect.stringMatching(/^You don't have permission to/) });
    expect(await saveHrAdminHeadAction({ person: anilId, reason: "Because we decided so" })).toMatchObject({ ok: false, message: expect.stringMatching(/^You don't have permission to/) });
    expect((await loadDirectory(db)).hrAdminHead).toEqual([]);
    expect(await saveEmergencyLimitAction({ rupees: 5000, reason: "Because we decided so" })).toMatchObject({ ok: false, message: expect.stringMatching(/^You don't have permission to/) });
    expect(await historyAction("approval_rule", "project_cancel")).toMatchObject({ ok: false, message: expect.stringMatching(/^You don't have permission to/) });

    current = as("Admin");
    expect(await saveHrAdminHeadAction({ person: anilId, reason: "  Anil leads HR and Admin  " })).toEqual({ ok: true });
    expect((await loadDirectory(db)).hrAdminHead).toEqual([anilId]);
    const hrLog = await db.select().from(s.activityLog).where(sql`${s.activityLog.entityType} = 'org_leaders' and ${s.activityLog.entityId} = 'HR_ADMIN'`);
    expect(hrLog).toHaveLength(1);
    expect(hrLog[0].summary).toContain("Reason: Anil leads HR and Admin");
    expect(await saveHrAdminHeadAction({ person: null, reason: "Nobody holds it for now" })).toEqual({ ok: true });
    expect(await saveApprovalRuleAction({ ...input, reason: "" })).toMatchObject({ ok: false, message: expect.stringMatching(/at least 5 letters/) });
    expect(await saveApprovalRuleAction({ ...input, reason: "no" })).toMatchObject({ ok: false });
    const before = Number((await db.execute<{ n: number }>(sql`select count(*) as n from activity_log where entity_type = 'approval_rule'`)).rows[0].n);
    expect(await saveApprovalRuleAction({ ...input, reason: "  The AGM may also give the final approval  " })).toEqual({ ok: true });
    const logged = await db.select().from(s.activityLog).where(sql`${s.activityLog.entityType} = 'approval_rule' and ${s.activityLog.entityId} = 'project_cancel'`);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ area: "Organisation", action: "changed" }); // who: the signed-in resolver is not registered in tests
    expect(logged[0].summary).toContain("Reason: The AGM may also give the final approval");
    expect(logged[0].data).toEqual({ reason: "The AGM may also give the final approval" });
    expect(Number((await db.execute<{ n: number }>(sql`select count(*) as n from activity_log where entity_type = 'approval_rule'`)).rows[0].n)).toBe(before + 1);

    const shown = await historyAction("approval_rule", "project_cancel");
    expect(shown).toMatchObject({ ok: true, label: "Approval table row", more: false });
    if (shown.ok) expect(shown.entries[0]).toMatchObject({ who: expect.any(String), action: "changed", summary: expect.stringContaining("The AGM may also give the final approval") });
    // A kind that is not listed shows nothing, for anyone.
    expect(await historyAction("lead", "x")).toEqual({ ok: false, message: "There is no history to show for this." });
    expect(await historyAction("approval_rule", "")).toMatchObject({ ok: false });
    current = null;
  });
});
