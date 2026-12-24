/**
 * Approvals saving (database): requests go through the approval levels (defaults from the ERP permissions, or the levels saved in
 * Settings > Approvals) with amount limits; files go to the file storage (mocked here), not the database; departments and branches
 * follow the ERP's lists.
 */
import { eq } from "drizzle-orm";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as s from "@/db/schema";
import * as apr from "@/db/schema-approvals";
import type { ApprovalsUser } from "@/lib/approvals/host-adapter";
import { BreakdownChart } from "@/components/dashboard/card-charts";
import { allLevels, saveLevels } from "@/lib/approvals/levels";
import { createMaster } from "@/lib/approvals/masters";
import { decideRequest, submitExpenditure, submitHrRequest } from "@/lib/approvals/requests";
import { amountRows } from "@/lib/approvals/report-charts";
import { hrReport } from "@/lib/approvals/reports";
import { hrRequestInput, smallExpenditureInput } from "@/lib/approvals/request-schemas";
import { getStoredFile, putChunk, startUpload, checkFilesReady } from "@/lib/approvals/files";
import { syncApprovalsLists } from "@/lib/shared-lists/approvals-sync";
import { loadApprovalsDemo, loadApprovalsLists } from "@/scripts/demo-approvals";
import { DemoRun } from "@/scripts/demo-kit";
import { freshDemoData, testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;

const stored = vi.hoisted(() => new Map<string, Buffer>());
vi.mock("@/db", async () => {
  const { testDb: make } = await import("./helpers");
  return { db: make().db };
});
vi.mock("@/lib/storage", () => ({
  put: async (path: string, body: Buffer) => { stored.set(path, Buffer.from(body)); return { pathname: path, url: `memory://${path}` }; },
  get: async (path: string) => {
    const b = stored.get(path);
    return b ? { statusCode: 200, stream: new Blob([new Uint8Array(b)]).stream() } : null;
  },
  del: async (paths: string | string[]) => { for (const p of [paths].flat()) stored.delete(p); },
}));
vi.mock("@/lib/blob", async (orig) => ({ ...(await orig<typeof import("@/lib/blob")>()), blobConfigured: () => true, blobAuth: () => ({}) }));
vi.mock("@/lib/approvals/mail", async (orig) => ({ ...(await orig<typeof import("@/lib/approvals/mail")>()), sendMail: async () => true }));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: async () => {}, after: () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: (fn: unknown) => fn, cacheTag: () => {}, cacheLife: () => {} }));

const { db, pool } = testDb();
const people: Record<string, ApprovalsUser> = {};

async function person(key: string, name: string, permissions: string[], roles: ApprovalsUser["roles"]) {
  const [tm] = await db.insert(s.teamMembers).values({ name }).returning();
  const [u] = await db.insert(s.appUsers).values({ teamMemberId: tm.id, fullName: name, email: `${key}@apr.test`, canSignIn: true }).returning();
  if (permissions.length) {
    const [role] = await db.insert(s.roles).values({ name: `Apr ${name}` }).returning();
    await db.insert(s.rolePermissions).values(permissions.map((permission) => ({ roleId: role.id, permission })));
    await db.insert(s.userRoles).values({ userId: u.id, roleId: role.id });
  }
  people[key] = { id: u.id, name, email: `${key}@apr.test`, roles, place: null };
}

describe.skipIf(skip)("approvals: saving, approval levels, files", () => {
  beforeAll(async () => {
    await freshDemoData(db);
    await person("req", "Riya Requester", [], ["requester"]);
    await person("hr", "Hari HR", ["approvals.hr_approve"], ["requester", "approver"]);
    await person("spend", "Sona Spend", ["approvals.spend_approve"], ["requester", "approver"]);
    await person("final", "Farah Final", ["approvals.final"], ["requester", "dg"]);
    await person("admin", "Aditi Admin", ["approvals.setup"], ["requester", "viewer", "approvals_admin"]);
    await loadApprovalsLists(db, () => {}, new DemoRun(db, () => {}, { fresh: true })); // a database just emptied: the lists follow the ERP's
  });
  afterAll(async () => pool.end());

  it("default levels come from the ERP permissions; spending's final level starts at the threshold", async () => {
    const levels = await allLevels();
    const hr = levels.find((l) => l.form === "hr")!;
    const spending = levels.find((l) => l.form === "spending")!;
    expect(hr.saved).toBe(false);
    expect(hr.levels.map((l) => l.approverUserIds)).toEqual([[people.hr.id], [people.final.id]]);
    expect(spending.levels.map((l) => l.approverUserIds)).toEqual([[people.spend.id], [people.final.id]]);
    expect(spending.levels[1].minAmountPaise).toBe(1_000_000);
    expect(levels.find((l) => l.form === "budget")!.levels).toEqual([]);
  });

  it("an HR request is saved and goes through both levels to approved", async () => {
    const [cat] = await db.select().from(apr.aprHrCategories).limit(1);
    const input = hrRequestInput.parse({ firstName: "Riya", lastName: "Requester", hrCategoryId: cat.id, description: "Onboarding kit" });
    const { id } = await submitHrRequest(input, people.req);
    const steps = await db.select().from(apr.aprRequestSteps).where(eq(apr.aprRequestSteps.requestId, id)).orderBy(apr.aprRequestSteps.stepNo);
    expect(steps.map((x) => [x.stepLabel, x.approverUserId])).toEqual([["HR approver", people.hr.id], ["Final approver", people.final.id]]);
    await expect(decideRequest(id, { action: "approve", comment: null }, people.final)).rejects.toThrow("not waiting for you");
    expect((await decideRequest(id, { action: "approve", comment: null }, people.hr)).status).toBe("pending");
    expect((await decideRequest(id, { action: "approve", comment: null }, people.final)).status).toBe("approved");
  });

  it("an expense below the threshold stops at level 1; saved levels with an amount limit are followed", async () => {
    const cats = await db.select().from(apr.aprCategories);
    const cat = cats.find((c) => c.name === "Travel")!;
    const expense = (rupees: number) =>
      smallExpenditureInput.parse({ employeeUserId: people.req.id, categoryId: cat.id, amountPaise: rupees * 100, email: "req@apr.test", vendorName: "Cabs Ltd" });
    const stepsOf = async (id: string) => (await db.select().from(apr.aprRequestSteps).where(eq(apr.aprRequestSteps.requestId, id))).map((x) => x.approverUserId).sort();

    const small = await submitExpenditure("small", expense(3_000), people.req);
    expect(await stepsOf(small.id)).toEqual([people.spend.id]);

    await expect(
      saveLevels({ form: "spending", levels: [{ label: "Spending approver", minAmountPaise: 0, maxAmountPaise: null, approverUserIds: [people.hr.id] }] }, people.admin),
    ).rejects.toThrow("Spending approver or Final approver permission");

    await saveLevels({ form: "spending", levels: [
      { label: "Spending approver", minAmountPaise: 0, maxAmountPaise: null, approverUserIds: [people.spend.id] },
      { label: "Final approver", minAmountPaise: 200_000, maxAmountPaise: null, approverUserIds: [people.final.id] },
    ] }, people.admin);
    expect((await allLevels()).find((l) => l.form === "spending")!.saved).toBe(true);
    const under = await submitExpenditure("small", expense(1_500), people.req);
    expect(await stepsOf(under.id)).toEqual([people.spend.id]);
    const over = await submitExpenditure("small", expense(5_000), people.req);
    expect(await stepsOf(over.id)).toEqual([people.spend.id, people.final.id].sort());

    const audit = await db.select().from(apr.aprAdminAudit).where(eq(apr.aprAdminAudit.entity, "approver_rule"));
    expect(audit.length).toBe(1);
    await saveLevels({ form: "spending", levels: null }, people.admin);
    expect((await allLevels()).find((l) => l.form === "spending")!.saved).toBe(false);
  });

  it("attachments are kept in the file storage, not the database", async () => {
    const bytes = Buffer.from("%PDF-1.4 approvals test file");
    const { fileId } = await startUpload(people.req, { fileName: "bill.pdf", size: bytes.length });
    await putChunk(people.req, fileId, 0, bytes);
    const paths = [...stored.keys()].filter((p) => p.includes(`/approvals/${fileId}/`));
    expect(paths).toHaveLength(1);
    expect((await getStoredFile(fileId))?.size).toBe(bytes.length);
    expect((await checkFilesReady(people.req, [fileId])).has(fileId)).toBe(true);
    const [chunk] = await db.select().from(apr.aprFileChunks).where(eq(apr.aprFileChunks.fileId, fileId));
    expect(chunk.storagePath).toBe(paths[0]);
  });

  it("departments and branches follow the ERP lists, and cannot be changed in Approvals", async () => {
    const [dept] = await db.select().from(s.departments).limit(1);
    await db.update(s.departments).set({ name: `${dept.name} (renamed)` }).where(eq(s.departments.code, dept.code));
    const [branch] = await db.insert(s.branches).values({ name: "Chakan plant", sortOrder: 9 }).returning();
    await syncApprovalsLists(db);
    const [mirror] = await db.select().from(apr.aprDepartments).where(eq(apr.aprDepartments.erpCode, dept.code));
    expect(mirror.name).toBe(`${dept.name} (renamed)`);
    const [b] = await db.select().from(apr.aprBranches).where(eq(apr.aprBranches.erpId, branch.id));
    expect(b.name).toBe("Chakan plant");
    expect(await syncApprovalsLists(db)).toBe(0);
    await expect(createMaster("departments", { name: "Somewhere" }, people.admin)).rejects.toThrow("Settings > Lists");
  });

  it("the demo requests are consistent with the real services: the waiting ones can be decided", async () => {
    await db.delete(apr.aprNotifications);
    for (const name of ["Neha Kulkarni", "Vikram Shah", "Rohan Deshpande", "Sunita Joshi", "Demo Admin"]) {
      const [have] = await db.select().from(s.appUsers).where(eq(s.appUsers.fullName, name));
      if (have) continue;
      const [tm] = await db.insert(s.teamMembers).values({ name }).returning();
      await db.insert(s.appUsers).values({ teamMemberId: tm.id, fullName: name, email: `${name.split(" ")[0].toLowerCase()}@demo.test`, canSignIn: true });
    }
    // Only loads into an empty Approvals: clear the requests made above (events first: they are never deleted by the app).
    await db.delete(apr.aprApprovalEvents);
    await db.delete(apr.aprRequests);
    await db.delete(apr.aprCounters); // numbering starts again, as on an empty Approvals (the loader never lowers a counter itself)
    await loadApprovalsDemo(db);
    const rows = await db.select().from(apr.aprRequests).orderBy(apr.aprRequests.requestedAt);
    expect(rows.map((r) => [r.type, r.status])).toEqual([
      ["budget", "approved"], ["expenditure_large", "approved"], ["expenditure_small", "rejected"], ["hr", "pending"], ["budget", "pending"], ["hr", "pending"],
    ]);
    expect(rows.filter((r) => r.type === "hr").map((r) => r.requestNo)).toEqual(["HR-2026-27-0001", "HR-2026-27-0002"].map((n) => n.replace("2026-27", rows[0].financialYear!)));
    const actor = async (name: string): Promise<ApprovalsUser> => {
      const [u] = await db.select().from(s.appUsers).where(eq(s.appUsers.fullName, name));
      return { id: u.id, name: u.fullName, email: u.email ?? "", roles: ["requester", "approver", "dg", "viewer"], place: null };
    };
    const firstHr = rows.find((r) => r.type === "hr" && r.currentStep === 1)!;
    expect((await decideRequest(firstHr.id, { action: "approve", comment: null }, await actor("Sunita Joshi"))).status).toBe("pending");
    const secondHr = rows.find((r) => r.type === "hr" && r.currentStep === 2)!;
    expect((await decideRequest(secondHr.id, { action: "approve", comment: null }, await actor("Demo Admin"))).status).toBe("approved");
    // The next real HR request continues the numbering.
    const [cat] = await db.select().from(apr.aprHrCategories).limit(1);
    const made = await submitHrRequest(hrRequestInput.parse({ firstName: "Riya", lastName: "R", hrCategoryId: cat.id }), people.req);
    expect(made.requestNo).toMatch(/^HR-.*-0003$/);
  });

  it("the HR report's chart: the amounts by category add up to the amount written above its tables, and the demo requests give it something to draw", async () => {
    const r = await hrReport({});
    expect(r.amountPaise).toBeGreaterThan(0);
    const rows = amountRows(r.byCategory);
    expect(rows.length).toBeGreaterThan(0);
    expect(Math.round(rows.reduce((n, x) => n + x.value, 0) * 100)).toBe(r.amountPaise);
    expect(rows.map((x) => x.value)).toEqual([...rows.map((x) => x.value)].sort((a, b) => b - a));
    const out = renderToStaticMarkup(createElement(BreakdownChart, { title: "Amounts by category", unit: "in amounts", fmt: "rupees", rows, kind: "bars" }));
    expect(out).toContain('data-chart="bars"');
    expect(out).toContain("Amounts by category: ");
    expect(out).toContain('aria-label="Legend"');
  });
});
