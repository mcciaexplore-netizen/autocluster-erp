/**
 * Purchase, Requests and Settings > Purchase (Module 8, part C), against a real database. Run it on its OWN test database (database
 * tests drop and rebuild the one they use, and other sessions share the default one):
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_purchase npx vitest run --project db tests/purchase-requests.db.test.ts
 *
 * - numbering: nothing is saved or numbered until Settings > Purchase has the pattern, scope and restart; numbers run on and are never reused;
 * - a request: lines (item list or typed), amount, urgency, date, link, files; what is checked; only a draft or a rejected request changes;
 * - approval through the approval table's row 12 (Accounts first, then the AGM), reasons, rejection, withdrawal, Admin for an urgent one;
 * - who may ask for which department (a scoped permission), who sees which request, who opens its files, its History;
 * - Settings > Purchase: patterns, limits (minimum suppliers, PCS amount, waiting days), emergency limit, the band table;
 * - the module switch and the permission on every action.
 */
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import "@/db/flow-hooks";
import { cancelFlow, decideFlow } from "@/db/flow-writer";
import { createItem } from "@/db/inv-master-writer";
import { askRequest, saveRequest } from "@/db/purchase-request-writer";
import { saveBands, saveLimits, savePurchaseEmergencyLimit, saveSeries } from "@/db/purchase-settings-writer";
import * as s from "@/db/schema";
import { purBands, purCounters, purRequestFiles, purRequestLines, purRequestVendors, purRequests, purSettings } from "@/db/schema-purchase";
import "@/lib/activity"; // makes the record histories also go to the Activity log (for a signed-in person)
import { setActorResolver } from "@/lib/auth/actor";
import type { CurrentUser } from "@/lib/auth/current-user";
import { mayOpenFile } from "@/lib/file-access";
import { EMPTY_ITEM_FORM } from "@/lib/validation/inventory";
import { emptyRequestInput, type RequestInput } from "@/lib/purchase/requests";
import { testDb } from "./helpers";
import { giveRole } from "./maintenance-helpers";
import { clearNumbering, crmFile, historyOf, NEEDS_REASON, person, setupPurchase, userAs, type PurchaseCast } from "./purchase-helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

let current: CurrentUser | null = null;
vi.mock("@/lib/auth/current-user", () => ({ getCurrentUser: async () => current }));
vi.mock("@/db", () => ({ get db() { return db; } })); // read when used, not when the first file imports it
vi.mock("next/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("next/server")>()), connection: async () => {} }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, unstable_cache: <T,>(fn: T) => fn, cacheLife: () => {}, cacheTag: () => {} }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }) }));

let c: PurchaseCast;
beforeEach(() => setActorResolver(async () => c.logReader));
afterEach(() => setActorResolver(async () => null));

const form = (over: Partial<RequestInput> = {}): Partial<RequestInput> => ({
  ...emptyRequestInput(),
  deptCode: "ENV",
  title: "Demo gauge blocks",
  reason: "The old set is worn out.",
  estimated: "25000",
  lines: [{ itemId: null, description: "Demo gauge block set", quantity: "2", unit: "set" }],
  ...over,
});
const SERIES = { prefix: "PR", pattern: "{prefix}/{fy}/{seq4}", scope: "INSTITUTE", reset: "YEAR" };
const rowOf = async (id: string) => (await db.select().from(purRequests).where(eq(purRequests.id, id)))[0];
const linesOf = (id: string) => db.select().from(purRequestLines).where(eq(purRequestLines.requestId, id)).orderBy(purRequestLines.lineNo);
const flowOf = async (id: string, status = "WAITING") => (await db.select().from(s.flowRequests).where(sql`${s.flowRequests.subjectKind} = 'purchase_request' and ${s.flowRequests.subjectId} = ${id} and ${s.flowRequests.status} = ${status}`))[0];
const draft = async (over: Partial<RequestInput> = {}, by = () => c.hod) => saveRequest(db, null, form(over), by());
/** Accounts first, then the AGM (row 12). */
const approve = async (id: string) => {
  const r = await flowOf(id);
  await decideFlow(db, r.id, c.accounts, "APPROVE", "The amount is within the budget.");
  await decideFlow(db, r.id, c.agm, "APPROVE", "Go ahead.");
};
let itemId = "";
let leadNo = "";

describe.skipIf(skip)("Purchase: requests and settings", () => {
  beforeAll(async () => {
    c = await setupPurchase(db);
    const [cat] = await db.select().from(s.invCategories).limit(1);
    const [unit] = await db.select().from(s.invUnits).limit(1);
    itemId = (await createItem(db, { ...EMPTY_ITEM_FORM, name: "Demo Gauge Block Set", categoryId: cat.id, unitId: unit.id })).id;
    const [src] = await db.select().from(s.crmSources).limit(1);
    const [stage] = await db.select().from(s.crmStages).limit(1);
    leadNo = "DEMO/ENQ/1";
    await db.insert(s.leads).values({ leadNo, fy: "2026-27", seq: 1, title: "Demo enquiry", companyName: "Demo Co", contactName: "Demo Contact", sourceId: src.id, stageId: stage.id });
  }, 240_000);
  afterAll(() => pool.end());

  describe("numbering", () => {
    it("nothing is saved until the number is set up in Settings > Purchase, and the notice says where", async () => {
      await clearNumbering(db, "REQUEST"); // this test sets up its own Settings > Purchase values: the request number is not set, and its running number starts at 1
      await expect(draft()).rejects.toThrow(/purchase request number is not set up yet.*Settings > Purchase/);
      expect(await db.select().from(purRequests)).toHaveLength(0);
      expect(await db.select().from(purCounters)).toHaveLength(0);
      // The scope and the restart are still empty: still blocked, and the notice names what is missing.
      const half = await saveSeries(db, "REQUEST", { ...SERIES, scope: "", reset: "" }, c.admin);
      expect(half.ready).toBe(false);
      await expect(draft()).rejects.toThrow(/Settings > Purchase/);
    });

    it("checks the pattern, the scope and the restart in plain words", async () => {
      await expect(saveSeries(db, "REQUEST", { ...SERIES, pattern: "{nope}" }, c.admin)).rejects.toThrow();
      await expect(saveSeries(db, "REQUEST", { ...SERIES, scope: "WORLD" }, c.admin)).rejects.toThrow(/how the running number counts/);
      await expect(saveSeries(db, "REQUEST", { ...SERIES, reset: "DAILY" }, c.admin)).rejects.toThrow(/starts again/);
      await expect(saveSeries(db, "REQUEST", { ...SERIES, prefix: "p".repeat(21) }, c.admin)).rejects.toThrow(/under/);
      await expect(saveSeries(db, "NOPE", SERIES, c.admin)).rejects.toThrow(/could not be found/);
      // A running number for each department needs {dept} in the pattern; one that starts again each year needs the year.
      await expect(saveSeries(db, "REQUEST", { ...SERIES, scope: "DEPARTMENT" }, c.admin)).rejects.toThrow(/\{dept\}/);
      await expect(saveSeries(db, "REQUEST", { ...SERIES, pattern: "{prefix}/{dept}/{seq4}", scope: "DEPARTMENT" }, c.admin)).rejects.toThrow(/year/);
    });

    it("once set, numbers run on one by one and each change is in History", async () => {
      const r = await saveSeries(db, "REQUEST", SERIES, c.admin);
      expect(r.ready).toBe(true);
      const a = await draft();
      const b = await draft({ title: "Demo second request" });
      expect(a.requestNo).toMatch(/^PR\/\d{4}-\d{2}\/0001$/);
      expect(b.requestNo).toMatch(/^PR\/\d{4}-\d{2}\/0002$/);
      const log = await historyOf(db, "pur_setting", "REQUEST");
      expect(log.length).toBeGreaterThanOrEqual(2);
      expect(log.at(-1)?.summary).toMatch(/changed the purchase request number/);
      // Saving the same settings again adds nothing.
      await saveSeries(db, "REQUEST", SERIES, c.admin);
      expect(await historyOf(db, "pur_setting", "REQUEST")).toHaveLength(log.length);
    });

    it("a number is not reused when a draft is changed", async () => {
      const a = await draft({ title: "Demo number stays" });
      const again = await saveRequest(db, a.id, form({ title: "Demo number stays, changed" }), c.hod);
      expect(again.requestNo).toBe(a.requestNo);
      const c2 = await draft({ title: "Demo number moves on" });
      expect(Number(c2.requestNo.split("/").at(-1))).toBe(Number(a.requestNo.split("/").at(-1)) + 1);
    });
  });

  describe("writing a request", () => {
    it("keeps the lines, the amount, the urgency, the date and the link, and fills a listed item's name and unit", async () => {
      const file = await crmFile(db, "quote-sheet.pdf");
      const { id } = await draft({
        title: "Demo mixed request",
        urgency: "URGENT",
        requiredBy: "2099-01-31",
        estimated: "1,25,000.50",
        link: leadNo.toLowerCase(),
        lines: [{ itemId, description: "", quantity: "4", unit: "" }, { itemId: null, description: "Typed text line", quantity: "1.5", unit: "kg" }],
        fileIds: [file],
      });
      const r = await rowOf(id);
      expect(r).toMatchObject({ status: "DRAFT", urgency: "URGENT", requiredBy: "2099-01-31", estimatedPaise: 12500050, requestedBy: c.hod, deptCode: "ENV" });
      expect(r.leadId).toBeTruthy();
      const lines = await linesOf(id);
      expect(lines).toHaveLength(2);
      expect(lines[0].itemId).toBe(itemId);
      expect(lines[0].description.length).toBeGreaterThan(0);
      expect(lines[0].unit.length).toBeGreaterThan(0);
      expect(lines[1]).toMatchObject({ itemId: null, description: "Typed text line", quantity: "1.500", unit: "kg" });
      expect(await db.select().from(purRequestFiles).where(eq(purRequestFiles.requestId, id))).toHaveLength(1);
      expect((await historyOf(db, "pur_request", id)).map((h) => h.action)).toEqual(["created"]);
    });

    it("checks what is typed in plain words and saves nothing when something is wrong", async () => {
      const before = (await db.select().from(purRequests)).length;
      const bad = (over: Partial<RequestInput>, re: RegExp) => expect(draft(over)).rejects.toThrow(re);
      await bad({ deptCode: "ZZZ" }, /department could not be found/);
      await bad({ lines: [{ itemId: "00000000-0000-4000-8000-000000000000", description: "x", quantity: "1", unit: "" }] }, /could not be found in the item list/);
      await bad({ link: "NO-SUCH-REF" }, /No project or enquiry has this reference/);
      await bad({ requiredBy: "2020-01-01" }, /in the past/);
      await bad({ fileIds: ["00000000-0000-4000-8000-000000000000"] }, /file could not be found/);
      await bad({ estimated: "many" }, /in rupees/);
      await bad({ lines: [{ itemId: null, description: "Thing", quantity: "0", unit: "" }] }, /more than 0/);
      expect((await db.select().from(purRequests)).length).toBe(before);
    });

    it("a file that is not a drag-and-drop upload is refused", async () => {
      const po = (await db.insert(s.files).values({ kind: "PO", blobPath: "local/po.pdf", fileName: "po.pdf", size: 10, mime: "application/pdf" }).returning({ id: s.files.id }))[0].id;
      await expect(draft({ fileIds: [po] })).rejects.toThrow(/file could not be found|upload/i);
    });

    it("names preferred vendors: kept with the request, replaced when it is changed, and only real, active vendors (MOM)", async () => {
      const make = async (name: string, isActive = true) => (await db.insert(s.vendors).values({ name, isActive }).returning({ id: s.vendors.id }))[0].id;
      const a = await make("Demo Preferred Alpha");
      const b = await make("Demo Preferred Beta");
      const off = await make("Demo Preferred Closed", false);
      const named = async (id: string) => (await db.select({ v: purRequestVendors.vendorId }).from(purRequestVendors).where(eq(purRequestVendors.requestId, id))).map((r) => r.v).sort();
      const { id } = await draft({ title: "Demo preferred vendors", vendorIds: [a, b, a] }); // a repeated vendor is kept once
      expect(await named(id)).toEqual([a, b].sort());
      await saveRequest(db, id, form({ title: "Demo preferred vendors", vendorIds: [b] }), c.hod);
      expect(await named(id)).toEqual([b]);
      await saveRequest(db, id, form({ title: "Demo preferred vendors", vendorIds: [] }), c.hod);
      expect(await named(id)).toEqual([]);
      await expect(draft({ vendorIds: [off] })).rejects.toThrow(/has been deactivated/);
      await expect(draft({ vendorIds: ["00000000-0000-4000-8000-000000000000"] })).rejects.toThrow(/preferred vendor could not be found/);
      await expect(draft({ vendorIds: Array.from({ length: 11 }, (_, i) => `v${i}`) })).rejects.toThrow(/up to 10 preferred vendors/);
      // a vendor that was named and is deactivated later does not block changing something else on the draft
      const kept = await draft({ title: "Demo kept vendor", vendorIds: [a] });
      await db.update(s.vendors).set({ isActive: false }).where(eq(s.vendors.id, a));
      await saveRequest(db, kept.id, form({ title: "Demo kept vendor, new title", vendorIds: [a] }), c.hod);
      expect(await named(kept.id)).toEqual([a]);
      await expect(saveRequest(db, kept.id, form({ vendorIds: [a, off] }), c.hod)).rejects.toThrow(/has been deactivated/);
    });

    it("only a draft or a rejected request can be changed", async () => {
      const { id } = await draft({ title: "Demo lock request" });
      await askRequest(db, id, c.hod, "Needed for the lab work.");
      await expect(saveRequest(db, id, form(), c.hod)).rejects.toThrow(/waiting for approval/);
      await approve(id);
      await expect(saveRequest(db, id, form(), c.hod)).rejects.toThrow(/is approved/);
      await db.update(purRequests).set({ status: "CONVERTED" }).where(eq(purRequests.id, id));
      await expect(saveRequest(db, id, form(), c.hod)).rejects.toThrow(/order was made/);
    });
  });

  describe("approval (row 12)", () => {
    it("needs a reason, at least one line, an amount and a reason on the request", async () => {
      const { id } = await draft({ title: "Demo ask checks" });
      await expect(askRequest(db, id, c.hod, "")).rejects.toThrow(NEEDS_REASON);
      await db.update(purRequests).set({ estimatedPaise: 0 }).where(eq(purRequests.id, id));
      await expect(askRequest(db, id, c.hod, "Needed for the lab work.")).rejects.toThrow(/estimated amount/);
      await db.update(purRequests).set({ estimatedPaise: 100, reason: "" }).where(eq(purRequests.id, id));
      await expect(askRequest(db, id, c.hod, "Needed for the lab work.")).rejects.toThrow(/why/);
      await db.update(purRequests).set({ reason: "Needed.", requiredBy: "2020-01-01" }).where(eq(purRequests.id, id));
      await expect(askRequest(db, id, c.hod, "Needed for the lab work.")).rejects.toThrow(/in the past/);
      await db.update(purRequests).set({ requiredBy: null }).where(eq(purRequests.id, id));
      await db.delete(purRequestLines).where(eq(purRequestLines.requestId, id));
      await expect(askRequest(db, id, c.hod, "Needed for the lab work.")).rejects.toThrow(/at least one line/);
      expect((await rowOf(id)).status).toBe("DRAFT");
    });

    it("the head of department asks; Accounts then the AGM approve; the request becomes Approved", async () => {
      const { id } = await draft({ title: "Demo approval chain" });
      await askRequest(db, id, c.hod, "Needed for the lab work.");
      expect((await rowOf(id)).status).toBe("ASKED");
      const r = await flowOf(id);
      expect(r).toMatchObject({ subjectKind: "purchase_request", status: "WAITING" });
      await expect(askRequest(db, id, c.hod, "Again, please.")).rejects.toThrow(/already waiting/);
      // The AGM cannot jump the first step; the one who asked cannot approve their own.
      await expect(decideFlow(db, r.id, c.agm, "APPROVE", "Skipping the first step.")).rejects.toThrow();
      await expect(decideFlow(db, r.id, c.hod, "APPROVE", "I approve my own.")).rejects.toThrow();
      await decideFlow(db, r.id, c.accounts, "APPROVE", "The amount is within the budget.");
      expect((await rowOf(id)).status).toBe("ASKED");
      await decideFlow(db, r.id, c.agm, "APPROVE", "Go ahead.");
      expect(await rowOf(id)).toMatchObject({ status: "APPROVED" });
      expect((await rowOf(id)).decidedAt).toBeTruthy();
      const log = await historyOf(db, "pur_request", id);
      expect(log.map((h) => h.action)).toEqual(["created", "asked", "approved"]);
      expect(log[2].summary).toMatch(/Go ahead/);
    });

    it("a rejection returns the request, with the reason, to be changed and sent again", async () => {
      const { id } = await draft({ title: "Demo rejected request" });
      await askRequest(db, id, c.hod, "Needed for the lab work.");
      const r = await flowOf(id);
      await expect(decideFlow(db, r.id, c.accounts, "REJECT", "")).rejects.toThrow(NEEDS_REASON);
      await decideFlow(db, r.id, c.accounts, "REJECT", "The budget for this is used up.");
      expect(await rowOf(id)).toMatchObject({ status: "REJECTED" });
      expect((await historyOf(db, "pur_request", id)).at(-1)?.summary).toMatch(/was rejected.*budget for this is used up/);
      await saveRequest(db, id, form({ title: "Demo rejected request, smaller" , estimated: "5000" }), c.hod);
      expect((await rowOf(id)).status).toBe("DRAFT");
      await askRequest(db, id, c.hod, "Smaller now, please look again.");
      await approve(id);
      expect((await rowOf(id)).status).toBe("APPROVED");
    });

    it("withdrawing returns it to a draft that can be changed", async () => {
      const { id } = await draft({ title: "Demo withdrawn request" });
      await askRequest(db, id, c.hod, "Needed for the lab work.");
      const r = await flowOf(id);
      await expect(cancelFlow(db, r.id, c.hod, "")).rejects.toThrow(NEEDS_REASON);
      await cancelFlow(db, r.id, c.hod, "I wrote the wrong quantity.");
      expect((await rowOf(id)).status).toBe("DRAFT");
      await saveRequest(db, id, form({ title: "Demo withdrawn request, fixed" }), c.hod);
      expect((await historyOf(db, "pur_request", id)).map((h) => h.action)).toEqual(["created", "asked", "withdrawn", "changed"]);
    });

    it("only the head of department asks; Admin asks only for an urgent purchase; Purchase and the others cannot", async () => {
      const normal = await draft({ title: "Demo admin normal" }, () => c.admin);
      await expect(askRequest(db, normal.id, c.admin, "Needed for the lab work.")).rejects.toThrow();
      expect((await rowOf(normal.id)).status).toBe("DRAFT");
      const urgent = await draft({ title: "Demo admin urgent", urgency: "URGENT" }, () => c.admin);
      await askRequest(db, urgent.id, c.admin, "The machine is stopped without it.");
      expect((await rowOf(urgent.id)).status).toBe("ASKED");
      await approve(urgent.id);
      expect((await rowOf(urgent.id)).status).toBe("APPROVED");
      const byPurchase = await draft({ title: "Demo purchase tries", urgency: "URGENT" }, () => c.purchase);
      await expect(askRequest(db, byPurchase.id, c.purchase, "Needed for the lab work.")).rejects.toThrow();
      const byStore = await draft({ title: "Demo store tries", urgency: "URGENT" }, () => c.store);
      await expect(askRequest(db, byStore.id, c.store, "Needed for the lab work.")).rejects.toThrow();
    });
  });

  describe("actions: department scope, permissions, module switch", () => {
    const hodEnv = () => userAs("HOD", c.hod, { allDepartments: false, departments: ["ENV"] });
    const input = (over: Partial<RequestInput> = {}) => ({ ...(form(over) as RequestInput) });

    it("a head of department asks for their own department only", async () => {
      const { saveRequestAction, askRequestAction } = await import("@/lib/actions/purchase-requests");
      current = hodEnv();
      const ok = await saveRequestAction(null, input({ title: "Demo action own dept" }));
      expect(ok).toMatchObject({ ok: true });
      const other = await saveRequestAction(null, input({ deptCode: "PPF", title: "Demo action other dept" }));
      expect(other).toMatchObject({ ok: false });
      expect((other as { message: string }).message).toMatch(/own departments/);
      // A request of another department cannot be changed or sent by them either.
      const ppf = await saveRequest(db, null, form({ deptCode: "PPF", title: "Demo ppf request" }), c.hodOther);
      expect(await saveRequestAction(ppf.id, input({ deptCode: "ENV" }))).toMatchObject({ ok: false });
      expect(await askRequestAction(ppf.id, "Needed for the lab work.")).toMatchObject({ ok: false });
      expect((await rowOf(ppf.id)).status).toBe("DRAFT");
      expect(await askRequestAction((ok as { data: { id: string } }).data.id, "Needed for the lab work.")).toMatchObject({ ok: true });
      current = null;
    });

    it("the head of a department writes the requests (Pratik's answer 5) and Admin the urgent ones (#66): Purchase, Store and Viewer may not write any", async () => {
      const { saveRequestAction } = await import("@/lib/actions/purchase-requests");
      const { getRequestList, getRequestPage } = await import("@/lib/purchase-data");
      current = hodEnv();
      expect((await getRequestList()).can.create).toBe(true);
      expect(await getRequestPage("new")).toMatchObject({ id: "new", urgentOnly: false });
      // Admin, whether by Level 10 or by the Admin role: a request that is not urgent is the head of the department's to write.
      const adminRoleOnly = await person(db, "Rita Adminrole-Purchase");
      await giveRole(db, adminRoleOnly, "Admin");
      for (const [how, id] of [["Level 10", c.admin], ["the Admin role", adminRoleOnly]] as const) {
        current = userAs("Admin", id);
        const normal = await saveRequestAction(null, input({ deptCode: "PPF", title: `Demo admin refused ${how}`, urgency: "NORMAL" }));
        expect(normal).toMatchObject({ ok: false });
        expect((normal as { message: string }).message).toMatch(/Admin writes the urgent purchase requests/);
        expect(await db.select().from(purRequests).where(sql`${purRequests.title} like ${`Demo admin refused ${how}`}`)).toHaveLength(0);
        // The list offers New request, and the new page is fixed to Urgent, for every department.
        expect((await getRequestList()).can.create).toBe(true);
        const page = await getRequestPage("new");
        expect(page).toMatchObject({ id: "new", urgentOnly: true, values: { urgency: "URGENT" }, can: { edit: true } });
        expect(page?.departments.length).toBeGreaterThan(1);
        // An urgent one is written, changed (still urgent) and sent for approval, as the approval table says.
        const made = await saveRequestAction(null, input({ deptCode: "PPF", title: `Demo admin urgent ${how}`, urgency: "URGENT" }));
        expect(made).toMatchObject({ ok: true });
        const rid = (made as { data: { id: string } }).data.id;
        expect(await saveRequestAction(rid, input({ deptCode: "PPF", title: `Demo admin urgent ${how} changed`, urgency: "URGENT" }))).toMatchObject({ ok: true });
        const toNormal = await saveRequestAction(rid, input({ deptCode: "PPF", title: `Demo admin urgent ${how}`, urgency: "NORMAL" }));
        expect(toNormal).toMatchObject({ ok: false });
        expect((await rowOf(rid)).urgency).toBe("URGENT");
        expect(await getRequestPage(rid)).toMatchObject({ can: { edit: true, ask: true } });
        const { askRequestAction } = await import("@/lib/actions/purchase-requests");
        expect(await askRequestAction(rid, "The machine is stopped without it.")).toMatchObject({ ok: true });
        expect((await rowOf(rid)).status).toBe("ASKED");
      }
      // The head of the department's own urgent draft: Admin is offered Send for approval, not Save, and cannot change it.
      const hodUrgent = await saveRequest(db, null, form({ title: "Demo hod urgent draft", urgency: "URGENT" }), c.hod);
      const hodNormal = await saveRequest(db, null, form({ title: "Demo hod normal draft" }), c.hod);
      for (const id of [c.admin, adminRoleOnly]) {
        current = userAs("Admin", id);
        expect(await getRequestPage(hodUrgent.id)).toMatchObject({ can: { edit: false, ask: true, askNote: null } });
        const change = await saveRequestAction(hodUrgent.id, input({ title: "Demo hod urgent draft", urgency: "URGENT" }));
        expect(change).toMatchObject({ ok: false });
        expect((change as { message: string }).message).toMatch(/Only the person who wrote this request changes it/);
        // A request that is not urgent is not Admin's to send.
        expect(await getRequestPage(hodNormal.id)).toMatchObject({ can: { edit: false, ask: false } });
      }
      current = userAs("Admin", adminRoleOnly);
      const { askRequestAction: ask } = await import("@/lib/actions/purchase-requests");
      expect(await ask(hodNormal.id, "Needed for the lab work.")).toMatchObject({ ok: false });
      expect(await ask(hodUrgent.id, "The machine is stopped without it.")).toMatchObject({ ok: true });
      expect((await rowOf(hodUrgent.id)).status).toBe("ASKED");
      for (const role of ["Level 9: Purchase", "Level 8: Store", "Viewer"]) {
        current = userAs(role, c.purchase);
        const r = await saveRequestAction(null, input({ title: `Demo refused ${role}` }));
        expect(r).toMatchObject({ ok: false });
      }
      expect(await db.select().from(purRequests).where(sql`${purRequests.title} like 'Demo refused%'`)).toHaveLength(0);
      current = null;
    });

    it("with Purchase switched off in Settings > Modules, the actions refuse in plain words", async () => {
      const { saveRequestAction } = await import("@/lib/actions/purchase-requests");
      current = hodEnv();
      await db.update(s.settings).set({ disabledModules: ["purchase"] }).where(eq(s.settings.id, 1));
      try {
        const off = await saveRequestAction(null, input({ title: "Demo switched off" }));
        expect(off).toMatchObject({ ok: false });
        expect((off as { message: string }).message).toMatch(/switched off|permission/);
        expect(await db.select().from(purRequests).where(eq(purRequests.title, "Demo switched off"))).toHaveLength(0);
      } finally {
        await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
      }
      expect(await saveRequestAction(null, input({ title: "Demo switched off" }))).toMatchObject({ ok: true });
      current = null;
    });

    it("every text has a length limit on the action itself", async () => {
      const { saveRequestAction } = await import("@/lib/actions/purchase-requests");
      current = hodEnv();
      const long = await saveRequestAction(null, input({ title: "Demo limits", reason: "r".repeat(5000) }));
      expect(long).toMatchObject({ ok: false });
      const many = await saveRequestAction(null, input({ title: "Demo limits", lines: Array.from({ length: 301 }, () => ({ itemId: null, description: "x", quantity: "1", unit: "" })) }));
      expect(many).toMatchObject({ ok: false });
      expect(await db.select().from(purRequests).where(eq(purRequests.title, "Demo limits"))).toHaveLength(0);
      current = null;
    });
  });

  describe("who sees which request, its files and its History", () => {
    it("a head of department sees their own department's requests and their own; Purchase and the AGM see all", async () => {
      const { getRequestList, getRequestPage } = await import("@/lib/purchase-data");
      const envReq = await saveRequest(db, null, form({ title: "Demo visible env" }), c.hod);
      const ppfReq = await saveRequest(db, null, form({ deptCode: "PPF", title: "Demo visible ppf" }), c.hodOther);
      const titles = async () => (await getRequestList()).rows.map((r) => r.title);
      current = userAs("HOD", c.hod, { allDepartments: false, departments: ["ENV"] });
      expect(await titles()).toContain("Demo visible env");
      expect(await titles()).not.toContain("Demo visible ppf");
      expect(await getRequestPage(ppfReq.id)).toBeNull();
      const mine = await getRequestPage(envReq.id);
      expect(mine).toMatchObject({ requestNo: envReq.requestNo, status: "DRAFT", can: { edit: true } });
      expect(mine?.departments.map((d) => d.code)).toEqual(["ENV"]);
      current = userAs("Level 9: Purchase", c.purchase);
      expect(await titles()).toEqual(expect.arrayContaining(["Demo visible env", "Demo visible ppf"]));
      expect(await getRequestPage(ppfReq.id)).toMatchObject({ can: { edit: false } });
      expect(await getRequestPage("new")).toBeNull();
      current = userAs("Level 12: AGM", c.agm);
      expect(await titles()).toEqual(expect.arrayContaining(["Demo visible env", "Demo visible ppf"]));
      current = userAs("Viewer", c.store);
      expect(await titles()).toEqual(expect.arrayContaining(["Demo visible env", "Demo visible ppf"]));
      current = null;
    });

    it("the new-request page lists only the departments the person may ask for (a head of department), and says when numbering is not ready", async () => {
      const { getRequestPage } = await import("@/lib/purchase-data");
      current = userAs("HOD", c.hod, { allDepartments: false, departments: ["ENV"] });
      const page = await getRequestPage("new");
      expect(page?.departments.map((d) => d.code)).toEqual(["ENV"]);
      expect(page?.values.deptCode).toBe("ENV");
      expect(page?.numberNotice).toBeNull();
      await saveSeries(db, "REQUEST", { ...SERIES, scope: "", reset: "" }, c.admin);
      try {
        expect((await getRequestPage("new"))?.numberNotice).toMatch(/Settings > Purchase/);
      } finally {
        await saveSeries(db, "REQUEST", SERIES, c.admin);
      }
      // Admin writes the urgent ones only: their new-request page is fixed to Urgent (#66).
      current = userAs("Admin", c.admin);
      expect(await getRequestPage("new")).toMatchObject({ id: "new", urgentOnly: true });
      current = null;
    });

    it("a request's files open for whoever may see the request, and for nobody else", async () => {
      const file = await crmFile(db, "request-sheet.pdf");
      const { id } = await saveRequest(db, null, form({ title: "Demo file request", fileIds: [file] }), c.hod);
      const opens = (u: CurrentUser) => mayOpenFile(db, u, { id: file, kind: "CRM" });
      expect(await opens(userAs("HOD", c.hod, { allDepartments: false, departments: ["ENV"] }))).toBe(true);
      expect(await opens(userAs("Level 9: Purchase", c.purchase))).toBe(true);
      expect(await opens(userAs("HOD", c.hodOther, { allDepartments: false, departments: ["PPF"] }))).toBe(false);
      void id;
    });

    it("the History pop-up follows the same rule: a head of department sees only requests they may see", async () => {
      const { historyAction } = await import("@/lib/actions/history");
      const mineReq = await saveRequest(db, null, form({ title: "Demo history mine" }), c.hod);
      const theirs = await saveRequest(db, null, form({ deptCode: "PPF", title: "Demo history theirs" }), c.hodOther);
      current = userAs("HOD", c.hod, { allDepartments: false, departments: ["ENV"] });
      expect(await historyAction("pur_request", mineReq.id)).toMatchObject({ ok: true, label: "Purchase request" });
      expect(await historyAction("pur_request", theirs.id)).toMatchObject({ ok: false });
      expect(await historyAction("pur_setting", "limits")).toMatchObject({ ok: false });
      current = userAs("Level 9: Purchase", c.purchase);
      expect(await historyAction("pur_request", theirs.id)).toMatchObject({ ok: true });
      expect(await historyAction("pur_setting", "limits")).toMatchObject({ ok: false });
      current = userAs("Admin", c.admin);
      expect(await historyAction("pur_setting", "limits")).toMatchObject({ ok: true });
      current = null;
    });
  });

  describe("Settings > Purchase: limits, emergency limit and bands", () => {
    it("limits are checked and every change is in History", async () => {
      await expect(saveLimits(db, { minSuppliers: 0, pcsRequiredAbove: "", waitDays: 7 }, c.admin)).rejects.toThrow(/1, 2 or 3/);
      await expect(saveLimits(db, { minSuppliers: 4, pcsRequiredAbove: "", waitDays: 7 }, c.admin)).rejects.toThrow(/1, 2 or 3/);
      await expect(saveLimits(db, { minSuppliers: 3, pcsRequiredAbove: "-1", waitDays: 7 }, c.admin)).rejects.toThrow(/amount in rupees/);
      await expect(saveLimits(db, { minSuppliers: 3, pcsRequiredAbove: "abc", waitDays: 7 }, c.admin)).rejects.toThrow(/amount in rupees/);
      await expect(saveLimits(db, { minSuppliers: 3, pcsRequiredAbove: "", waitDays: 0 }, c.admin)).rejects.toThrow(/1 to 60/);
      await expect(saveLimits(db, { minSuppliers: 3, pcsRequiredAbove: "", waitDays: 61 }, c.admin)).rejects.toThrow(/1 to 60/);
      expect(await saveLimits(db, { minSuppliers: 2, pcsRequiredAbove: "50,000", waitDays: 10 }, c.admin)).toEqual({ changed: 3 });
      expect((await db.select().from(purSettings))[0]).toMatchObject({ minSuppliers: 2, pcsRequiredAbovePaise: 5_000_000, waitDays: 10 });
      expect(await saveLimits(db, { minSuppliers: 2, pcsRequiredAbove: "50000", waitDays: 10 }, c.admin)).toEqual({ changed: 0 });
      expect((await historyOf(db, "pur_setting", "limits")).map((h) => h.summary).join(" ")).toMatch(/minimum suppliers 2 \(was 3\).*PCS needed above Rs 50,000.*10 days/);
      // An empty amount means "not set".
      await saveLimits(db, { minSuppliers: 3, pcsRequiredAbove: "", waitDays: 7 }, c.admin);
      expect((await db.select().from(purSettings))[0]).toMatchObject({ minSuppliers: 3, pcsRequiredAbovePaise: null, waitDays: 7 });
    });

    it("the emergency limit is the one value Settings > Organisation shows, and is checked", async () => {
      await expect(savePurchaseEmergencyLimit(db, -5, c.admin)).rejects.toThrow();
      await expect(savePurchaseEmergencyLimit(db, "5000", c.admin)).rejects.toThrow();
      const line = await savePurchaseEmergencyLimit(db, 1000, c.admin);
      expect(line).toMatch(/Rs 1,000/);
      expect((await db.select().from(s.settings))[0].emergencyReceiptLimit).toBe(1000);
      await savePurchaseEmergencyLimit(db, 5000, c.admin);
      expect((await historyOf(db, "pur_setting", "emergency_limit")).length).toBe(2);
    });

    it("the band table starts empty; bands are checked, replaced as a list and shown to the request page", async () => {
      expect(await db.select().from(purBands)).toHaveLength(0);
      const b = (from: string, to: string, method = "By the Approval Form", signatories = "Demo signatory") => ({ from, to, method, signatories });
      await expect(saveBands(db, [b("0", "1000"), b("500", "")], c.admin)).rejects.toThrow(/overlap/);
      await expect(saveBands(db, [b("100", "100")], c.admin)).rejects.toThrow(/upper amount must be more/);
      await expect(saveBands(db, [b("x", "100")], c.admin)).rejects.toThrow(/lower amount/);
      await expect(saveBands(db, [b("0", "100", "", "")], c.admin)).rejects.toThrow(/method or the signatories/);
      await expect(saveBands(db, [b("0", "100", "m".repeat(201))], c.admin)).rejects.toThrow(/under/);
      await expect(saveBands(db, Array.from({ length: 21 }, (_, i) => b(String(i * 10), String(i * 10 + 5))), c.admin)).rejects.toThrow(/Up to 20/);
      expect(await db.select().from(purBands)).toHaveLength(0);
      expect(await saveBands(db, [b("", "1,00,000", "Method one", "Demo A"), b("100000", "500000", "Method two", "Demo B"), b("500000", "", "Method three", "Demo C")], c.admin)).toEqual({ count: 3 });
      expect((await db.select().from(purBands).orderBy(purBands.sortOrder)).map((x) => [x.amountFromPaise, x.amountToPaise])).toEqual([[0, 10_000_000], [10_000_000, 50_000_000], [50_000_000, null]]);
      const { getRequestPage } = await import("@/lib/purchase-data");
      current = userAs("HOD", c.hod, { allDepartments: false, departments: ["ENV"] });
      expect((await getRequestPage("new"))?.bands.map((x) => x.method)).toEqual(["Method one", "Method two", "Method three"]);
      current = null;
      await saveBands(db, [], c.admin);
      expect(await db.select().from(purBands)).toHaveLength(0);
      expect((await historyOf(db, "pur_setting", "bands")).length).toBe(2);
    });

    it("the settings actions need purchase.settings and the module on", async () => {
      const { savePurchaseLimitsAction, savePurchaseNumberAction, savePurchaseBandsAction, savePurchaseEmergencyLimitAction } = await import("@/lib/actions/purchase-settings");
      current = userAs("Level 9: Purchase", c.purchase);
      expect(await savePurchaseLimitsAction({ minSuppliers: 3, pcsRequiredAbove: "", waitDays: 7 })).toMatchObject({ ok: false });
      expect(await savePurchaseNumberAction("PO", SERIES)).toMatchObject({ ok: false });
      expect(await savePurchaseBandsAction([])).toMatchObject({ ok: false });
      expect(await savePurchaseEmergencyLimitAction(2000)).toMatchObject({ ok: false });
      current = userAs("Admin", c.admin);
      expect(await savePurchaseLimitsAction({ minSuppliers: 3, pcsRequiredAbove: "", waitDays: 7 })).toMatchObject({ ok: true });
      expect(await savePurchaseNumberAction("PO", { ...SERIES, prefix: "PO" })).toMatchObject({ ok: true });
      await db.update(s.settings).set({ disabledModules: ["purchase"] }).where(eq(s.settings.id, 1));
      try {
        expect(await savePurchaseLimitsAction({ minSuppliers: 3, pcsRequiredAbove: "", waitDays: 7 })).toMatchObject({ ok: false });
      } finally {
        await db.update(s.settings).set({ disabledModules: [] }).where(eq(s.settings.id, 1));
      }
      current = null;
    });

    it("the settings page loader shows each number's state and the limits to Admin, and only the import to a person who may only import", async () => {
      const { getPurchaseSettingsPage } = await import("@/lib/purchase-data");
      current = userAs("Admin", c.admin);
      const page = await getPurchaseSettingsPage();
      expect(page.settings?.series.map((x) => [x.series, x.notice === null])).toEqual([["REQUEST", true], ["PCS", false], ["PO", true], ["GRN", false]]);
      expect(page.settings).toMatchObject({ minSuppliers: 3, pcsRequiredAbove: "", waitDays: 7, emergencyLimit: 5000, bands: [] });
      current = userAs("Level 8: Store", c.store);
      const store = await getPurchaseSettingsPage();
      expect(store.settings).toBeNull();
      expect(store.can).toEqual({ settings: false, import: true });
      current = null;
    });
  });
});
