"use server";

/**
 * Purchase, Vendor enquiries (CRM workflow, Outsource case): ask several vendors at once whether they can do the work of an enquiry that is
 * flagged Outsource, keep what each answers, and close the enquiry. Nothing is bought here, so there is no approval row; Purchase's
 * "quotations" right (the one that records a vendor's quotation) is what it takes, and it is not limited to a department.
 */
import { z } from "zod";
import { db } from "@/db";
import { addEnquiryFiles, addEnquiryVendors, cancelVendorEnquiry, closeVendorEnquiry, createVendorEnquiry, markSent, recordReply, removeEnquiryFile } from "@/db/purchase-enquiry-writer";
import { UserFacingError } from "@/db/quote-writer";
import { runAction, uuid } from "@/lib/actions/run-action";
import { moduleOffMessage } from "@/lib/auth/guard";
import { moduleOn } from "@/lib/module-switches";
import type { ReplyInput } from "@/lib/purchase/enquiries";

const enquiryInput = z.object({ question: z.string().max(6000), replyBy: z.string().max(20).nullable(), vendorIds: z.array(uuid).max(40), fileIds: z.array(uuid).max(40).optional() });
const replyInput = z.object({
  feasible: z.string().max(20),
  price: z.string().max(40),
  leadDays: z.string().max(20),
  validTill: z.string().max(20),
  remark: z.string().max(2000),
  fileId: uuid.nullable(),
});
const note = z.string().max(2000);

/** Asks the chosen vendors. The enquiry must be flagged Outsource, so CRM has to be on as well. */
export async function createVendorEnquiryAction(leadId: string, input: z.input<typeof enquiryInput>) {
  return runAction(
    "purchase.quotes",
    async (me) => {
      if (!(await moduleOn("crm"))) throw new UserFacingError(moduleOffMessage("crm"));
      return createVendorEnquiry(db, uuid.parse(leadId), enquiryInput.parse(input), me.id);
    },
    { module: "purchase" },
  );
}

/** Asks more vendors in an enquiry that is still open. */
export async function addEnquiryVendorsAction(enquiryId: string, vendorIds: string[]) {
  return runAction("purchase.quotes", async (me) => addEnquiryVendors(db, uuid.parse(enquiryId), z.array(uuid).max(40).parse(vendorIds), me.id), { module: "purchase" });
}

/** Adds uploaded design files to an enquiry that is still open. */
export async function addEnquiryFilesAction(enquiryId: string, fileIds: string[]) {
  return runAction("purchase.quotes", async (me) => addEnquiryFiles(db, uuid.parse(enquiryId), z.array(uuid).max(40).parse(fileIds), me.id), { module: "purchase" });
}

export async function removeEnquiryFileAction(enquiryId: string, fileId: string, reason: string) {
  return runAction("purchase.quotes", async (me) => removeEnquiryFile(db, uuid.parse(enquiryId), uuid.parse(fileId), me.id, note.parse(reason)), { module: "purchase" });
}

/** Marks the question as sent (email is not connected, so the person sends the print copy). No vendor ids means every vendor still waiting. */
export async function markEnquirySentAction(enquiryId: string, rowIds?: string[]) {
  return runAction("purchase.quotes", async (me) => markSent(db, uuid.parse(enquiryId), me.id, rowIds ? z.array(uuid).max(40).parse(rowIds) : undefined), { module: "purchase" });
}

/** Keeps what one vendor answered (or corrects it). */
export async function recordEnquiryReplyAction(rowId: string, input: z.input<typeof replyInput>) {
  return runAction("purchase.quotes", async (me) => recordReply(db, uuid.parse(rowId), replyInput.parse(input) as ReplyInput, me.id), { module: "purchase" });
}

export async function closeVendorEnquiryAction(enquiryId: string, closingNote: string) {
  return runAction("purchase.quotes", async (me) => closeVendorEnquiry(db, uuid.parse(enquiryId), me.id, note.parse(closingNote)), { module: "purchase" });
}

export async function cancelVendorEnquiryAction(enquiryId: string, reason: string) {
  return runAction("purchase.quotes", async (me) => cancelVendorEnquiry(db, uuid.parse(enquiryId), me.id, note.parse(reason)), { module: "purchase" });
}
