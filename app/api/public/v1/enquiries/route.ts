/**
 * POST /api/public/v1/enquiries: the website's enquiry form (/contact). Signed, with a request key,
 * 5 per visitor per 10 minutes. Answers 201 {reference} with the ERP enquiry number; the emails
 * (acknowledgement to the visitor, notice to the team) go out right after the answer.
 */
import { after } from "next/server";
import { notifyNewWebsiteEnquiry } from "@/lib/crm/website-notify";
import { receiveWebsiteEnquiry, websiteEnquirySchema } from "@/lib/crm/website-enquiry";
import { ok, publicApi } from "@/lib/public-api/server";

export const POST = publicApi({ endpoint: "POST /enquiries", limit: "enquiry", create: true, schema: websiteEnquirySchema }, async ({ db, body, now }) => {
  const r = await receiveWebsiteEnquiry(db, body, now, { notify: false });
  after(() => notifyNewWebsiteEnquiry(db, r.leadId));
  return ok({ reference: r.reference, receivedAt: now.toISOString() }, 201);
});
