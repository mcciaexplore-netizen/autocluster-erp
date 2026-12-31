/**
 * Material a customer sends for a feasibility check, before there is a project (30 Dec 2026). It takes its number from the same inward register
 * as a project's material. When the enquiry's project opens, the entry joins that project with the same number; until then it can be sent back or
 * cancelled here. Kept free of Next.js imports.
 */
import { and, asc, eq, isNull } from "drizzle-orm";
import { cleanReason } from "@/lib/reason";
import { todayInIndia } from "@/lib/tickets";
import type { DB, Tx } from "./client";
import { logLeadEvent } from "./lead-writer";
import { checkInward, inwardFiles, type InwardInput } from "./project-inward-writer";
import { takeProjectNumber } from "./project-numbers";
import { doerOf, recordEvent, type Doer } from "./project-writer";
import { UserFacingError } from "./quote-writer";
import { appUsers, crmStages, inwardEntries, inwardItems, leadDepartments, leadInwards, leads, projects } from "./schema";

export type LeadInwardInput = Omit<InwardInput, "projectId"> & { leadId: string };

const HAS_PROJECT = "This enquiry has a project now. Record the material on the project.";

export async function recordLeadInward(db: DB, input: LeadInwardInput, userId: string, today: string = todayInIndia()) {
  checkInward(input, today);
  return db.transaction(async (tx) => {
    const [lead] = await tx.select().from(leads).where(and(eq(leads.id, input.leadId), isNull(leads.deletedAt))).for("update");
    if (!lead) throw new UserFacingError("This enquiry could not be found.");
    const [stage] = await tx.select({ type: crmStages.type }).from(crmStages).where(eq(crmStages.id, lead.stageId));
    if (stage?.type === "LOST") throw new UserFacingError("This enquiry is closed as lost. Reopen it first.");
    if ((await tx.select({ id: projects.id }).from(projects).where(eq(projects.leadId, lead.id))).length) throw new UserFacingError(HAS_PROJECT);
    let receiver = await doerOf(tx, userId);
    if (input.receivedBy && input.receivedBy !== userId) {
      const [u] = await tx.select({ id: appUsers.id, n: appUsers.fullName }).from(appUsers).where(eq(appUsers.id, input.receivedBy));
      if (!u) throw new UserFacingError("The person who received it could not be found.");
      receiver = { id: u.id, name: u.n };
    }
    const [dept] = await tx.select({ c: leadDepartments.deptCode }).from(leadDepartments).where(eq(leadDepartments.leadId, lead.id)).orderBy(asc(leadDepartments.deptCode)).limit(1);
    const number = await takeProjectNumber(tx, "INWARD", dept?.c ?? null, input.receivedOn);
    const items = input.items.map((it) => ({ description: it.description.replace(/\s+/g, " ").trim(), quantity: it.quantity, unit: it.unit.trim() || null, returnable: it.returnable, note: it.note?.trim() || null }));
    const [e] = await tx
      .insert(leadInwards)
      .values({ leadId: lead.id, number, receivedOn: input.receivedOn, receivedBy: receiver.id, receivedByName: receiver.name, note: input.note.replace(/\s+/g, " ").trim().slice(0, 1000) || null, fileIds: await inwardFiles(tx, input.fileIds), items, createdBy: userId })
      .returning({ id: leadInwards.id });
    await logLeadEvent(tx, lead.id, "MATERIAL", `Material received for a feasibility check: inward number ${number}, ${items.length} ${items.length === 1 ? "item" : "items"}, received by ${receiver.name} on ${input.receivedOn}.`, { leadInwardId: e.id });
    return { id: e.id, number };
  });
}

async function lockEntry(tx: Tx, id: string) {
  const [e] = await tx.select().from(leadInwards).where(eq(leadInwards.id, id)).for("update");
  if (!e) throw new UserFacingError("This entry could not be found.");
  if (e.cancelledAt) throw new UserFacingError("This entry is already cancelled.");
  if (e.inwardEntryId) throw new UserFacingError("This material is on the project now. Change it there.");
  if (e.returnedOn) throw new UserFacingError("This material was already sent back to the customer.");
  return e;
}

/** The customer gets the material back before any project exists (the check is over, or the enquiry was lost). */
export async function returnLeadInward(db: DB, id: string, returnedOn: string, userId: string, today: string = todayInIndia()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(returnedOn)) throw new UserFacingError("Please choose the date the material was sent back.");
  if (returnedOn > today) throw new UserFacingError("The date can't be in the future.");
  return db.transaction(async (tx) => {
    const e = await lockEntry(tx, id);
    if (returnedOn < e.receivedOn) throw new UserFacingError("The material can't go back before it was received.");
    const by = await doerOf(tx, userId);
    await tx.update(leadInwards).set({ returnedOn, returnedByName: by.name }).where(eq(leadInwards.id, id));
    await logLeadEvent(tx, e.leadId, "MATERIAL", `The material of inward number ${e.number} was sent back to the customer on ${returnedOn}.`, { leadInwardId: id });
    return { number: e.number };
  });
}

/** Cancels an entry made by mistake. The number stays used. */
export async function cancelLeadInward(db: DB, id: string, reason: string) {
  const why = cleanReason(reason);
  if (!why.ok) throw new UserFacingError(why.message);
  return db.transaction(async (tx) => {
    const e = await lockEntry(tx, id);
    await tx.update(leadInwards).set({ cancelledAt: new Date(), cancelReason: why.reason }).where(eq(leadInwards.id, id));
    await logLeadEvent(tx, e.leadId, "MATERIAL", `Inward entry ${e.number} was cancelled: ${why.reason}. Its number will not be used again.`, { leadInwardId: id });
    return { number: e.number };
  });
}

/**
 * When the enquiry's project opens: material that is still here joins it with its own number. What was sent back or cancelled stays on the enquiry.
 * The "Material In" step is not ticked: more may still come, and Store marks it.
 */
export async function joinLeadInwards(tx: Tx, leadId: string, projectId: string, by: Doer) {
  const rows = await tx.select().from(leadInwards).where(and(eq(leadInwards.leadId, leadId), isNull(leadInwards.cancelledAt), isNull(leadInwards.returnedOn), isNull(leadInwards.inwardEntryId))).orderBy(asc(leadInwards.createdAt));
  for (const r of rows) {
    const [e] = await tx.insert(inwardEntries).values({ projectId, number: r.number, receivedOn: r.receivedOn, receivedBy: r.receivedBy, receivedByName: r.receivedByName, note: r.note, fileIds: r.fileIds, createdBy: r.createdBy }).returning({ id: inwardEntries.id });
    await tx.insert(inwardItems).values(r.items.map((it, i) => ({ entryId: e.id, description: it.description, quantity: String(it.quantity), unit: it.unit, returnable: it.returnable, note: it.note, sortOrder: i })));
    await tx.update(leadInwards).set({ inwardEntryId: e.id }).where(eq(leadInwards.id, r.id));
    await recordEvent(tx, projectId, { kind: "INWARD", summary: `Material received for the feasibility check joined the project: inward number ${r.number}, received by ${r.receivedByName} on ${r.receivedOn}.`, by, data: { inwardId: e.id, number: r.number } });
  }
}
