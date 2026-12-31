/**
 * Invoicing: the read-only "Outsourced work" block on the project page's Invoicing panel (MOM), against a real database. Run it on its OWN
 * test database (database tests drop and rebuild the one they use, and other sessions share the default one):
 *     TEST_DATABASE_URL=postgres://postgres@localhost:54329/acdri_test_outsourced npx vitest run --project db tests/invoicing-outsourced-panel.db.test.ts
 *
 * - the Purchase requests that name the project (or the enquiry it came from), with the statement's figures and the orders made;
 * - a request of another project is not shown;
 * - a person sees only the requests Purchase lets them see; a limited panel or a person without Purchase gets nothing;
 * - it only reads: nothing in Purchase changes.
 */
import { addOrderFiles, removeOrderFile } from "@/db/purchase-order-files";
import { mayOpenPurchaseFile } from "@/lib/purchase/file-access";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { outsourcedOnProject } from "@/db/purchase-outsourced-read";
import * as s from "@/db/schema";
import { purOrders, purPcs, purQuotes, purRequests } from "@/db/schema-purchase";
import { getProjectInvoicingPanel } from "@/lib/invoicing-project-data";
import { requestScopeOf } from "@/lib/purchase/access";
import { testDb } from "./helpers";
import { setupPurchase, userAs, type PurchaseCast } from "./purchase-helpers";

const skip = !!process.env.SKIP_DB_TESTS;
const { db, pool } = testDb();

vi.mock("@/db", () => ({ get db() { return db; } })); // read when used, not when the first file imports it

let c: PurchaseCast;
let projectId = "";
let leadId = "";
let otherProjectId = "";
const ids = { env: "", ppf: "", other: "", viaLead: "" };

const newProject = (ref: string, lead: string) =>
  db.transaction(async (tx) => {
    await tx.execute(sql`set local session_replication_role = replica`);
    const [p] = await tx.insert(s.projects).values({ leadId: lead, ref, status: "ACTIVE" }).returning({ id: s.projects.id });
    return p.id;
  });

describe.skipIf(skip)("Invoicing: outsourced work on the project panel", () => {
  beforeAll(async () => {
    c = await setupPurchase(db);
    const [src] = await db.select().from(s.crmSources).limit(1);
    const [stage] = await db.select().from(s.crmStages).limit(1);
    leadId = (await db.insert(s.leads).values({ leadNo: "DEMO/ENQ/OS", fy: "2026-27", seq: 1, title: "Demo enquiry", companyName: "Demo Co", contactName: "Demo Contact", sourceId: src.id, stageId: stage.id }).returning({ id: s.leads.id }))[0].id;
    projectId = await newProject("DEMO-OS-1", leadId);
    otherProjectId = await newProject("DEMO-OS-2", crypto.randomUUID());
    const [vendor] = await db.insert(s.vendors).values({ name: "Demo outsourcing vendor" }).returning({ id: s.vendors.id });
    const req = async (no: string, deptCode: string, by: string, link: { projectId?: string; leadId?: string }) =>
      (await db.insert(purRequests).values({ requestNo: no, deptCode, requestedBy: by, requestedByName: "Demo", title: `Demo work ${no}`, status: "APPROVED", ...link }).returning({ id: purRequests.id }))[0].id;
    ids.env = await req("DEMO-PR-1", "ENV", c.hod, { projectId });
    ids.ppf = await req("DEMO-PR-2", "PPF", c.hodOther, { projectId });
    ids.other = await req("DEMO-PR-3", "ENV", c.hod, { projectId: otherProjectId });
    ids.viaLead = await req("DEMO-PR-4", "ENV", c.hod, { leadId }); // named by the enquiry number, before the project existed
    const [quote] = await db.insert(purQuotes).values({ requestId: ids.env, vendorId: vendor.id, basePaise: 800000 }).returning({ id: purQuotes.id });
    const [pcs] = await db
      .insert(purPcs)
      .values({ pcsNo: "DEMO-PCS-1", requestId: ids.env, status: "APPROVED", chosenQuoteId: quote.id, customerName: "Demo customer", projectCostPaise: 1000000, vendorCostPaise: 800000, acdriCostPaise: 200000 })
      .returning({ id: purPcs.id });
    await db.insert(purOrders).values({ poNo: "DEMO-PO-1", requestId: ids.env, pcsId: pcs.id, vendorId: vendor.id, deptCode: "ENV", status: "APPROVED", totalPaise: 944000 });
  }, 240_000);
  afterAll(() => pool.end());

  it("files are kept with a vendor's order: added once, opened by Purchase people of its department, taken off with a reason", async () => {
    const [o] = await db.select().from(purOrders).where(eq(purOrders.poNo, "DEMO-PO-1"));
    const [f] = await db.insert(s.files).values({ kind: "CRM", blobPath: "demo/signed.pdf", fileName: "signed.pdf", size: 10, mime: "application/pdf" }).returning();
    await expect(addOrderFiles(db, o.id, [crypto.randomUUID()], c.purchase)).rejects.toThrow(/could not be found/);
    expect(await addOrderFiles(db, o.id, [f.id, f.id], c.purchase)).toEqual({ added: 1 });
    await expect(addOrderFiles(db, o.id, [f.id], c.purchase)).rejects.toThrow(/choose a file/);
    const head = (dept: string) => ({ ...userAs("HOD", crypto.randomUUID(), { allDepartments: false, departments: [dept] }), teamMemberId: "" });
    expect(await mayOpenPurchaseFile(db, head("PPF"), f.id)).toBe(false);
    expect(await mayOpenPurchaseFile(db, head("ENV"), f.id)).toBe(true);
    await expect(removeOrderFile(db, o.id, f.id, "", c.purchase)).rejects.toThrow();
    await removeOrderFile(db, o.id, f.id, "The wrong file was added", c.purchase);
    expect((await db.select().from(purOrders).where(eq(purOrders.id, o.id)))[0].fileIds).toEqual([]);
    expect(await mayOpenPurchaseFile(db, head("ENV"), f.id)).toBeNull();
  });

  it("lists the requests of the project and of its enquiry, with the statement and the orders", async () => {
    const rows = await outsourcedOnProject(db, { projectId, leadId });
    expect(rows.map((r) => r.requestNo)).toEqual(["DEMO-PR-1", "DEMO-PR-2", "DEMO-PR-4"]);
    const first = rows[0];
    expect(first.pcs).toMatchObject({ pcsNo: "DEMO-PCS-1", vendorName: "Demo outsourcing vendor", customerName: "Demo customer", projectCostPaise: 1000000, vendorCostPaise: 800000, acdriCostPaise: 200000 });
    expect(first.orders).toEqual([expect.objectContaining({ poNo: "DEMO-PO-1", vendorName: "Demo outsourcing vendor", totalPaise: 944000, status: "APPROVED" })]);
    expect(rows[1].pcs).toBeNull();
    expect(rows[1].orders).toEqual([]);
  });

  it("a project without any linked request has none, and another project's request stays out", async () => {
    expect((await outsourcedOnProject(db, { projectId: otherProjectId, leadId: null })).map((r) => r.requestNo)).toEqual(["DEMO-PR-3"]);
    expect(await outsourcedOnProject(db, { projectId: crypto.randomUUID(), leadId: null })).toEqual([]);
  });

  const panel = (opts: Parameters<typeof getProjectInvoicingPanel>[2]) => getProjectInvoicingPanel({ id: projectId, quotationId: null }, [], opts);

  it("the panel shows what the person may see in Purchase", async () => {
    const all = await panel({ outsourced: { leadId, scope: requestScopeOf(userAs("Admin", c.admin)) } });
    expect(all.outsourced?.map((r) => r.requestNo)).toEqual(["DEMO-PR-1", "DEMO-PR-2", "DEMO-PR-4"]);
    // The head of the ENV department sees the requests of ENV (his own department) but not the PPF one.
    const hod = await panel({ outsourced: { leadId, scope: requestScopeOf(userAs("HOD", c.hod, { allDepartments: false, departments: ["ENV"] })) } });
    expect(hod.outsourced?.map((r) => r.requestNo)).toEqual(["DEMO-PR-1", "DEMO-PR-4"]);
  });

  it("nothing for a person without Purchase, a limited panel, or when Purchase is off", async () => {
    expect((await panel({ outsourced: { leadId, scope: requestScopeOf(userAs("Operator", c.hod)) } })).outsourced).toBeNull();
    expect((await panel({ limited: true, outsourced: { leadId, scope: requestScopeOf(userAs("Admin", c.admin)) } })).outsourced).toBeNull();
    expect((await panel({})).outsourced).toBeNull();
  });

  it("only reads: the Purchase rows are as they were", async () => {
    const before = await db.select().from(purPcs);
    await panel({ outsourced: { leadId, scope: requestScopeOf(userAs("Admin", c.admin)) } });
    expect(await db.select().from(purPcs)).toEqual(before);
  });
});
