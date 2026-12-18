/**
 * POST /api/public/v1/enquiries: the website's enquiry form (/contact), and its careers form (/careers). Signed, with a
 * request key, 5 per visitor per 10 minutes. Answers 201 {reference}: the ERP enquiry number, or for a careers form the
 * job application number (applications go to Settings > Job openings > Applications, never the CRM). The emails
 * (acknowledgement to the visitor, notice to the team or HR) go out right after the answer.
 */
import { after } from "next/server";
import { receiveJobApplication } from "@/db/job-application-writer";
import { CAREERS_SERVICE_ID } from "@/lib/careers/applications";
import { notifyNewJobApplication } from "@/lib/careers/notify";
import { notifyNewWebsiteEnquiry } from "@/lib/crm/website-notify";
import { receiveWebsiteEnquiry, websiteEnquirySchema } from "@/lib/crm/website-enquiry";
import { ok, publicApi } from "@/lib/public-api/server";

export const POST = publicApi({ endpoint: "POST /enquiries", limit: "enquiry", create: true, schema: websiteEnquirySchema }, async ({ db, body, now }) => {
  if (body.serviceId === CAREERS_SERVICE_ID) {
    const a = await receiveJobApplication(db, body, now);
    after(() => notifyNewJobApplication(db, a.applicationId));
    return ok({ reference: a.reference, receivedAt: now.toISOString() }, 201);
  }
  const r = await receiveWebsiteEnquiry(db, body, now, { notify: false });
  after(() => notifyNewWebsiteEnquiry(db, r.leadId));
  return ok({ reference: r.reference, receivedAt: now.toISOString() }, 201);
});
