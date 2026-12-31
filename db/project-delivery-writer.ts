/**
 * Material out / delivery (Module 5, step 26): the delivery challan, its date and who sent it. Whether the report and the invoice were shared
 * is shown from their own steps (Modules 6 and 7 fill them in later). Numbers come from the pattern in Settings > Projects. Kept free of Next.js imports.
 */
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { cleanReason } from "@/lib/reason";
import { todayInIndia } from "@/lib/tickets";
import type { DB, Tx } from "./client";
import { returnedInward, stillHere } from "./inward-return-read";
import { issuedReportsFor } from "./invoicing-outbox-writer";
import { completeStepsByKey, doerOf, recordEvent } from "./project-writer";
import { takeProjectNumber } from "./project-numbers";
import { UserFacingError } from "./quote-writer";
import { appUsers, inwardEntries, inwardItems, inwardReturns, invoiceDocs, projectDeliveries, projects } from "./schema";

export const DELIVERY_ENTITY = "project_delivery";
const isoDay = /^\d{4}-\d{2}-\d{2}$/;

export interface DeliveryInput {
  projectId: string;
  deliveredOn: string;
  /** app_users.id of who sent it; empty = the person recording it. */
  sentBy: string | null;
  itemsNote: string;
  note: string;
  /** The customer's returnable material that goes back with this delivery (inward_items.id and how much). */
  returns?: { itemId: string; quantity: number }[];
  /** The raised invoices (invoice_docs.id) and issued test reports (lab_reports.id) that go with it. */
  sentWithIds?: string[];
}

export type SentWith = { kind: "INVOICE" | "REPORT"; id: string; number: string };

/** What can go with a delivery of this project: its raised tax invoices and its issued test reports. */
export async function sendableOn(db: DB | Tx, projectId: string, invoices = true): Promise<SentWith[]> {
  const [docs, reports] = await Promise.all([
    invoices ? db.select({ id: invoiceDocs.id, number: invoiceDocs.number }).from(invoiceDocs).where(and(eq(invoiceDocs.projectId, projectId), eq(invoiceDocs.kind, "TAX"), eq(invoiceDocs.status, "RAISED"))).orderBy(asc(invoiceDocs.number)) : Promise.resolve([]),
    issuedReportsFor(db, projectId),
  ]);
  return [...docs.map((d) => ({ kind: "INVOICE" as const, id: d.id, number: d.number ?? "" })), ...reports.map((r) => ({ kind: "REPORT" as const, id: r.id, number: r.number }))];
}

export async function recordDelivery(db: DB, input: DeliveryInput, userId: string, today: string = todayInIndia()) {
  if (!isoDay.test(input.deliveredOn)) throw new UserFacingError("Please choose the delivery date.");
  if (input.deliveredOn > today) throw new UserFacingError("The delivery date can't be in the future.");
  const returns = input.returns ?? [];
  if (new Set(returns.map((r) => r.itemId)).size !== returns.length) throw new UserFacingError("The same returned item is listed twice.");
  const typedNote = input.itemsNote.replace(/\s+/g, " ").trim().slice(0, 1000);
  if (typedNote.length < 3 && !returns.length) throw new UserFacingError("Please write what was sent.");
  return db.transaction(async (tx) => {
    const [p] = await tx.select().from(projects).where(eq(projects.id, input.projectId)).for("update");
    if (!p) throw new UserFacingError("This project could not be found.");
    if (p.status === "CANCELLED") throw new UserFacingError("This project was cancelled.");
    const by = await doerOf(tx, userId);
    let sender = by;
    if (input.sentBy && input.sentBy !== userId) {
      const [u] = await tx.select({ id: appUsers.id, n: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, input.sentBy));
      if (!u) throw new UserFacingError("The person who sent it could not be found.");
      sender = { id: u.id, name: u.n };
    }
    // The entries are locked, so an entry can't be cancelled while its material goes out.
    const ids = returns.map((r) => r.itemId);
    const lines = ids.length
      ? await tx
          .select({ i: inwardItems, on: inwardEntries.receivedOn, number: inwardEntries.number, cancelledAt: inwardEntries.cancelledAt })
          .from(inwardItems)
          .innerJoin(inwardEntries, eq(inwardEntries.id, inwardItems.entryId))
          .where(and(inArray(inwardItems.id, ids), eq(inwardEntries.projectId, p.id)))
          .orderBy(asc(inwardItems.id))
          .for("update")
      : [];
    const gone = await returnedInward(tx, ids);
    const said: string[] = [];
    for (const r of returns) {
      const l = lines.find((x) => x.i.id === r.itemId);
      if (!l || l.cancelledAt || !l.i.returnable) throw new UserFacingError("One of the returned items is not returnable material of this project.");
      const what = `${l.i.description} (${l.number})`;
      if (!Number.isFinite(r.quantity) || r.quantity <= 0 || Math.round(r.quantity * 1000) / 1000 !== r.quantity) throw new UserFacingError(`${what}: please enter the quantity as a number above zero (at most 3 decimals).`);
      const left = stillHere(l.i.quantity, gone.get(r.itemId)?.quantity ?? 0);
      if (r.quantity > left) throw new UserFacingError(left > 0 ? `${what}: only ${left} is still here.` : `${what}: all of it has already gone back.`);
      if (input.deliveredOn < l.on) throw new UserFacingError(`${what}: it can't go back before it was received (${l.on}).`);
      said.push(`${r.quantity}${l.i.unit ? ` ${l.i.unit}` : ""} ${l.i.description} (${l.number})`);
    }
    const itemsNote = (typedNote.length < 3 ? `Returned: ${said.join(", ")}` : typedNote).slice(0, 1000);
    const wanted = [...new Set(input.sentWithIds ?? [])];
    const sentWith = wanted.length ? (await sendableOn(tx, p.id)).filter((x) => wanted.includes(x.id)) : [];
    if (sentWith.length !== wanted.length) throw new UserFacingError("An invoice or test report on the list is not a raised invoice or issued report of this project any more. Please refresh the page.");
    const number = await takeProjectNumber(tx, "DELIVERY", p.deptCode, input.deliveredOn);
    const [d] = await tx
      .insert(projectDeliveries)
      .values({ projectId: p.id, number, deliveredOn: input.deliveredOn, sentBy: sender.id, sentByName: sender.name, itemsNote, note: input.note.replace(/\s+/g, " ").trim().slice(0, 1000) || null, sentWith })
      .returning();
    if (returns.length) await tx.insert(inwardReturns).values(returns.map((r) => ({ inwardItemId: r.itemId, deliveryId: d.id, quantity: String(r.quantity) })));
    await recordEvent(tx, p.id, { kind: "DELIVERY", summary: `Material out: delivery challan ${number} on ${input.deliveredOn}, sent by ${sender.name}.${said.length ? ` Returned to the customer: ${said.join(", ")}.` : ""}`, by, entity: { type: DELIVERY_ENTITY, id: d.id }, data: { deliveryId: d.id, number } });
    await completeStepsByKey(tx, p.id, ["material_out"], by, `Delivery challan ${number}.`);
    return { id: d.id, number };
  });
}

/** Material was marked as returned by mistake: it counts as still here again. The delivery challan and its number stay. Needs a reason. */
export async function undoReturns(db: DB, deliveryId: string, userId: string, reason: string) {
  const why = cleanReason(reason);
  if (!why.ok) throw new UserFacingError(why.message);
  return db.transaction(async (tx) => {
    const [d] = await tx.select().from(projectDeliveries).where(eq(projectDeliveries.id, deliveryId)).for("update");
    if (!d) throw new UserFacingError("This delivery could not be found.");
    const undone = await tx.update(inwardReturns).set({ cancelledAt: new Date(), cancelReason: why.reason }).where(and(eq(inwardReturns.deliveryId, d.id), isNull(inwardReturns.cancelledAt))).returning({ id: inwardReturns.id });
    if (!undone.length) throw new UserFacingError("No material is marked as returned with this delivery.");
    const by = await doerOf(tx, userId);
    await recordEvent(tx, d.projectId, { kind: "DELIVERY", summary: `Delivery challan ${d.number}: the customer's material is marked as not returned again.`, reason: why.reason, by, entity: { type: DELIVERY_ENTITY, id: d.id }, data: { deliveryId: d.id, number: d.number } });
    return { number: d.number };
  });
}
