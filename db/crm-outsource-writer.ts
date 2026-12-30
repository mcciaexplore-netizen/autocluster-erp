/**
 * An enquiry moves to the Outsource case. Two ways: its feasibility form says Not feasible ("Not feasible in-house"), or the head of department
 * already knows a vendor has to do it and moves it straight from any open stage, Contacted included, with no form ("Straight to Outsource").
 * The SAME enquiry stays open and is flagged Outsource with that fixed reason plus the reason the person chose from the
 * feasibility reason list (or wrote, for Other). It is NOT lost and is not counted as lost. The Purchase desk gets a bell notice and takes it
 * from there (Purchase > Vendor enquiries). The flag is the same one a project carries (leads.is_outsourced), so when the customer confirms the
 * project opens as an outsourced job. Kept free of Next.js imports.
 */
import { and, eq, isNull } from "drizzle-orm";
import { cleanReason, describeReason, isNotFeasible } from "@/lib/lab/feasibility-reason";
import type { DB, Tx } from "./client";
import { activeLists } from "./lab-feasibility-writer";
import { logLeadEvent } from "./lead-writer";
import { sendNotices } from "./notice-writer";
import { purchaseDesk } from "./purchase-notices";
import { UserFacingError } from "./quote-writer";
import { crmStages, labFeasibility, leads, projects } from "./schema";

/** The two fixed reasons (the person adds the detail): the feasibility form said no, or nobody needed to fill one in. */
export const NOT_FEASIBLE_IN_HOUSE = "Not feasible in-house";
export const STRAIGHT_TO_OUTSOURCE = "Straight to Outsource";
const MIN_BACK = 5;

async function openLead(tx: Tx, leadId: string) {
  const [lead] = await tx
    .select({ id: leads.id, leadNo: leads.leadNo, isOutsourced: leads.isOutsourced, stageType: crmStages.type })
    .from(leads)
    .innerJoin(crmStages, eq(crmStages.id, leads.stageId))
    .where(and(eq(leads.id, leadId), isNull(leads.deletedAt)))
    .for("update", { of: leads });
  if (!lead) throw new UserFacingError("This enquiry could not be found. It may have been removed.");
  if (lead.stageType !== "OPEN") throw new UserFacingError("Only an open enquiry can be moved. This one is already won or lost.");
  const [project] = await tx.select({ id: projects.id }).from(projects).where(eq(projects.leadId, leadId));
  if (project) throw new UserFacingError("This enquiry already has a project. Use “Mark as outsourced” on the project instead.");
  return lead;
}

/** Whether the enquiry's feasibility form says Not feasible (no form, or a form without that answer: false). */
export async function formSaysNo(db: DB | Tx, leadId: string): Promise<boolean> {
  const forms = await db.select({ decision: labFeasibility.decision }).from(labFeasibility).where(eq(labFeasibility.leadId, leadId));
  return forms.some((f) => isNotFeasible(f.decision));
}

/** Moves an open enquiry to Outsource. The reason comes from the feasibility reason list, or Other with words. No feasibility form is needed. */
export async function moveToOutsource(db: DB, leadId: string, userId: string, input: { reason: string; note: string }) {
  if (!(input.reason ?? "").trim()) throw new UserFacingError("Please say why this goes to Outsource: choose a reason from the list.");
  const lists = await activeLists(db);
  const why = cleanReason(input, lists.reason, { required: true });
  if ("problem" in why) throw new UserFacingError(why.problem);
  const detail = describeReason(why.reason, why.note);
  return db.transaction(async (tx) => {
    const lead = await openLead(tx, leadId);
    if (lead.isOutsourced) throw new UserFacingError("This enquiry is already marked Outsource.");
    const fixed = (await formSaysNo(tx, leadId)) ? NOT_FEASIBLE_IN_HOUSE : STRAIGHT_TO_OUTSOURCE;
    await tx
      .update(leads)
      .set({ isOutsourced: true, outsourcedReason: fixed, outsourcedDetail: detail, outsourcedAt: new Date(), outsourcedBy: userId })
      .where(eq(leads.id, leadId));
    await logLeadEvent(tx, leadId, "OUTSOURCED", `Moved to Outsource: ${fixed} (${detail}). The enquiry stays open.`, { reason: why.reason, note: why.note || null });
    const desk = await purchaseDesk(tx);
    await sendNotices(
      tx,
      "purchase",
      desk.map((id) => ({
        userId: id,
        title: `Enquiry ${lead.leadNo} moved to Outsource`,
        body: `${fixed}: ${detail}. Please ask the vendors if they can do it.`,
        link: `/purchase/enquiries/${leadId}`,
        key: `outsource:${leadId}`,
      })),
    );
    return { leadNo: lead.leadNo, noticed: desk.length };
  });
}

/** Takes an enquiry back from Outsource to in-house (for example when the lab finds a way), with a reason. Vendor enquiries already made stay. */
export async function moveBackInHouse(db: DB, leadId: string, userId: string, reason: string) {
  const why = (reason ?? "").replace(/\s+/g, " ").trim();
  if (why.length < MIN_BACK) throw new UserFacingError("Please say why it is back in-house, in a few words.");
  if (why.length > 500) throw new UserFacingError("Please keep the reason to 500 characters or fewer.");
  return db.transaction(async (tx) => {
    const lead = await openLead(tx, leadId);
    if (!lead.isOutsourced) throw new UserFacingError("This enquiry is not marked Outsource.");
    await tx.update(leads).set({ isOutsourced: false, outsourcedReason: null, outsourcedDetail: null, outsourcedAt: null, outsourcedBy: null }).where(eq(leads.id, leadId));
    await logLeadEvent(tx, leadId, "OUTSOURCED", `Back in-house: ${why}`, { back: true, by: userId });
    return { leadNo: lead.leadNo };
  });
}
