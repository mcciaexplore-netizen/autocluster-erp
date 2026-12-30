/**
 * May this enquiry be quoted yet (Issue #131)? Decided by ACDRI's project lead on 30 Dec 2026:
 *  - in-house: its feasibility form is approved and says Feasible;
 *  - with vendor help (the whole job or some parts; the enquiry is flagged Outsource): at least one vendor has answered that they can do it, fully or in part (another vendor's "no" does not matter), or the
 *    enquiry has an approved Price Comparison Statement (PCS), which counts as the vendor's yes;
 *  - a quotation made without an enquiry is not asked anything, and quotations that already exist are opened and revised as before.
 * A module that is switched off (Settings > Modules) cannot be used to answer, so its question is not asked then.
 * Kept free of Next.js imports.
 */
import { and, eq, inArray, ne } from "drizzle-orm";
import { feasibilityAnswer } from "@/lib/lab/feasibility-reason";
import type { DB, Tx } from "./client";
import { moduleIsOn } from "./module-switch";
import { approvedPcsOfLead } from "./quote-pcs-read";
import { labFeasibility } from "./schema";
import { purEnquiries, purEnquiryVendors } from "./schema-purchase";

export interface QuoteBlock {
  message: string;
  /** Where to put it right: the feasibility form when there is one, else the enquiry. */
  link: string;
  linkLabel: string;
}

/** What still has to happen before the enquiry can be quoted, in plain words; null when nothing. */
export async function quoteBlockOf(db: DB | Tx, lead: { id: string; isOutsourced: boolean }): Promise<QuoteBlock | null> {
  const enquiry = { link: `/crm/enquiries/${lead.id}`, linkLabel: "Open the enquiry" };
  if (lead.isOutsourced) {
    if (!(await moduleIsOn(db, "purchase"))) return null;
    const answers = await db
      .select({ feasible: purEnquiryVendors.feasible })
      .from(purEnquiryVendors)
      .innerJoin(purEnquiries, eq(purEnquiries.id, purEnquiryVendors.enquiryId))
      .where(and(eq(purEnquiries.leadId, lead.id), ne(purEnquiries.status, "CANCELLED"), inArray(purEnquiryVendors.feasible, ["YES", "PARTLY", "NO"])));
    if (answers.some((a) => a.feasible !== "NO")) return null;
    if ((await approvedPcsOfLead(db, lead.id)).length) return null;
    return {
      message: answers.length
        ? "This enquiry needs a vendor, and no vendor has said yet that they can do it. It can be quoted once one answers that they can, fully or in part, or once its price comparison (PCS) is approved."
        : "This enquiry needs a vendor, and a vendor's answer is still needed. It can be quoted once a vendor answers that they can do it, fully or in part, or once its price comparison (PCS) is approved.",
      ...enquiry,
    };
  }
  if (!(await moduleIsOn(db, "lab"))) return null;
  const [form] = await db.select({ id: labFeasibility.id, status: labFeasibility.status, decision: labFeasibility.decision }).from(labFeasibility).where(eq(labFeasibility.leadId, lead.id));
  if (!form) return { message: "This enquiry has no feasibility form yet. It can be quoted once the form is approved as Feasible.", ...enquiry };
  const toForm = { link: `/lab/feasibility/${form.id}`, linkLabel: "Open the feasibility form" };
  if (feasibilityAnswer(form.decision) === "NO") return { message: "The feasibility form says Not feasible, so this enquiry cannot be quoted. If a vendor can do the work, change the form to “Feasible, with vendor help”.", ...toForm };
  if (form.status !== "APPROVED" || !form.decision.trim()) return { message: "The feasibility form of this enquiry is not approved yet. It can be quoted once the form is approved as Feasible.", ...toForm };
  return null;
}
