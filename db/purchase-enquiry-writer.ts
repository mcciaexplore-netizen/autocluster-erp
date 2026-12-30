/**
 * Vendor enquiries (CRM workflow, Outsource case): Purchase asks several vendors at once whether they can do the work of an enquiry that is
 * flagged Outsource, and keeps each vendor's answer (can they do it, price, days, how long the price holds, a file).
 *
 *   - Nothing is bought here, so there is NO approval row. The answers are not a PCS: the PCS (approval row 13) is still the approval
 *     before a quotation uses a vendor's price.
 *   - Email is not connected yet: each vendor's question waits as "Waiting to be sent" with a print copy (PDF); the person marks it sent.
 *   - Several enquiries may be made for one enquiry (V1, V2, ...); each keeps its own question and vendors.
 * Kept free of Next.js imports. Who may call each function is decided by lib/actions/purchase-enquiries.ts.
 */
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import {
  allSaidNo,
  cleanEnquiryInput,
  cleanReplyInput,
  enquiryRef,
  FEASIBLE_LABEL,
  MAX_ENQUIRY_FILES,
  MAX_VENDORS,
  TOO_MANY_FILES,
  type Feasible,
  type NewEnquiryInput,
  type ReplyInput,
} from "@/lib/purchase/enquiries";
import { formatINR } from "@/lib/pricing";
import { todayInIndia } from "@/lib/tickets";
import type { DB, Tx } from "./client";
import { logLeadEvent } from "./lead-writer";
import { sendNotices } from "./notice-writer";
import { checkPurchaseFiles, needReason, nameOf, plain, purLog } from "./purchase-common";
import { UserFacingError } from "./quote-writer";
import { crmStages, files, leads, vendors } from "./schema";
import { purEnquiries, purEnquiryFiles, purEnquiryVendors } from "./schema-purchase";

/** The kind of record in the Activity log (the History pop-up of an enquiry finds its vendor enquiries by this). */
export const ENQUIRY_ENTITY = "pur_enquiry";

function leadRows(tx: Tx, leadId: string) {
  return tx
    .select({ id: leads.id, leadNo: leads.leadNo, isOutsourced: leads.isOutsourced, outsourcedBy: leads.outsourcedBy, stageType: crmStages.type })
    .from(leads)
    .innerJoin(crmStages, eq(crmStages.id, leads.stageId))
    .where(and(eq(leads.id, leadId), isNull(leads.deletedAt)));
}

/** Locks the enquiry while a vendor enquiry is made, so two people cannot take the same V number. */
async function lockLead(tx: Tx, leadId: string) {
  const [lead] = await leadRows(tx, leadId).for("update", { of: leads });
  if (!lead) throw new UserFacingError("This enquiry could not be found. It may have been removed.");
  return lead;
}

/** Reads the enquiry (its number and who moved it to Outsource) without locking it. */
async function readLead(tx: Tx, leadId: string) {
  const [lead] = await leadRows(tx, leadId);
  if (!lead) throw new UserFacingError("This enquiry could not be found. It may have been removed.");
  return lead;
}

async function lockEnquiry(tx: Tx, enquiryId: string) {
  const [e] = await tx.select().from(purEnquiries).where(eq(purEnquiries.id, enquiryId)).for("update");
  if (!e) throw new UserFacingError("This vendor enquiry could not be found.");
  return e;
}

function mustBeOpen(status: string) {
  if (status === "CLOSED") throw new UserFacingError("This vendor enquiry is closed. Start a new one to ask again.");
  if (status === "CANCELLED") throw new UserFacingError("This vendor enquiry was cancelled. Start a new one to ask again.");
}

async function activeVendors(tx: Tx, ids: string[]) {
  const rows = await tx.select({ id: vendors.id, name: vendors.name }).from(vendors).where(and(inArray(vendors.id, ids), eq(vendors.isActive, true)));
  if (rows.length !== ids.length) throw new UserFacingError("One of the vendors could not be found, or is switched off. Please choose again.");
  return rows;
}

/** Keeps uploaded design files with an enquiry (the usual checks: a file from the upload box, never a company's NDA or certificate). */
async function putFiles(tx: Tx, enquiryId: string, fileIds: string[], userId: string) {
  if (!fileIds.length) return;
  await checkPurchaseFiles(tx, fileIds, "One of the design files could not be found. Please upload it again.");
  await tx.insert(purEnquiryFiles).values(fileIds.map((fileId) => ({ enquiryId, fileId, addedBy: userId })));
}

/** Makes a vendor enquiry for an enquiry that is flagged Outsource: one question, sent to every chosen vendor. */
export async function createVendorEnquiry(db: DB, leadId: string, raw: NewEnquiryInput, userId: string): Promise<{ id: string; no: number; ref: string; vendorCount: number }> {
  const v = plain(() => cleanEnquiryInput(raw, todayInIndia()));
  return db.transaction(async (tx) => {
    const lead = await lockLead(tx, leadId);
    if (lead.stageType !== "OPEN") throw new UserFacingError("This enquiry is already won or lost, so vendors are not asked about it now.");
    if (!lead.isOutsourced) throw new UserFacingError("This enquiry does not need a vendor. The head of department decides that on its feasibility form (Feasible, with vendor help).");
    const picked = await activeVendors(tx, v.vendorIds);
    const [last] = await tx.select({ n: sql<number>`coalesce(max(${purEnquiries.no}), 0)::int` }).from(purEnquiries).where(eq(purEnquiries.leadId, leadId));
    const no = (last?.n ?? 0) + 1;
    const [row] = await tx.insert(purEnquiries).values({ leadId, no, question: v.question, replyBy: v.replyBy, createdBy: userId }).returning({ id: purEnquiries.id });
    await tx.insert(purEnquiryVendors).values(picked.map((p) => ({ enquiryId: row.id, vendorId: p.id })));
    await putFiles(tx, row.id, v.fileIds, userId);
    const ref = enquiryRef(lead.leadNo, no);
    const by = await nameOf(tx, userId);
    const names = picked.map((p) => p.name).join(", ");
    await purLog(tx, { type: ENQUIRY_ENTITY, id: row.id }, "vendor enquiry made", `${by} asked ${picked.length} vendor${picked.length === 1 ? "" : "s"} (${names}) whether they can do the work of ${lead.leadNo} (${ref})${v.fileIds.length ? `, with ${v.fileIds.length} design file${v.fileIds.length === 1 ? "" : "s"}` : ""}.`);
    await logLeadEvent(tx, leadId, "VENDOR_ENQUIRY", `Purchase asked ${picked.length} vendor${picked.length === 1 ? "" : "s"} if they can do the work (${ref}).`, { enquiryId: row.id, no });
    return { id: row.id, no, ref, vendorCount: picked.length };
  });
}

/** Adds more vendors to an enquiry that is still open (a vendor already asked is not asked twice). */
export async function addEnquiryVendors(db: DB, enquiryId: string, vendorIds: string[], userId: string): Promise<{ added: number }> {
  const ids = [...new Set(vendorIds ?? [])];
  if (!ids.length) throw new UserFacingError("Please choose at least one vendor to ask.");
  return db.transaction(async (tx) => {
    const e = await lockEnquiry(tx, enquiryId);
    mustBeOpen(e.status);
    const have = await tx.select({ id: purEnquiryVendors.vendorId }).from(purEnquiryVendors).where(eq(purEnquiryVendors.enquiryId, enquiryId));
    const haveIds = new Set(have.map((h) => h.id));
    const fresh = ids.filter((id) => !haveIds.has(id));
    if (!fresh.length) throw new UserFacingError("These vendors are already asked in this enquiry.");
    if (have.length + fresh.length > MAX_VENDORS) throw new UserFacingError(`Up to ${MAX_VENDORS} vendors can be asked in one enquiry.`);
    const picked = await activeVendors(tx, fresh);
    await tx.insert(purEnquiryVendors).values(picked.map((p) => ({ enquiryId, vendorId: p.id })));
    const lead = await readLead(tx, e.leadId);
    await purLog(tx, { type: ENQUIRY_ENTITY, id: enquiryId }, "vendors added", `${await nameOf(tx, userId)} also asked ${picked.map((p) => p.name).join(", ")} (${enquiryRef(lead.leadNo, e.no)}).`);
    return { added: picked.length };
  });
}

/** Adds design files (STEP, IGES, STL, drawings) to an enquiry that is still open. They go to every vendor of it. */
export async function addEnquiryFiles(db: DB, enquiryId: string, fileIds: string[], userId: string): Promise<{ added: number }> {
  return db.transaction(async (tx) => {
    const e = await lockEnquiry(tx, enquiryId);
    mustBeOpen(e.status);
    const have = new Set((await tx.select({ id: purEnquiryFiles.fileId }).from(purEnquiryFiles).where(eq(purEnquiryFiles.enquiryId, enquiryId))).map((f) => f.id));
    const fresh = [...new Set(fileIds ?? [])].filter((id) => !have.has(id));
    if (!fresh.length) throw new UserFacingError("Please choose a file to add.");
    if (have.size + fresh.length > MAX_ENQUIRY_FILES) throw new UserFacingError(TOO_MANY_FILES);
    await putFiles(tx, enquiryId, fresh, userId);
    const names = (await tx.select({ name: files.fileName }).from(files).where(inArray(files.id, fresh))).map((f) => f.name).join(", ");
    const lead = await readLead(tx, e.leadId);
    await purLog(tx, { type: ENQUIRY_ENTITY, id: enquiryId }, "design files added", `${await nameOf(tx, userId)} added ${names} to ${enquiryRef(lead.leadNo, e.no)}.`);
    return { added: fresh.length };
  });
}

/** Takes a design file off an enquiry that is still open, with a reason. The history keeps its name. */
export async function removeEnquiryFile(db: DB, enquiryId: string, fileId: string, userId: string, reason: string): Promise<{ name: string }> {
  const why = needReason(reason);
  return db.transaction(async (tx) => {
    const e = await lockEnquiry(tx, enquiryId);
    mustBeOpen(e.status);
    const gone = await tx.delete(purEnquiryFiles).where(and(eq(purEnquiryFiles.enquiryId, enquiryId), eq(purEnquiryFiles.fileId, fileId))).returning({ id: purEnquiryFiles.fileId });
    if (!gone.length) throw new UserFacingError("This file is not with the enquiry any more.");
    const [f] = await tx.select({ name: files.fileName }).from(files).where(eq(files.id, fileId));
    const lead = await readLead(tx, e.leadId);
    await purLog(tx, { type: ENQUIRY_ENTITY, id: enquiryId }, "design file removed", `${await nameOf(tx, userId)} removed ${f?.name ?? "a file"} from ${enquiryRef(lead.leadNo, e.no)}.`, why);
    return { name: f?.name ?? "File" };
  });
}

/** Marks the question as sent to the chosen vendors (all that are still waiting, when none are named). Email is not connected, so the person sends the print copy. */
export async function markSent(db: DB, enquiryId: string, userId: string, rowIds?: string[]): Promise<{ marked: number }> {
  return db.transaction(async (tx) => {
    const e = await lockEnquiry(tx, enquiryId);
    mustBeOpen(e.status);
    const waiting = await tx
      .select({ id: purEnquiryVendors.id })
      .from(purEnquiryVendors)
      .where(and(eq(purEnquiryVendors.enquiryId, enquiryId), eq(purEnquiryVendors.status, "TO_SEND"), rowIds?.length ? inArray(purEnquiryVendors.id, rowIds) : undefined));
    if (!waiting.length) throw new UserFacingError("Nothing is waiting to be sent.");
    await tx
      .update(purEnquiryVendors)
      .set({ status: "SENT", sentAt: new Date(), sentBy: userId })
      .where(inArray(purEnquiryVendors.id, waiting.map((w) => w.id)));
    const lead = await readLead(tx, e.leadId);
    await purLog(tx, { type: ENQUIRY_ENTITY, id: enquiryId }, "marked sent", `${await nameOf(tx, userId)} marked the question as sent to ${waiting.length} vendor${waiting.length === 1 ? "" : "s"} (${enquiryRef(lead.leadNo, e.no)}).`);
    return { marked: waiting.length };
  });
}

/** Keeps what a vendor answered. The answer may be recorded again to correct it, while the enquiry is open. */
export async function recordReply(db: DB, rowId: string, raw: ReplyInput, userId: string): Promise<{ ref: string; vendorName: string; corrected: boolean }> {
  const v = plain(() => cleanReplyInput(raw, todayInIndia()));
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(purEnquiryVendors).where(eq(purEnquiryVendors.id, rowId));
    if (!row) throw new UserFacingError("This vendor could not be found in the enquiry.");
    const e = await lockEnquiry(tx, row.enquiryId);
    mustBeOpen(e.status);
    if (v.fileId) await checkPurchaseFiles(tx, [v.fileId], "The vendor's file could not be found. Please upload it again.");
    const corrected = row.status === "REPLIED";
    await tx
      .update(purEnquiryVendors)
      .set({
        status: "REPLIED",
        sentAt: row.sentAt ?? new Date(),
        sentBy: row.sentBy ?? userId,
        feasible: v.feasible,
        pricePaise: v.pricePaise,
        leadDays: v.leadDays,
        validTill: v.validTill,
        remark: v.remark,
        replyFileId: v.fileId,
        repliedAt: new Date(),
        repliedBy: userId,
      })
      .where(eq(purEnquiryVendors.id, rowId));
    const lead = await readLead(tx, e.leadId);
    const [vendor] = await tx.select({ name: vendors.name }).from(vendors).where(eq(vendors.id, row.vendorId));
    const vendorName = vendor?.name ?? "A vendor";
    const ref = enquiryRef(lead.leadNo, e.no);
    const by = await nameOf(tx, userId);
    const what = `${FEASIBLE_LABEL[v.feasible as Feasible].toLowerCase()}${v.pricePaise != null ? `, price ${formatINR(v.pricePaise)}` : ""}${v.leadDays != null ? `, ${v.leadDays} days` : ""}`;
    await purLog(tx, { type: ENQUIRY_ENTITY, id: e.id }, corrected ? "answer corrected" : "answer recorded", `${by} ${corrected ? "corrected" : "recorded"} the answer of ${vendorName} on ${ref}: ${what}.`, v.remark || null);
    await logLeadEvent(tx, e.leadId, "VENDOR_ENQUIRY", `${vendorName} answered the vendor enquiry ${ref}: ${FEASIBLE_LABEL[v.feasible as Feasible].toLowerCase()}.`, { enquiryId: e.id, vendorId: row.vendorId, feasible: v.feasible });
    // The head of department who sent the enquiry to a vendor wants to know (the answer itself is for Purchase to read; no price goes in the notice).
    const tell = [lead.outsourcedBy].filter((id): id is string => !!id && id !== userId);
    const nobody = tell.length > 0 && allSaidNo(await tx.select({ status: purEnquiryVendors.status, feasible: purEnquiryVendors.feasible }).from(purEnquiryVendors).innerJoin(purEnquiries, eq(purEnquiries.id, purEnquiryVendors.enquiryId)).where(and(eq(purEnquiries.leadId, e.leadId), ne(purEnquiries.status, "CANCELLED"))));
    if (tell.length && !corrected) {
      await sendNotices(
        tx,
        "purchase",
        tell.map((id) => ({ userId: id, title: `A vendor answered ${ref}`, body: `${vendorName}: ${FEASIBLE_LABEL[v.feasible as Feasible].toLowerCase()}.${nobody ? " Every vendor asked has now said no: Purchase can ask another one, or you can mark the enquiry Lost on its page." : ""}`, link: `/crm/enquiries/${e.leadId}`, key: `enquiry-reply:${rowId}` })),
      );
    }
    return { ref, vendorName, corrected };
  });
}

/** Ends an enquiry because it is done (the answers were used). A short note is welcome but not required. */
export async function closeVendorEnquiry(db: DB, enquiryId: string, userId: string, note?: string): Promise<{ ref: string }> {
  const text = (note ?? "").replace(/\s+/g, " ").trim();
  if (text.length > 500) throw new UserFacingError("Please keep the note to 500 characters or fewer.");
  return db.transaction(async (tx) => {
    const e = await lockEnquiry(tx, enquiryId);
    mustBeOpen(e.status);
    await tx.update(purEnquiries).set({ status: "CLOSED", closedNote: text || null, updatedAt: new Date() }).where(eq(purEnquiries.id, enquiryId));
    const lead = await readLead(tx, e.leadId);
    const ref = enquiryRef(lead.leadNo, e.no);
    await purLog(tx, { type: ENQUIRY_ENTITY, id: enquiryId }, "closed", `${await nameOf(tx, userId)} closed the vendor enquiry ${ref}.`, text || null);
    await logLeadEvent(tx, e.leadId, "VENDOR_ENQUIRY", `The vendor enquiry ${ref} was closed.`, { enquiryId, closed: true });
    return { ref };
  });
}

/** Cancels an enquiry that was made by mistake or is no longer needed. A reason is needed. */
export async function cancelVendorEnquiry(db: DB, enquiryId: string, userId: string, reason: string): Promise<{ ref: string }> {
  const why = needReason(reason);
  return db.transaction(async (tx) => {
    const e = await lockEnquiry(tx, enquiryId);
    mustBeOpen(e.status);
    await tx.update(purEnquiries).set({ status: "CANCELLED", closedNote: why, updatedAt: new Date() }).where(eq(purEnquiries.id, enquiryId));
    const lead = await readLead(tx, e.leadId);
    const ref = enquiryRef(lead.leadNo, e.no);
    await purLog(tx, { type: ENQUIRY_ENTITY, id: enquiryId }, "cancelled", `${await nameOf(tx, userId)} cancelled the vendor enquiry ${ref}.`, why);
    await logLeadEvent(tx, e.leadId, "VENDOR_ENQUIRY", `The vendor enquiry ${ref} was cancelled.`, { enquiryId, cancelled: true });
    return { ref };
  });
}

/** The vendors of one enquiry, in the order they were added (for tests and screens). */
export async function vendorsOfEnquiry(db: DB, enquiryId: string) {
  return db.select().from(purEnquiryVendors).where(eq(purEnquiryVendors.enquiryId, enquiryId)).orderBy(asc(purEnquiryVendors.createdAt), asc(purEnquiryVendors.id));
}
