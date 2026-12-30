/**
 * What the approved feasibility form does to its enquiry (ACDRI's flow, 30 Dec 2026). Feasibility always comes first, and the form is the only
 * place where this is decided:
 *   - Feasible, in-house: nothing else to do (an enquiry that was with a vendor before comes back in-house).
 *   - Feasible, with vendor help: the SAME enquiry stays open and is flagged Outsource (leads.is_outsourced, the flag its project carries later),
 *     for the whole job or for the parts marked on the form. It is not counted as lost. The Purchase desk gets a bell notice.
 *   - Not feasible: the enquiry is Lost, with the lost reason "Not feasible" and the reason of the form.
 * When every vendor asked has said no, the head of department marks the enquiry Lost (Not feasible) from its page, or changes the form.
 * An enquiry that is already won, lost or has a project is left as it is. Kept free of Next.js imports.
 */
import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import { describeReason, feasibilityAnswer } from "@/lib/lab/feasibility-reason";
import { allSaidNo } from "@/lib/purchase/enquiries";
import type { DB, Tx } from "./client";
import { logLeadEvent, moveLead } from "./lead-writer";
import { moduleIsOn } from "./module-switch";
import { sendNotices } from "./notice-writer";
import { purchaseDesk } from "./purchase-notices";
import { approvedPcsOfLead } from "./quote-pcs-read";
import { UserFacingError } from "./quote-writer";
import { crmLostReasons, crmStages, labFeasibility, labFeasibilityRows, leads, projects } from "./schema";
import { purEnquiries, purEnquiryVendors } from "./schema-purchase";

export const WHOLE_JOB = "Vendor help for the whole job";
export const SOME_PARTS = "Vendor help for some parts";
/** The lost reason an enquiry gets here (made the first time, kind Not feasible). */
export const LOST_NOT_FEASIBLE = "Not feasible";

export type EnquiryResult = "NONE" | "VENDOR" | "IN_HOUSE" | "LOST";

export interface FeasibilityPart {
  text: string;
  withVendor: boolean;
}

/** The parts of an enquiry and who does each one. Empty unless its approved form says "with vendor help". */
export async function partsOfLead(db: DB | Tx, leadId: string): Promise<FeasibilityPart[]> {
  const rows = await db
    .select({ text: labFeasibilityRows.scopeOfWork, withVendor: labFeasibilityRows.withVendor, decision: labFeasibility.decision, status: labFeasibility.status })
    .from(labFeasibilityRows)
    .innerJoin(labFeasibility, eq(labFeasibility.id, labFeasibilityRows.formId))
    .where(eq(labFeasibility.leadId, leadId))
    .orderBy(asc(labFeasibilityRows.sortOrder));
  return rows.filter((r) => r.status === "APPROVED" && feasibilityAnswer(r.decision) === "VENDOR" && r.text.trim()).map((r) => ({ text: r.text.trim(), withVendor: r.withVendor }));
}

async function lockLead(tx: Tx, leadId: string) {
  const [lead] = await tx
    .select({ id: leads.id, leadNo: leads.leadNo, isOutsourced: leads.isOutsourced, stageType: crmStages.type })
    .from(leads)
    .innerJoin(crmStages, eq(crmStages.id, leads.stageId))
    .where(and(eq(leads.id, leadId), isNull(leads.deletedAt)))
    .for("update", { of: leads });
  return lead;
}

const hasProject = async (tx: Tx, leadId: string) => (await tx.select({ id: projects.id }).from(projects).where(eq(projects.leadId, leadId))).length > 0;
const NO_FLAG = { isOutsourced: false, outsourcedReason: null, outsourcedDetail: null, outsourcedAt: null, outsourcedBy: null };

async function markLost(tx: Tx, leadId: string, note: string) {
  const [lost] = await tx.select({ id: crmStages.id }).from(crmStages).where(eq(crmStages.type, "LOST")).orderBy(asc(crmStages.sortOrder));
  if (!lost) throw new UserFacingError("The board has no Lost stage. Please ask an admin to check Settings > CRM.");
  let [reason] = await tx.select({ id: crmLostReasons.id }).from(crmLostReasons).where(sql`lower(${crmLostReasons.name}) = ${LOST_NOT_FEASIBLE.toLowerCase()}`);
  if (!reason) {
    const [last] = await tx.select({ n: sql<number>`coalesce(max(${crmLostReasons.sortOrder}), 0)::int` }).from(crmLostReasons);
    [reason] = await tx.insert(crmLostReasons).values({ name: LOST_NOT_FEASIBLE, kind: "NOT_FEASIBLE", sortOrder: (last?.n ?? 0) + 1 }).returning({ id: crmLostReasons.id });
  }
  await moveLead(tx, leadId, lost.id, { lostReasonId: reason.id, lostNote: note });
}

/** Called in the same transaction as the approval of the form. */
export async function applyFeasibility(tx: Tx, leadId: string, userId: string): Promise<EnquiryResult> {
  if (!(await moduleIsOn(tx, "crm"))) return "NONE";
  const lead = await lockLead(tx, leadId);
  if (!lead || lead.stageType !== "OPEN" || (await hasProject(tx, leadId))) return "NONE";
  const [form] = await tx.select().from(labFeasibility).where(eq(labFeasibility.leadId, leadId));
  const answer = feasibilityAnswer(form?.decision);
  if (!form || !answer) return "NONE";
  const why = describeReason(form.reason, form.reasonNote);
  const again = form.amendNo ? `:${form.amendNo}` : "";
  const tellPurchase = async (title: string, body: string, key: string) =>
    sendNotices(tx, "purchase", (await purchaseDesk(tx)).map((id) => ({ userId: id, title, body, link: `/purchase/enquiries/${leadId}`, key })));

  if (answer === "NO") {
    if (lead.isOutsourced) await tx.update(leads).set(NO_FLAG).where(eq(leads.id, leadId));
    await markLost(tx, leadId, why);
    return "LOST";
  }
  if (answer === "IN_HOUSE") {
    if (!lead.isOutsourced) return "IN_HOUSE";
    await tx.update(leads).set(NO_FLAG).where(eq(leads.id, leadId));
    await logLeadEvent(tx, leadId, "OUTSOURCED", "Back in-house: the feasibility form now says the lab does all of it.", { back: true, by: userId });
    await tellPurchase(`Enquiry ${lead.leadNo} is back in-house`, "The lab does all of it now. No vendor is needed.", `outsource-back:${leadId}${again}`);
    return "IN_HOUSE";
  }
  const parts = await partsOfLead(tx, leadId);
  const theirs = parts.filter((p) => p.withVendor);
  const fixed = theirs.length === parts.length ? WHOLE_JOB : SOME_PARTS;
  await tx.update(leads).set({ isOutsourced: true, outsourcedReason: fixed, outsourcedDetail: why, outsourcedAt: new Date(), outsourcedBy: userId }).where(eq(leads.id, leadId));
  const count = fixed === WHOLE_JOB ? "" : ` ${theirs.length} of ${parts.length} parts go to a vendor.`;
  await logLeadEvent(tx, leadId, "OUTSOURCED", `Feasible with vendor help: ${fixed} (${why}).${count} The enquiry stays open.`, { reason: form.reason, note: form.reasonNote || null, vendorParts: theirs.length, parts: parts.length });
  await tellPurchase(`Enquiry ${lead.leadNo} needs a vendor`, `${fixed}: ${why}.${count} Please ask the vendors if they can do it.`, `outsource:${leadId}${again}`);
  return "VENDOR";
}

/** How the vendors asked for an enquiry answered (vendor enquiries that were cancelled do not count). */
export async function vendorAnswersOf(db: DB | Tx, leadId: string) {
  return db
    .select({ status: purEnquiryVendors.status, feasible: purEnquiryVendors.feasible })
    .from(purEnquiryVendors)
    .innerJoin(purEnquiries, eq(purEnquiries.id, purEnquiryVendors.enquiryId))
    .where(and(eq(purEnquiries.leadId, leadId), ne(purEnquiries.status, "CANCELLED")));
}

/** Every vendor asked has said no: the enquiry is Lost (Not feasible). */
export async function loseWithoutVendor(db: DB, leadId: string) {
  return db.transaction(async (tx) => {
    const lead = await lockLead(tx, leadId);
    if (!lead) throw new UserFacingError("This enquiry could not be found. It may have been removed.");
    if (lead.stageType !== "OPEN") throw new UserFacingError("This enquiry is already won or lost.");
    if (!lead.isOutsourced) throw new UserFacingError("This enquiry is not with a vendor.");
    if (await hasProject(tx, leadId)) throw new UserFacingError("This enquiry already has a project.");
    const answers = await vendorAnswersOf(tx, leadId);
    if (!allSaidNo(answers) || (await approvedPcsOfLead(tx, leadId)).length) throw new UserFacingError("Not every vendor has said no yet. Wait for the answers, or change the feasibility form.");
    await markLost(tx, leadId, answers.length === 1 ? "The vendor asked cannot do it." : `None of the ${answers.length} vendors asked can do it.`);
    return { leadNo: lead.leadNo };
  });
}
