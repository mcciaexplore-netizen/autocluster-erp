/**
 * Admin's maintenance requests (Module 10, part 1, stage A6) against a real database. Run it on its OWN test database:
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_adminreq npx vitest run --project db tests/admin-requests.db.test.ts
 *
 * - the two lists (categories and places): new names only, capitals ignored, never deleted, switched off instead, a switched-off entry cannot be chosen again;
 * - a request: a category, a short title, an optional place, an optional place in words, details and one optional file; it starts Open, gets a running number,
 *   and the Admin people (not the person who raised it) get a bell notice;
 * - the Admin department moves it: In progress, an update, Done (the action taken and the date it was done; not in the future, not before it was raised) or
 *   Cancelled (a reason); the person who raised it is told when somebody else closes it; Done and Cancelled are final;
 * - a person cancels their own request only while it is Open, with a reason;
 * - what the SQL file adds: the five starting categories and the new right, safe to run twice, nothing updated or removed;
 * - who may see and do what, and nothing while Admin is switched off.
 * Every name is a made-up "Demo ...".
 */
import { readFileSync } from "node:fs";
import { and, eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import "@/lib/activity"; // registers the Activity log hook
import { cancelOwnRequest, raiseRequest, requestRows, saveRequestListEntry, updateRequest } from "@/db/admin-request-writer";
import { ensureFoundation } from "@/db/org-writer";
import { ensureDefaultRoles } from "@/db/role-writer";
import * as s from "@/db/schema";
import { admHistory, admRequestLists, admRequests } from "@/db/schema-admin";
import { hrNotifications } from "@/db/schema-attendance";
import type { CurrentUser } from "@/lib/auth/current-user";
import { ADMIN_DEPT_CODES } from "@/lib/admin/access";
import { todayInIndia } from "@/lib/tickets";
import { loadDemoData, wipe } from "@/scripts/demo-data";
import { giveLevel, giveRole, inDepartment, person, userFor } from "./maintenance-helpers";
import { testDb } from "./helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } }));
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

// A request is raised "now", so the dates in these tests are today in India and the day after it.
const TODAY = todayInIndia();
const TOMORROW = new Date(Date.parse(`${TODAY}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const NOT_ALLOWED = /^(You don't have permission|Only the Admin department|Only a head of department)/;

let adminRole = "";
let adminStaff = "";
let finance = "";
let agm = "";
let hodElsewhere = "";
let otherHod = "";
let plain = "";
let electrical = "";
let building = "";
let floor = "";
const as = async (id: string | null) => {
  current = id ? await userFor(db, id) : null;
};
const setAdmin = (on: boolean) => db.update(s.settings).set({ disabledModules: on ? [] : ["admin"] }).where(eq(s.settings.id, 1));
const sentence = (r: { ok: boolean; message?: string }) => (r.ok ? "" : (r.message ?? ""));
const reasonOf = async (p: Promise<unknown>) => {
  try {
    await p;
    return "";
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
};
let n = 0;
const input = (over: Partial<Parameters<typeof raiseRequest>[2]> = {}) => ({ categoryId: electrical, placeId: null, whereText: "", title: `Demo request ${++n}`, description: "", fileId: null, ...over });
const historyOf = (id: string) => db.select().from(admHistory).where(eq(admHistory.entityId, id)).orderBy(admHistory.id);
const noticesFor = (userId: string, like: string) => db.select().from(hrNotifications).where(and(eq(hrNotifications.userId, userId), sql`${hrNotifications.dedupeKey} like ${like}`));
const mine = async (userId: string) => (await db.select().from(admRequests).where(eq(admRequests.raisedBy, userId)));

afterAll(async () => {
  current = null;
  await pool.end();
});

describe.skipIf(skip)("Admin: maintenance requests (database)", () => {
  beforeAll(async () => {
    await db.transaction(async (tx) => {
      await wipe(tx);
      await loadDemoData(tx, { quiet: true });
    });
    await ensureDefaultRoles(db);
    await ensureFoundation(db);
    const [d] = await db.select({ code: s.departments.code }).from(s.departments).where(inArray(s.departments.code, [...ADMIN_DEPT_CODES]));
    adminRole = await person(db, "Requests Admin Tester");
    adminStaff = await person(db, "Requests Admin Staff Tester");
    finance = await person(db, "Requests Finance Tester");
    agm = await person(db, "Requests AGM Tester");
    hodElsewhere = await person(db, "Requests Head Tester");
    otherHod = await person(db, "Requests Other Head Tester");
    plain = await person(db, "Requests Plain Tester");
    await giveRole(db, adminRole, "Admin");
    await giveLevel(db, adminStaff, 10);
    await giveLevel(db, finance, 11);
    await giveLevel(db, agm, 12);
    await giveLevel(db, hodElsewhere, 4);
    await giveLevel(db, otherHod, 4);
    await giveLevel(db, plain, 6);
    await inDepartment(db, adminRole, d.code);
    await inDepartment(db, adminStaff, d.code);
    await inDepartment(db, hodElsewhere, "ENV");
    await inDepartment(db, otherHod, "RPT");
    await inDepartment(db, plain, "ENV");
    await setAdmin(true);
    electrical = (await saveRequestListEntry(db, adminRole, "CATEGORY", { name: "Electrical", isActive: true })).id;
    building = (await saveRequestListEntry(db, adminRole, "CATEGORY", { name: "Building", isActive: true })).id;
    floor = (await saveRequestListEntry(db, adminRole, "PLACE", { name: "Demo Ground floor", isActive: true })).id;
  }, 240_000);

  describe("the lists", () => {
    it("a new name only, capitals ignored, in each list on its own; blank refused", async () => {
      expect(await reasonOf(saveRequestListEntry(db, adminRole, "CATEGORY", { name: " electrical ", isActive: true }))).toMatch(/already a category with this name/);
      expect(await reasonOf(saveRequestListEntry(db, adminRole, "PLACE", { name: "  ", isActive: true }))).toMatch(/give the place a name/);
      expect(await reasonOf(saveRequestListEntry(db, adminRole, "PLACE", { name: "DEMO GROUND FLOOR", isActive: true }))).toMatch(/already a place with this name/);
      // the same word may be a category and a place
      expect((await saveRequestListEntry(db, adminRole, "PLACE", { name: "Electrical", isActive: true })).id).toBeTruthy();
      expect(await reasonOf(saveRequestListEntry(db, adminRole, "CATEGORY", { name: "x".repeat(61), isActive: true }))).toMatch(/under 60/);
    });

    it("renamed and switched off, never deleted; nothing changed saves nothing; an entry of the other list is not found", async () => {
      const extra = await saveRequestListEntry(db, adminRole, "CATEGORY", { name: "Demo Pest control", isActive: true });
      expect((await saveRequestListEntry(db, adminRole, "CATEGORY", { id: extra.id, name: "Demo Pest control", isActive: true })).id).toBe(extra.id);
      expect(await historyOf(extra.id)).toHaveLength(1);
      await saveRequestListEntry(db, adminRole, "CATEGORY", { id: extra.id, name: "Demo Pest control", isActive: false });
      await saveRequestListEntry(db, adminRole, "CATEGORY", { id: extra.id, name: "Demo Pest and rodent control", isActive: false });
      expect((await db.select().from(admRequestLists).where(eq(admRequestLists.id, extra.id)))[0]).toMatchObject({ kind: "CATEGORY", name: "Demo Pest and rodent control", isActive: false });
      expect((await historyOf(extra.id)).map((h) => h.action)).toEqual(["added", "changed", "changed"]);
      expect(await reasonOf(saveRequestListEntry(db, adminRole, "PLACE", { id: extra.id, name: "Demo X", isActive: true }))).toMatch(/place could not be found/);
      expect(await reasonOf(raiseRequest(db, hodElsewhere, input({ categoryId: extra.id })))).toMatch(/no longer in use/);
    });
  });

  describe("raising a request", () => {
    it("starts Open with a running number, keeps what was written, and the Admin people (not the person who raised it) get a notice", async () => {
      const a = await raiseRequest(db, hodElsewhere, input({ placeId: floor, whereText: "  near the lift ", title: "Demo leaking tap", description: "Demo: it drips all day" }));
      const b = await raiseRequest(db, hodElsewhere, input({ title: "Demo broken light" }));
      expect(b.no).toBeGreaterThan(a.no);
      const [row] = await db.select().from(admRequests).where(eq(admRequests.id, a.id));
      expect(row).toMatchObject({ status: "OPEN", categoryId: electrical, placeId: floor, whereText: "near the lift", title: "Demo leaking tap", description: "Demo: it drips all day", actionTaken: "", doneOn: null, fileId: null, raisedBy: hodElsewhere });
      expect(row.raisedByName).toMatch(/Requests Head Tester/);
      const h = await historyOf(a.id);
      expect(h).toHaveLength(1);
      expect(h[0]).toMatchObject({ entityKind: "request", action: "raised", byUserId: hodElsewhere });
      expect(h[0].detail).toMatch(/raised request ADM-\d{4}: Demo leaking tap \(Electrical, Demo Ground floor\)/);
      expect((await noticesFor(adminRole, `admin:request-raised:${a.id}`)).length).toBe(1);
      expect((await noticesFor(adminStaff, `admin:request-raised:${a.id}`)).length).toBe(1);
      expect((await noticesFor(hodElsewhere, `admin:request-raised:${a.id}`)).length).toBe(0);
      expect((await noticesFor(finance, `admin:request-raised:${a.id}`)).length).toBe(0);
    });

    it("an Admin person raising one is not told about their own", async () => {
      const r = await raiseRequest(db, adminRole, input({ title: "Demo own request" }));
      expect((await noticesFor(adminRole, `admin:request-raised:${r.id}`)).length).toBe(0);
      expect((await noticesFor(adminStaff, `admin:request-raised:${r.id}`)).length).toBe(1);
    });

    it("refuses what cannot be saved, with a sentence", async () => {
      expect(await reasonOf(raiseRequest(db, hodElsewhere, input({ categoryId: "" })))).toMatch(/choose the category/);
      expect(await reasonOf(raiseRequest(db, hodElsewhere, input({ categoryId: "00000000-0000-4000-8000-000000000000" })))).toMatch(/category could not be found/);
      expect(await reasonOf(raiseRequest(db, hodElsewhere, input({ placeId: "00000000-0000-4000-8000-000000000000" })))).toMatch(/place could not be found/);
      expect(await reasonOf(raiseRequest(db, hodElsewhere, input({ title: "  " })))).toMatch(/few words/);
      expect(await reasonOf(raiseRequest(db, hodElsewhere, input({ title: "ab" })))).toMatch(/few words/);
      expect(await reasonOf(raiseRequest(db, hodElsewhere, input({ title: "x".repeat(121) })))).toMatch(/under 120/);
      await db.update(admRequestLists).set({ isActive: false }).where(eq(admRequestLists.id, floor));
      expect(await reasonOf(raiseRequest(db, hodElsewhere, input({ placeId: floor })))).toMatch(/place is no longer in use/);
      await db.update(admRequestLists).set({ isActive: true }).where(eq(admRequestLists.id, floor));
    });

    it("the file must be a file uploaded with the drag-and-drop box", async () => {
      const [other] = await db.insert(s.files).values({ kind: "BILL", blobPath: "local/rq-x", fileName: "x.pdf", size: 1, mime: "application/pdf" }).returning({ id: s.files.id });
      const [crm] = await db.insert(s.files).values({ kind: "CRM", blobPath: "local/rq-y", fileName: "y.jpg", size: 1, mime: "image/jpeg" }).returning({ id: s.files.id });
      expect(await reasonOf(raiseRequest(db, hodElsewhere, input({ fileId: other.id })))).toMatch(/photo or file could not be found/);
      const ok = await raiseRequest(db, hodElsewhere, input({ fileId: crm.id }));
      expect((await db.select().from(admRequests).where(eq(admRequests.id, ok.id)))[0].fileId).toBe(crm.id);
    });
  });

  describe("the Admin department works on it", () => {
    it("Open, then In progress, an update, then Done with the action taken and the date; the person who raised it is told, once", async () => {
      const r = await raiseRequest(db, hodElsewhere, input({ title: "Demo door lock" }));
      expect(await updateRequest(db, adminRole, r.id, { status: "IN_PROGRESS", actionTaken: "", doneOn: "" }, "", TODAY)).toEqual({ changed: true });
      expect((await db.select().from(admRequests).where(eq(admRequests.id, r.id)))[0]).toMatchObject({ status: "IN_PROGRESS", actionTaken: "", doneOn: null });
      expect(await reasonOf(updateRequest(db, adminRole, r.id, { status: "IN_PROGRESS", actionTaken: "", doneOn: "" }, "", TODAY))).toMatch(/write the update/);
      await updateRequest(db, adminRole, r.id, { status: "IN_PROGRESS", actionTaken: "Demo: lock ordered", doneOn: "" }, "", TODAY);
      expect(await reasonOf(updateRequest(db, adminRole, r.id, { status: "DONE", actionTaken: "ok", doneOn: TODAY }, "", TODAY))).toMatch(/write what was done/);
      expect(await reasonOf(updateRequest(db, adminRole, r.id, { status: "DONE", actionTaken: "Demo: lock replaced", doneOn: TOMORROW }, "", TODAY))).toMatch(/cannot be in the future/);
      expect(await reasonOf(updateRequest(db, adminRole, r.id, { status: "DONE", actionTaken: "Demo: lock replaced", doneOn: "2020-01-01" }, "", TODAY))).toMatch(/before the request was raised/);
      expect(await reasonOf(updateRequest(db, adminRole, r.id, { status: "DONE", actionTaken: "Demo: lock replaced", doneOn: "20-12-2026" }, "", TODAY))).toMatch(/choose the date/);
      expect((await noticesFor(hodElsewhere, `admin:request-closed:${r.id}:%`)).length).toBe(0);
      await updateRequest(db, adminRole, r.id, { status: "DONE", actionTaken: "Demo: lock replaced", doneOn: "" }, "", TODAY);
      expect((await db.select().from(admRequests).where(eq(admRequests.id, r.id)))[0]).toMatchObject({ status: "DONE", actionTaken: "Demo: lock replaced", doneOn: TODAY });
      expect((await noticesFor(hodElsewhere, `admin:request-closed:${r.id}:DONE`)).length).toBe(1);
      const h = await historyOf(r.id);
      expect(h.map((x) => x.action)).toEqual(["raised", "updated", "updated", "done"]);
      expect(h[3].detail).toContain(`changed from In progress to Done. Action taken: Demo: lock replaced Done on ${TODAY}.`);
    });

    it("Done and Cancelled are final", async () => {
      const r = await raiseRequest(db, hodElsewhere, input({ title: "Demo final one" }));
      await updateRequest(db, adminRole, r.id, { status: "DONE", actionTaken: "Demo: fixed at once", doneOn: TODAY }, "", TODAY);
      expect(await reasonOf(updateRequest(db, adminRole, r.id, { status: "IN_PROGRESS", actionTaken: "", doneOn: "" }, "", TODAY))).toMatch(/is done and cannot be opened again/);
      expect(await reasonOf(updateRequest(db, adminRole, r.id, { status: "DONE", actionTaken: "Demo: again", doneOn: TODAY }, "", TODAY))).toMatch(/already done/);
      const c = await raiseRequest(db, hodElsewhere, input({ title: "Demo to cancel" }));
      await updateRequest(db, adminRole, c.id, { status: "CANCELLED", actionTaken: "", doneOn: "" }, "Demo: raised twice by mistake", TODAY);
      expect(await reasonOf(updateRequest(db, adminRole, c.id, { status: "IN_PROGRESS", actionTaken: "", doneOn: "" }, "", TODAY))).toMatch(/is cancelled and cannot be opened again/);
      expect(await reasonOf(updateRequest(db, adminRole, r.id, { status: "OPEN", actionTaken: "", doneOn: "" }, "", TODAY))).toMatch(/cannot be opened again/);
      expect(await reasonOf(updateRequest(db, adminRole, r.id, { status: "WAITING", actionTaken: "", doneOn: "" }, "", TODAY))).toMatch(/choose what to do/);
      expect(await reasonOf(updateRequest(db, adminRole, "00000000-0000-4000-8000-000000000000", { status: "DONE", actionTaken: "Demo: x done", doneOn: TODAY }, "", TODAY))).toMatch(/could not be found/);
    });

    it("Cancelled needs a reason; it is kept in History and the person who raised it is told", async () => {
      const r = await raiseRequest(db, hodElsewhere, input({ title: "Demo cancelled by Admin" }));
      expect(await reasonOf(updateRequest(db, adminRole, r.id, { status: "CANCELLED", actionTaken: "", doneOn: "" }, "x", TODAY))).toMatch(/why|letters/i);
      await updateRequest(db, adminRole, r.id, { status: "CANCELLED", actionTaken: "", doneOn: "" }, "Demo: it was a Maintenance matter", TODAY);
      const h = await historyOf(r.id);
      expect(h[h.length - 1]).toMatchObject({ action: "cancelled", reason: "Demo: it was a Maintenance matter" });
      expect((await noticesFor(hodElsewhere, `admin:request-closed:${r.id}:CANCELLED`)).length).toBe(1);
    });

    it("the database itself refuses a Done request without a date", async () => {
      const r = await raiseRequest(db, hodElsewhere, input({ title: "Demo constraint" }));
      await expect(db.update(admRequests).set({ status: "DONE" }).where(eq(admRequests.id, r.id))).rejects.toThrow();
      await expect(db.update(admRequests).set({ status: "WAITING" }).where(eq(admRequests.id, r.id))).rejects.toThrow();
    });

    it("an Admin person who closes their own request is not told about it", async () => {
      const r = await raiseRequest(db, adminRole, input({ title: "Demo own closing" }));
      await updateRequest(db, adminRole, r.id, { status: "DONE", actionTaken: "Demo: done by myself", doneOn: TODAY }, "", TODAY);
      expect((await noticesFor(adminRole, `admin:request-closed:${r.id}:%`)).length).toBe(0);
    });
  });

  describe("cancelling your own request", () => {
    it("only the person who raised it, only while it is Open, with a reason", async () => {
      const r = await raiseRequest(db, hodElsewhere, input({ title: "Demo mine to cancel" }));
      expect(await reasonOf(cancelOwnRequest(db, otherHod, r.id, "Demo: not mine to cancel"))).toMatch(/among the requests you raised/);
      expect(await reasonOf(cancelOwnRequest(db, hodElsewhere, r.id, "x"))).toMatch(/why|letters/i);
      expect(await cancelOwnRequest(db, hodElsewhere, r.id, "Demo: sorted out by myself")).toEqual({ changed: true });
      const h = await historyOf(r.id);
      expect(h[h.length - 1]).toMatchObject({ action: "cancelled", reason: "Demo: sorted out by myself", byUserId: hodElsewhere });
      expect(await reasonOf(cancelOwnRequest(db, hodElsewhere, r.id, "Demo: once more"))).toMatch(/is cancelled, so it can no longer be cancelled/);
      const started = await raiseRequest(db, hodElsewhere, input({ title: "Demo already started" }));
      await updateRequest(db, adminRole, started.id, { status: "IN_PROGRESS", actionTaken: "", doneOn: "" }, "", TODAY);
      expect(await reasonOf(cancelOwnRequest(db, hodElsewhere, started.id, "Demo: too late for this"))).toMatch(/is in progress, so it can no longer be cancelled/);
    });
  });

  describe("reading", () => {
    it("newest first; a person's own only; the open ones only; each with its History in order", async () => {
      const all = await requestRows(db);
      expect(all.length).toBeGreaterThan(5);
      for (let i = 1; i < all.length; i++) expect(all[i - 1].raisedAt >= all[i].raisedAt).toBe(true);
      const own = await requestRows(db, { raisedBy: otherHod });
      expect(own).toEqual([]);
      const hod = await requestRows(db, { raisedBy: hodElsewhere });
      expect(hod.every((x) => x.raisedBy === hodElsewhere)).toBe(true);
      const open = await requestRows(db, { onlyOpen: true });
      expect(open.every((x) => x.status === "OPEN" || x.status === "IN_PROGRESS")).toBe(true);
      const tap = all.find((x) => x.title === "Demo leaking tap");
      expect(tap).toMatchObject({ category: "Electrical", place: "Demo Ground floor", whereText: "near the lift" });
      expect(tap?.history.map((h) => h.id)).toEqual([...(tap?.history ?? [])].map((h) => h.id).sort((x, y) => x - y));
    });
  });

  describe("what the SQL file adds", () => {
    it("five starting categories and the new right, safe to run twice, and nothing existing is changed", async () => {
      const file = readFileSync("db/manual/2026-12-admin-requests.sql", "utf8");
      // no statement that updates, deletes or drops anything (a foreign key's "ON DELETE" clause is not one)
      expect(file.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n")).not.toMatch(/(^|;|\n)\s*(UPDATE|DELETE|DROP|TRUNCATE|ALTER)\b/i);
      await pool.query("TRUNCATE adm_requests, adm_request_lists RESTART IDENTITY CASCADE");
      await db.delete(s.rolePermissions).where(eq(s.rolePermissions.permission, "admin.request"));
      const before = await db.select().from(s.rolePermissions);
      await pool.query(file);
      await pool.query(file);
      const lists = await db.select().from(admRequestLists).orderBy(admRequestLists.name);
      expect(lists.map((l) => `${l.kind}:${l.name}:${l.isActive}`)).toEqual(["CATEGORY:Building:true", "CATEGORY:Civil:true", "CATEGORY:Electrical:true", "CATEGORY:Housekeeping:true", "CATEGORY:Other:true"]);
      const given = await db.select({ role: s.roles.name }).from(s.rolePermissions).innerJoin(s.roles, eq(s.roles.id, s.rolePermissions.roleId)).where(eq(s.rolePermissions.permission, "admin.request"));
      expect(given.map((g) => g.role).sort()).toEqual(["Admin", "Level 10: Admin", "Level 4: HOD"]);
      const after = await db.select().from(s.rolePermissions);
      expect(after.length).toBe(before.length + 3);
      // put the working lists back for the tests that follow
      electrical = (await db.select().from(admRequestLists).where(eq(admRequestLists.name, "Electrical")))[0].id;
      building = (await db.select().from(admRequestLists).where(eq(admRequestLists.name, "Building")))[0].id;
      floor = (await saveRequestListEntry(db, adminRole, "PLACE", { name: "Demo Ground floor", isActive: true })).id;
    });
  });

  describe("who may see and do what", () => {
    it("Admin sees every request; a head sees only theirs; the AGM, Accounts and a person without the right cannot open the page", async () => {
      const { getRequestsPage } = await import("@/lib/admin-request-data");
      const hodOne = await raiseRequest(db, hodElsewhere, input({ title: "Demo seen by its owner" }));
      const hodTwo = await raiseRequest(db, otherHod, input({ title: "Demo seen by Admin only" }));
      await as(adminRole);
      const all = await getRequestsPage();
      expect(all).toMatchObject({ handler: true, canRaise: true });
      expect(all.rows.map((r) => r.id)).toEqual(expect.arrayContaining([hodOne.id, hodTwo.id]));
      expect(all.categories.map((c) => c.name)).toEqual(expect.arrayContaining(["Building", "Electrical"]));
      expect(all.rows.find((r) => r.id === hodOne.id)).toMatchObject({ mine: false, code: expect.stringMatching(/^ADM-\d{4}$/) });
      await as(adminStaff);
      expect((await getRequestsPage()).handler).toBe(true); // Level 10 is the Admin department
      await as(hodElsewhere);
      const own = await getRequestsPage();
      expect(own).toMatchObject({ handler: false, canRaise: true });
      expect(own.rows.every((r) => r.mine)).toBe(true);
      expect(own.rows.map((r) => r.id)).toContain(hodOne.id);
      expect(own.rows.map((r) => r.id)).not.toContain(hodTwo.id);
      for (const who of [agm, finance, plain]) {
        await as(who);
        await expect(getRequestsPage(), who).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
      }
      await as(null);
      await expect(getRequestsPage()).rejects.toBeDefined();
    });

    it("the lists for Settings are Admin's (admin.settings) only", async () => {
      const { getRequestListsView } = await import("@/lib/admin-request-data");
      await as(adminRole);
      const v = await getRequestListsView();
      expect(v.categories.map((c) => c.name)).toEqual(expect.arrayContaining(["Building", "Civil", "Electrical", "Housekeeping", "Other"]));
      expect(v.places.map((c) => c.name)).toContain("Demo Ground floor");
      expect(v.categories.find((c) => c.name === "Electrical")?.uses).toBeGreaterThanOrEqual(1);
      for (const who of [hodElsewhere, finance, agm, adminStaff]) {
        await as(who);
        await expect(getRequestListsView(), who).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
      }
    });

    it("the actions: a head raises and cancels their own; only Admin updates; only Settings owners keep the lists; nothing works while Admin is off", async () => {
      const { raiseAdminRequestAction, updateAdminRequestAction, cancelOwnAdminRequestAction, saveAdminRequestListEntryAction } = await import("@/lib/actions/admin-requests");
      const body = { categoryId: building, placeId: null, whereText: "", title: "Demo from an action", description: "", fileId: null };
      await as(hodElsewhere);
      const raised = await raiseAdminRequestAction(body);
      expect(raised.ok).toBe(true);
      const id = raised.ok ? raised.data.id : "";
      expect(sentence(await updateAdminRequestAction(id, { status: "IN_PROGRESS", actionTaken: "", doneOn: "" }, ""))).toMatch(NOT_ALLOWED);
      expect(sentence(await saveAdminRequestListEntryAction("CATEGORY", { name: "Demo Not Allowed", isActive: true }))).toMatch(NOT_ALLOWED);
      expect((await cancelOwnAdminRequestAction(id, "Demo: raised by mistake")).ok).toBe(true);
      await as(otherHod);
      const second = await raiseAdminRequestAction(body);
      const secondId = second.ok ? second.data.id : "";
      await as(hodElsewhere);
      expect(sentence(await cancelOwnAdminRequestAction(secondId, "Demo: not my request"))).toMatch(/among the requests you raised/);
      for (const who of [plain, finance, agm]) {
        await as(who);
        expect(sentence(await raiseAdminRequestAction(body)), who).toMatch(NOT_ALLOWED);
        expect(sentence(await cancelOwnAdminRequestAction(secondId, "Demo: not allowed")), who).toMatch(NOT_ALLOWED);
        expect(sentence(await updateAdminRequestAction(secondId, { status: "IN_PROGRESS", actionTaken: "", doneOn: "" }, "")), who).toMatch(NOT_ALLOWED);
      }
      await as(adminStaff);
      expect(sentence(await saveAdminRequestListEntryAction("CATEGORY", { name: "Demo Not Allowed", isActive: true }))).toMatch(NOT_ALLOWED);
      await as(adminRole);
      expect((await updateAdminRequestAction(secondId, { status: "IN_PROGRESS", actionTaken: "", doneOn: "" }, "")).ok).toBe(true);
      expect((await saveAdminRequestListEntryAction("CATEGORY", { name: "Demo Action category", isActive: true })).ok).toBe(true);
      expect((await raiseAdminRequestAction(body)).ok).toBe(true); // an Admin person may raise too
      await as(null);
      expect((await raiseAdminRequestAction(body)).ok).toBe(false);
      await as(hodElsewhere);
      await setAdmin(false);
      try {
        expect(sentence(await raiseAdminRequestAction(body))).toMatch(/switched off/i);
        await as(adminRole);
        expect(sentence(await updateAdminRequestAction(secondId, { status: "DONE", actionTaken: "Demo: while off", doneOn: TODAY }, ""))).toMatch(/switched off/i);
        expect(sentence(await saveAdminRequestListEntryAction("CATEGORY", { name: "Demo Off category", isActive: true }))).toMatch(/switched off/i);
        const { getRequestsPage, getRequestListsView } = await import("@/lib/admin-request-data");
        await expect(getRequestsPage()).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
        await expect(getRequestListsView()).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;403" });
      } finally {
        await setAdmin(true);
      }
      expect((await db.select().from(admRequestLists).where(eq(admRequestLists.name, "Demo Off category"))).length).toBe(0);
      expect((await mine(hodElsewhere)).length).toBeGreaterThan(0);
    });
  });
});
