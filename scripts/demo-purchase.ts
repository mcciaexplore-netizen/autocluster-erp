/**
 * Demo data for Purchase (Module 8): "Demo ..." vendors in every state (draft, waiting for approval, approved, rejected, and one that is
 * only a name on the Projects list), purchase requests in every state (draft, waiting, approved, rejected, and one that became an order),
 * a PCS that compares three suppliers, an order that is partly received, and an emergency receipt within the limit (made out to an approved vendor, as the rule is). Every vendor, item and
 * person is made up (phones 90001 0xxxx, emails on .example). Run from loadModuleDemos (scripts/demo-modules.ts), after the Lab demo.
 *
 * Safe to run again (see scripts/demo-kit.ts): each vendor is found by its name, each item by its name, each request by its title, the
 * PCS by its request, the order by its request, the receipt by its order, the emergency receipt by its challan number. Nothing it did not
 * make is changed. The four number patterns are filled only while none of the four has anything in it, as a DEMO choice so the demo
 * documents can be numbered (a real database leaves them empty until ACDRI decides, in Settings > Purchase). The band table, the PCS limit and
 * the emergency limit are never touched.
 */
import { and, eq, sql } from "drizzle-orm";
import type { DB } from "../db/client";
import "../db/flow-hooks";
import { decideFlow } from "../db/flow-writer";
import { createItem } from "../db/inv-master-writer";
import { loadDirectory } from "../db/org-writer";
import { acceptGrn, askEmergencyGrn, createGrn } from "../db/purchase-grn-writer";
import { askOrder, createOrder } from "../db/purchase-order-writer";
import { askPcs, saveQuote, savePcs } from "../db/purchase-pcs-writer";
import { askRequest, saveRequest } from "../db/purchase-request-writer";
import { saveSeries } from "../db/purchase-settings-writer";
import { askVendorApproval, saveVendorProfile } from "../db/purchase-vendor-writer";
import * as s from "../db/schema";
import { purGrns, purNumberSeries, purOrderLines, purOrders, purPcs, purRequests } from "../db/schema-purchase";
import { emptyGrnInput } from "../lib/purchase/grn";
import { numberProblem, SERIES, type Series } from "../lib/purchase/numbers";
import { emptyOrderInput } from "../lib/purchase/orders";
import { emptyQuoteInput, emptyPcsInput } from "../lib/purchase/pcs";
import { emptyRequestInput } from "../lib/purchase/requests";
import { emptyVendorInput } from "../lib/purchase/vendors";
import { addDays, todayInIndia } from "../lib/tickets";
import { EMPTY_ITEM_FORM } from "../lib/validation/inventory";
import { DemoRun, runFor } from "./demo-kit";

/** The demo choice for the four number patterns (only while none has been chosen). */
const DEMO_SERIES: Record<Series, string> = { REQUEST: "DEMO-PR", PCS: "DEMO-PCS", PO: "DEMO-PO", GRN: "DEMO-GRN" };

const V = {
  bright: "Demo Bright Fasteners",
  metro: "Demo Metro Packaging",
  precision: "Demo Precision Tools",
  solvent: "Demo Solvent House",
  quick: "Demo Quick Chemicals",
  late: "Demo Late Logistics",
  draft: "Demo Draft Traders",
  plain: "Demo Corner Shop",
};
const ITEMS = { bolt: "Demo Purchase Bolt M8", gasket: "Demo Purchase Gasket", solvent: "Demo Purchase Solvent" };
const R = {
  converted: "Demo request: fasteners for the test rig",
  approved: "Demo request: cleaning solvent",
  waiting: "Demo request: lab coats",
  rejected: "Demo request: office chairs",
  draft: "Demo request: shelving",
};
const EMERGENCY_CHALLAN = "DEMO-EMG-01";

const openFlow = async (db: DB, kind: string, id: string) =>
  (await db.select().from(s.flowRequests).where(sql`${s.flowRequests.subjectKind} = ${kind} and ${s.flowRequests.subjectId} = ${id} and ${s.flowRequests.status} = 'WAITING'`))[0];

export async function loadPurchaseDemo(db: DB, log: (m: string) => void, run?: DemoRun) {
  const kit = runFor(db, log, run);
  const from = { ...kit.counts };
  const dir = await loadDirectory(db);
  const purchase = dir.levelHolders.get(9)?.[0];
  const store = dir.levelHolders.get(8)?.[0];
  const accounts = dir.levelHolders.get(11)?.[0];
  const admin = dir.levelHolders.get(10)?.[0] ?? dir.agm[0];
  const agm = dir.agm[0];
  const hod = dir.heads.get("ENV")?.[0];
  if (!purchase || !store || !accounts || !agm || !hod || !admin) return void kit.skip("purchase:all", "Purchase demo", "the demo people (Purchase, Store, Finance, the AGM, the head of ENV) are missing");
  if (!(dir.levelHolders.get(4) ?? []).includes(hod)) return void kit.skip("purchase:all", "Purchase demo", "the head of ENV does not hold Level 4");
  const today = todayInIndia();

  // ---- The four number patterns: a DEMO choice, only while nothing has been chosen -----------------------------------------------------
  const rows = await db.select().from(purNumberSeries);
  const chosen = rows.some((r) => (r.prefix ?? "").trim() || (r.scope ?? "").trim() || (r.reset ?? "").trim());
  await kit.piece("purchase:numbering", `number patterns of the four documents (${chosen ? "already chosen, left as they are" : "none chosen yet"})`, async () => chosen, async () => {
    for (const series of SERIES) await saveSeries(db, series, { prefix: DEMO_SERIES[series], pattern: "{prefix}/{fy}/{seq4}", scope: "INSTITUTE", reset: "YEAR" }, admin);
  });
  // Without all four numbers ready (someone chose them half-way) the documents cannot be made.
  const numbering = kit.stateOf("purchase:numbering");
  const after = await db.select().from(purNumberSeries);
  const ready = numbering === "would-add" || SERIES.every((k) => {
    const r = after.find((x) => x.series === k);
    return !!r && numberProblem(k, { prefix: r.prefix ?? "", pattern: r.pattern, scope: r.scope, reset: r.reset }) === null;
  });
  if (!ready) return void kit.skip("purchase:all", "Purchase demo", "the number patterns in Settings > Purchase are not complete, so no document can be numbered");

  // ---- Items ---------------------------------------------------------------------------------------------------------------------------
  const [cat] = await db.select().from(s.invCategories).limit(1);
  // The unit "pcs" when the list has it (bolts and gaskets are counted), otherwise the first one.
  const units = await db.select().from(s.invUnits);
  const unit = units.find((u) => /^(pcs|nos|pieces?)$/i.test(u.name.trim())) ?? units[0];
  if (!cat || !unit) return void kit.skip("purchase:all", "Purchase demo", "Inventory has no item group or unit");
  const itemId = async (name: string) => (await db.select({ id: s.invItems.id }).from(s.invItems).where(eq(s.invItems.name, name)))[0]?.id ?? null;
  for (const name of Object.values(ITEMS)) {
    await kit.piece(`purchase:item:${name}`, `item "${name}"`, async () => !!(await itemId(name)), async () => {
      await createItem(db, { ...EMPTY_ITEM_FORM, name, categoryId: cat.id, unitId: unit.id });
    });
  }

  // ---- Vendors in every state ----------------------------------------------------------------------------------------------------------
  const vendorId = async (name: string) => (await db.select({ id: s.vendors.id }).from(s.vendors).where(eq(s.vendors.name, name)))[0]?.id ?? null;
  const vendorForm = (name: string, n: number, what: string) => ({
    ...emptyVendorInput(),
    name,
    phone: `90001 06${String(n).padStart(3, "0")}`,
    email: `sales@${name.toLowerCase().replace(/[^a-z]+/g, "-").replace(/^-|-$/g, "")}.example`,
    address: "Demo Industrial Estate, Pune",
    contactPerson: "Demo Contact",
    scopeOfSupply: what,
    termsPayment: "30 days from receipt",
  });
  /** One vendor: its profile, then (when `ask`) the request for approval, then (when `answer`) the answer of the AGM and Finance. */
  const vendor = (key: keyof typeof V, n: number, what: string, ask: boolean, answer: "APPROVE" | "REJECT" | null) =>
    kit.piece(`purchase:vendor:${key}`, `vendor "${V[key]}"`, async () => !!(await vendorId(V[key])), async () => {
      const { id } = await saveVendorProfile(db, null, vendorForm(V[key], n, what), [{ label: what, categoryId: null }], purchase);
      if (!ask) return;
      await askVendorApproval(db, id, purchase, `Needed for ${what.toLowerCase()}.`);
      if (!answer) return;
      const r = await openFlow(db, "purchase_vendor", id);
      if (answer === "REJECT") return void (await decideFlow(db, r.id, agm, "REJECT", "Not needed: we already have two suppliers for this."));
      await decideFlow(db, r.id, agm, "APPROVE", `The vendor is needed for ${what.toLowerCase()}.`);
      await decideFlow(db, r.id, accounts, "APPROVE", "Fine from the accounts side.");
    });
  await vendor("bright", 1, "Fasteners", true, "APPROVE");
  await vendor("metro", 2, "Packaging material", true, "APPROVE");
  await vendor("precision", 3, "Hand tools", true, "APPROVE");
  await vendor("solvent", 8, "Cleaning solvents", true, "APPROVE");
  await vendor("quick", 4, "Cleaning chemicals", true, null); // waiting for approval
  await vendor("late", 5, "Transport", true, "REJECT");
  await vendor("draft", 6, "Stationery", false, null); // still a draft
  // A vendor that exists only as a name (on the Projects list): no Purchase profile at all.
  await kit.piece("purchase:vendor:plain", `vendor "${V.plain}" (only a name, no Purchase details)`, async () => !!(await vendorId(V.plain)), async () => {
    await db.insert(s.vendors).values({ name: V.plain, phone: "90001 06007", email: "shop@demo-corner-shop.example", isActive: true });
  });

  // ---- Purchase requests in every state ------------------------------------------------------------------------------------------------
  const requestId = async (title: string) => (await db.select({ id: purRequests.id }).from(purRequests).where(eq(purRequests.title, title)))[0]?.id ?? null;
  const requestForm = async (title: string, estimated: string, lines: { item?: string; description: string; quantity: string; unit: string }[]) => ({
    ...emptyRequestInput(),
    deptCode: "ENV",
    title,
    reason: "Needed for the demo work of the department.",
    estimated,
    lines: await Promise.all(lines.map(async (l) => ({ itemId: l.item ? await itemId(l.item) : null, description: l.description, quantity: l.quantity, unit: l.unit }))),
  });
  /** Row 12: asked by the head of the department; Finance, then the AGM, decide. */
  const request = (key: string, title: string, estimated: string, lines: Parameters<typeof requestForm>[2], end: "NONE" | "ASK" | "APPROVE" | "REJECT", needs: string[] = []) =>
    kit.piece(`purchase:request:${key}`, `purchase request "${title}"`, async () => !!(await requestId(title)), async () => {
      const { id } = await saveRequest(db, null, await requestForm(title, estimated, lines), hod);
      if (end === "NONE") return;
      await askRequest(db, id, hod, "Needed for the demo work of the department.");
      if (end === "ASK") return;
      const r = await openFlow(db, "purchase_request", id);
      if (end === "REJECT") return void (await decideFlow(db, r.id, accounts, "REJECT", "There is no budget for this in the demo year."));
      await decideFlow(db, r.id, accounts, "APPROVE", "Within the budget.");
      await decideFlow(db, r.id, agm, "APPROVE", "Go ahead.");
    }, needs);
  const needItems = Object.values(ITEMS).map((n) => `purchase:item:${n}`);
  await request("converted", R.converted, "3500", [{ item: ITEMS.bolt, description: ITEMS.bolt, quantity: "100", unit: "" }, { item: ITEMS.gasket, description: ITEMS.gasket, quantity: "40", unit: "" }], "APPROVE", needItems);
  await request("approved", R.approved, "1500", [{ item: ITEMS.solvent, description: ITEMS.solvent, quantity: "20", unit: "" }], "APPROVE", needItems);
  await request("waiting", R.waiting, "6000", [{ description: "Demo lab coats", quantity: "12", unit: "nos" }], "ASK");
  await request("rejected", R.rejected, "45000", [{ description: "Demo office chairs", quantity: "6", unit: "nos" }], "REJECT");
  await request("draft", R.draft, "8000", [{ description: "Demo storage shelves", quantity: "2", unit: "nos" }], "NONE");

  // ---- A PCS that compares three suppliers; the lowest price before GST is chosen -------------------------------------------------------------
  const quoted = [
    { v: V.bright, base: "9500", freight: "300", days: "30" },
    { v: V.metro, base: "10200", freight: "0", days: "45" },
    { v: V.precision, base: "9700", freight: "400", days: "30" },
  ];
  const pcsKey = "purchase:pcs:converted";
  await kit.piece(
    pcsKey,
    `quotations and the PCS of "${R.converted}" (three suppliers)`,
    async () => {
      const req = await requestId(R.converted);
      return !!req && !!(await db.select({ id: purPcs.id }).from(purPcs).where(eq(purPcs.requestId, req)))[0];
    },
    async () => {
      const req = (await requestId(R.converted))!;
      const made: string[] = [];
      for (const q of quoted) made.push((await saveQuote(db, req, null, { ...emptyQuoteInput(), vendorId: (await vendorId(q.v))!, base: q.base, freight: q.freight, paymentDays: q.days, warrantyMonths: "12", leadWeeks: "2", remark: "Demo quotation" }, purchase)).id);
      const pcs = await savePcs(db, req, { ...emptyPcsInput(), chosenQuoteId: made[0], remark: "The first supplier has the lowest price before GST." }, purchase);
      await askPcs(db, req, purchase, "Three quotations compared; the lowest price before GST is chosen.");
      const r = await openFlow(db, "purchase_pcs", pcs.id);
      await decideFlow(db, r.id, hod, "APPROVE", "The comparison looks right.");
      await decideFlow(db, r.id, agm, "APPROVE", "Go ahead with this supplier.");
    },
    ["purchase:request:converted", "purchase:vendor:bright", "purchase:vendor:metro", "purchase:vendor:precision"],
  );

  // ---- The order made from it, partly received ------------------------------------------------------------------------------------------
  const orderOf = async () => {
    const req = await requestId(R.converted);
    return req ? (await db.select().from(purOrders).where(eq(purOrders.requestId, req)))[0] ?? null : null;
  };
  const orderKey = "purchase:order:converted";
  await kit.piece(
    orderKey,
    `purchase order from "${R.converted}"`,
    async () => !!(await orderOf()),
    async () => {
      const req = (await requestId(R.converted))!;
      const { id } = await createOrder(
        db,
        req,
        {
          ...emptyOrderInput(),
          vendorId: (await vendorId(V.bright))!,
          deliveryDate: addDays(today, 10),
          paymentTerms: "30 days from receipt",
          deliveryTerms: "Delivered to the Store",
          lines: [
            { id: null, itemId: await itemId(ITEMS.bolt), description: "", quantity: "100", unit: "", rate: "12.50", taxPct: "18", deliveryDate: "" },
            { id: null, itemId: await itemId(ITEMS.gasket), description: "", quantity: "40", unit: "", rate: "35", taxPct: "18", deliveryDate: "" },
          ],
        },
        purchase,
      );
      await askOrder(db, id, purchase, "The goods are needed for the test rig.");
      const r = await openFlow(db, "purchase_order", id);
      await decideFlow(db, r.id, hod, "APPROVE", "The order looks right.");
      await decideFlow(db, r.id, agm, "APPROVE", "Go ahead with this order.");
    },
    [pcsKey],
  );

  await kit.piece(
    "purchase:grn:converted",
    "goods receipt of 60 of the 100 bolts (the order stays open)",
    async () => {
      const o = await orderOf();
      return !!o && !!(await db.select({ id: purGrns.id }).from(purGrns).where(eq(purGrns.orderId, o.id)))[0];
    },
    async () => {
      const o = (await orderOf())!;
      const lines = await db.select().from(purOrderLines).where(eq(purOrderLines.orderId, o.id)).orderBy(purOrderLines.lineNo);
      const { id } = await createGrn(
        db,
        {
          ...emptyGrnInput(today),
          orderId: o.id,
          vendorId: o.vendorId,
          deptCode: o.deptCode,
          challanNo: "DEMO-CH-101",
          challanDate: today,
          inspectionResult: "PASSED",
          inspectionRemark: "Checked on receipt: the first lot is in order.",
          lines: [{ orderLineId: lines[0].id, itemId: null, description: "", unit: "", receivedQty: "60", acceptedQty: "", rejectedQty: "", rate: "", batchNo: "", expiryDate: "" }],
        },
        store,
      );
      await acceptGrn(db, id, store);
    },
    [orderKey],
  );

  // ---- An emergency receipt without an order, within the limit (row 11: the head of the department, then Finance) -----------------------
  const [limitRow] = await db.select({ limit: s.settings.emergencyReceiptLimit }).from(s.settings).where(eq(s.settings.id, 1));
  const limit = limitRow?.limit ?? 5000;
  if (limit < 1000) {
    kit.skip("purchase:grn:emergency", "emergency goods receipt", `the limit in Settings is Rs ${limit}, below the Rs 1,000 of the demo receipt`);
  } else {
    await kit.piece(
      "purchase:grn:emergency",
      `emergency goods receipt ${EMERGENCY_CHALLAN} (10 bottles of solvent, Rs 1,000)`,
      async () => !!(await db.select({ id: purGrns.id }).from(purGrns).where(and(eq(purGrns.emergency, true), eq(purGrns.challanNo, EMERGENCY_CHALLAN))))[0],
      async () => {
        const { id } = await createGrn(
          db,
          {
            ...emptyGrnInput(today),
            orderId: null,
            vendorId: (await vendorId(V.solvent))!,
            deptCode: "ENV",
            challanNo: EMERGENCY_CHALLAN,
            challanDate: today,
            inspectionResult: "PASSED",
            note: "The solvent ran out in the middle of a test and the supplier of the order could not deliver the same day.",
            lines: [{ orderLineId: null, itemId: await itemId(ITEMS.solvent), description: "", unit: "", receivedQty: "10", acceptedQty: "", rejectedQty: "", rate: "100", batchNo: "", expiryDate: "" }],
          },
          store,
        );
        await askEmergencyGrn(db, id, store, "The solvent ran out in the middle of a test.");
        const r = await openFlow(db, "purchase_grn", id);
        await decideFlow(db, r.id, hod, "APPROVE", "It was needed at once.");
        await decideFlow(db, r.id, accounts, "APPROVE", "Within the emergency limit.");
      },
      ["purchase:vendor:solvent", `purchase:item:${ITEMS.solvent}`],
    );
  }

  log(kit.summary("Purchase demo", from));
}
