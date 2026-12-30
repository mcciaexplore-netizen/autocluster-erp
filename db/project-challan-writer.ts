/**
 * Returnable challans of an outsourced job (Module 5): a challan OUT lists what is sent to the vendor, why and when it should be back;
 * a challan IN records what came back, line by line, against the challan OUT. The challan OUT shows "With the vendor", "Partly returned" or
 * "All returned" from what has come back. Challan numbers come from the pattern in Settings > Projects (nothing is numbered until it is
 * set); a number is never reused. Kept free of Next.js imports.
 */
import { and, asc, eq, inArray, ne } from "drizzle-orm";
import { lineProblem, outStatusFrom, returnedByItem } from "@/lib/projects/challan";
import { cleanReason } from "@/lib/reason";
import { todayInIndia } from "@/lib/tickets";
import { ordersForChallan } from "./challan-order-read";
import type { DB, Tx } from "./client";
import { completeStepsByKey, doerOf, recordEvent } from "./project-writer";
import { takeProjectNumber } from "./project-numbers";
import { UserFacingError } from "./quote-writer";
import { addVendorReports } from "./vendor-report-writer";
import { projectChallanItems, projectChallans, projects, vendors } from "./schema";

export const CHALLAN_ENTITY = "project_challan";
const isoDay = /^\d{4}-\d{2}-\d{2}$/;

export interface ChallanLineInput {
  description: string;
  quantity: number;
  unit: string;
  /** On a challan IN: the line of the challan OUT it brings back. */
  outItemId?: string | null;
}

export interface ChallanOutInput {
  projectId: string;
  /** Only without a purchase order; with one, the vendor is the order's. */
  vendorId: string | null;
  /** The vendor's approved purchase order for this job. */
  orderId?: string | null;
  /** Why the items go out without a purchase order (needed when there is none). */
  noOrderReason?: string;
  challanDate: string;
  purpose: string;
  expectedReturnOn: string | null;
  note: string;
  items: ChallanLineInput[];
}

function checkLines(items: ChallanLineInput[]) {
  if (!items.length) throw new UserFacingError("Please add at least one item.");
  if (items.length > 100) throw new UserFacingError("Please keep it to 100 items on one challan.");
  for (const [i, it] of items.entries()) {
    const p = lineProblem(it);
    if (p) throw new UserFacingError(`Item ${i + 1}: ${p}`);
    if (it.unit.length > 20) throw new UserFacingError(`Item ${i + 1}: please keep the unit under 20 characters.`);
  }
}

const clean = (v: string, max: number) => v.replace(/\s+/g, " ").trim().slice(0, max);

/** Recomputes a challan OUT's status from the challans IN that are not cancelled. */
export async function refreshOutStatus(tx: Tx, outId: string) {
  const [out] = await tx.select().from(projectChallans).where(eq(projectChallans.id, outId));
  if (!out || out.status === "CANCELLED") return;
  const items = await tx.select().from(projectChallanItems).where(eq(projectChallanItems.challanId, outId));
  const ins = await tx.select({ id: projectChallans.id }).from(projectChallans).where(and(eq(projectChallans.outChallanId, outId), ne(projectChallans.status, "CANCELLED")));
  const lines = ins.length ? await tx.select().from(projectChallanItems).where(inArray(projectChallanItems.challanId, ins.map((i) => i.id))) : [];
  const status = outStatusFrom(items.map((i) => ({ id: i.id, quantity: Number(i.quantity) })), returnedByItem(lines.map((l) => ({ outItemId: l.outItemId, quantity: Number(l.quantity) }))));
  if (status !== out.status) await tx.update(projectChallans).set({ status }).where(eq(projectChallans.id, outId));
}

export async function createChallanOut(db: DB, input: ChallanOutInput, userId: string, today: string = todayInIndia()) {
  if (!isoDay.test(input.challanDate)) throw new UserFacingError("Please choose the challan date.");
  if (input.challanDate > today) throw new UserFacingError("The challan date can't be in the future.");
  if (input.expectedReturnOn && (!isoDay.test(input.expectedReturnOn) || input.expectedReturnOn < input.challanDate)) throw new UserFacingError("The expected return date must be on or after the challan date.");
  const purpose = clean(input.purpose, 300);
  if (purpose.length < 3) throw new UserFacingError("Please write the purpose: why the items are being sent.");
  checkLines(input.items);
  return db.transaction(async (tx) => {
    const [p] = await tx.select().from(projects).where(eq(projects.id, input.projectId)).for("update");
    if (!p) throw new UserFacingError("This project could not be found.");
    if (!p.isOutsourced) throw new UserFacingError("Challans are for outsourced jobs. Mark the project as outsourced first.");
    if (p.status === "CANCELLED") throw new UserFacingError("This project was cancelled.");
    const [order] = input.orderId ? await ordersForChallan(tx, p, input.orderId) : [];
    if (input.orderId && !order) throw new UserFacingError("Please choose an approved purchase order made for this job.");
    const noOrder = order ? null : clean(input.noOrderReason ?? "", 500);
    if (noOrder !== null && noOrder.length < 5) throw new UserFacingError("Please choose the vendor's purchase order, or write why there is none (at least 5 letters).");
    const vendorId = order?.vendorId ?? input.vendorId;
    const [v] = vendorId ? await tx.select().from(vendors).where(eq(vendors.id, vendorId)) : [];
    if (!v || !v.isActive) throw new UserFacingError("Please choose the vendor from the list (Settings > Projects holds the vendor list).");
    const number = await takeProjectNumber(tx, "CHALLAN_OUT", p.deptCode, input.challanDate);
    const [c] = await tx
      .insert(projectChallans)
      .values({ projectId: p.id, direction: "OUT", number, challanDate: input.challanDate, vendorId: v.id, vendorName: v.name, purpose, expectedReturnOn: input.expectedReturnOn, orderId: order?.id ?? null, pcsId: order?.pcsId ?? null, noOrderReason: noOrder, status: "OPEN", note: clean(input.note, 1000) || null, createdBy: userId })
      .returning();
    await tx.insert(projectChallanItems).values(input.items.map((it, i) => ({ challanId: c.id, description: clean(it.description, 300), quantity: String(it.quantity), unit: it.unit.trim() || null, sortOrder: i })));
    const by = await doerOf(tx, userId);
    await recordEvent(tx, p.id, { kind: "CHALLAN", summary: `Challan out ${number}: ${input.items.length} ${input.items.length === 1 ? "item" : "items"} sent to ${v.name} (${purpose}), ${order ? `purchase order ${order.poNo}${order.pcsNo ? `, PCS ${order.pcsNo}` : ""}` : `no purchase order: ${noOrder}`}.`, by, entity: { type: CHALLAN_ENTITY, id: c.id }, data: { challanId: c.id, number } });
    await completeStepsByKey(tx, p.id, ["os_material_dispatch"], by, `Challan out ${number}.`);
    return { id: c.id, number };
  });
}

export interface ChallanInInput {
  outChallanId: string;
  challanDate: string;
  note: string;
  items: { outItemId: string; quantity: number }[];
  /** The vendor's report that came with the items (uploaded file ids). */
  reportFileIds?: string[];
}

export async function createChallanIn(db: DB, input: ChallanInInput, userId: string, today: string = todayInIndia()) {
  if (!isoDay.test(input.challanDate)) throw new UserFacingError("Please choose the date the items came back.");
  if (input.challanDate > today) throw new UserFacingError("The date can't be in the future.");
  const items = input.items.filter((i) => i.quantity > 0);
  if (!items.length) throw new UserFacingError("Please enter the quantity that came back for at least one item.");
  return db.transaction(async (tx) => {
    const [out] = await tx.select().from(projectChallans).where(eq(projectChallans.id, input.outChallanId)).for("update");
    if (!out || out.direction !== "OUT") throw new UserFacingError("The challan out could not be found.");
    if (out.status === "CANCELLED") throw new UserFacingError("That challan out was cancelled.");
    if (input.challanDate < out.challanDate) throw new UserFacingError("The items can't come back before the challan out date.");
    const outItems = await tx.select().from(projectChallanItems).where(eq(projectChallanItems.challanId, out.id)).orderBy(asc(projectChallanItems.sortOrder));
    const ins = await tx.select({ id: projectChallans.id }).from(projectChallans).where(and(eq(projectChallans.outChallanId, out.id), ne(projectChallans.status, "CANCELLED")));
    const earlier = ins.length ? await tx.select().from(projectChallanItems).where(inArray(projectChallanItems.challanId, ins.map((i) => i.id))) : [];
    const back = returnedByItem(earlier.map((l) => ({ outItemId: l.outItemId, quantity: Number(l.quantity) })));
    for (const it of items) {
      const o = outItems.find((x) => x.id === it.outItemId);
      if (!o) throw new UserFacingError("One of the items is not on the challan out.");
      if (!Number.isFinite(it.quantity) || Math.round(it.quantity * 1000) / 1000 !== it.quantity) throw new UserFacingError(`${o.description}: please check the quantity (at most 3 decimals).`);
      const left = Math.round((Number(o.quantity) - (back.get(o.id) ?? 0)) * 1000) / 1000;
      if (it.quantity > left) throw new UserFacingError(`${o.description}: only ${left} ${o.unit ?? ""} is still with the vendor.`.replace(/\s+\./, "."));
    }
    const [p] = await tx.select().from(projects).where(eq(projects.id, out.projectId));
    const number = await takeProjectNumber(tx, "CHALLAN_IN", p?.deptCode ?? null, input.challanDate);
    const [c] = await tx
      .insert(projectChallans)
      .values({ projectId: out.projectId, direction: "IN", number, challanDate: input.challanDate, vendorId: out.vendorId, vendorName: out.vendorName, purpose: out.purpose, outChallanId: out.id, status: "RECEIVED", note: clean(input.note, 1000) || null, createdBy: userId })
      .returning();
    await tx.insert(projectChallanItems).values(
      items.map((it, i) => {
        const o = outItems.find((x) => x.id === it.outItemId)!;
        return { challanId: c.id, description: o.description, quantity: String(it.quantity), unit: o.unit, outItemId: o.id, sortOrder: i };
      }),
    );
    await refreshOutStatus(tx, out.id);
    const by = await doerOf(tx, userId);
    await recordEvent(tx, out.projectId, { kind: "CHALLAN", summary: `Challan in ${number}: ${items.length} ${items.length === 1 ? "item" : "items"} came back from ${out.vendorName} (against challan out ${out.number}).`, by, entity: { type: CHALLAN_ENTITY, id: c.id }, data: { challanId: c.id, number, outId: out.id } });
    if (input.reportFileIds?.length) await addVendorReports(tx, { projectId: out.projectId, fileIds: input.reportFileIds, challanId: c.id }, userId);
    return { id: c.id, number };
  });
}

/** Cancels a challan made by mistake (with a reason). A challan out that has items back against it can't be cancelled until those are. */
export async function cancelChallan(db: DB, challanId: string, userId: string, reason: string) {
  const why = cleanReason(reason);
  if (!why.ok) throw new UserFacingError(why.message);
  return db.transaction(async (tx) => {
    const [c] = await tx.select().from(projectChallans).where(eq(projectChallans.id, challanId)).for("update");
    if (!c) throw new UserFacingError("This challan could not be found.");
    if (c.status === "CANCELLED") throw new UserFacingError("This challan is already cancelled.");
    if (c.direction === "OUT") {
      const back = await tx.select({ n: projectChallans.number }).from(projectChallans).where(and(eq(projectChallans.outChallanId, c.id), ne(projectChallans.status, "CANCELLED")));
      if (back.length) throw new UserFacingError(`Items have come back against this challan (${back.map((b) => b.n).join(", ")}). Cancel those first.`);
    }
    await tx.update(projectChallans).set({ status: "CANCELLED", cancelledAt: new Date(), cancelReason: why.reason }).where(eq(projectChallans.id, challanId));
    if (c.direction === "IN" && c.outChallanId) await refreshOutStatus(tx, c.outChallanId);
    const by = await doerOf(tx, userId);
    await recordEvent(tx, c.projectId, { kind: "CHALLAN", summary: `Challan ${c.direction === "OUT" ? "out" : "in"} ${c.number} was cancelled. Its number will not be used again.`, reason: why.reason, by, entity: { type: CHALLAN_ENTITY, id: challanId }, data: { challanId, number: c.number } });
    return { number: c.number };
  });
}
