import "server-only";
import { db } from "@/db";
import { writeAudit } from "@/db/payadv/audit-writer";
import type { PaOrganization } from "@/db/schema-payadv";
import { todayInIst } from "@/lib/payadv/date-time";
import { sendVendorMsmeRequestEmail } from "@/lib/payadv/email/notify";
import { loadMsmeAttachments } from "@/lib/payadv/msme-documents";
import type { OrgSettings } from "@/lib/payadv/org-settings";
import { computeMsmeRequestDeadline, msmeRequestCcList, vendorMsmeEmailSchema } from "@/lib/payadv/validation/vendor-requests";

/**
 * "Send Email" of the vendor request panel: the MSME statutory notice goes straight to the vendor on the submitter's behalf
 * (port of the original's POST /api/vendor-requests/msme-email, app/api/vendor-requests/msme-email/route.ts:42-86). Both the
 * signed-in route and the emailed-link route answer through this one function.
 *
 *   200 { sentAt, messageId }   400 { error }   409 a reference document isn't uploaded yet (which one to ask the administrator for)
 *   500 reference documents unreadable   502 the email could not be sent
 *
 * The two reference documents (MCA notification, Non-MSME declaration template) are the ones the administrator uploaded in the
 * Payment Desk settings, read from private storage (lib/payadv/msme-documents.ts); the original read them from public/msme/.
 */

export async function sendMsmeRequestEmail(input: { org: PaOrganization; settings: OrgSettings; actorUserId: string | null; ip: string | null; body: unknown; now?: Date }): Promise<{ status: number; body: Record<string, unknown> }> {
  const parsed = vendorMsmeEmailSchema.safeParse(input.body);
  if (!parsed.success) return { status: 400, body: { error: parsed.error.issues[0]?.message ?? "Invalid request." } };
  const { vendorName, vendorEmail, submitterName, submitterEmail } = parsed.data;
  // The submitter, and the organisation's own extra recipients from its settings (the original had one fixed address).
  const cc = msmeRequestCcList(submitterEmail, input.settings.msmeCc);

  const docs = await loadMsmeAttachments(input.org.settings);
  if (!docs.ok) return { status: docs.status, body: { error: docs.error } };
  const attachments = docs.attachments;

  try {
    const now = input.now ?? new Date();
    const { messageId } = await sendVendorMsmeRequestEmail(input.org, { vendorName, submitterName, deadline: computeMsmeRequestDeadline(todayInIst(now)) }, vendorEmail, cc, attachments);
    const sentAt = new Date();
    // No request exists yet (the request is only saved when the form is submitted), so the row names the organisation only.
    await writeAudit(db, { orgId: input.org.id, action: "VENDOR_MSME_EMAIL_SENT", actor: submitterName, actorUserId: input.actorUserId, ip: input.ip, details: { vendorEmail, cc, messageId } });
    return { status: 200, body: { sentAt: sentAt.toISOString(), messageId: messageId ?? null } };
  } catch (error) {
    console.error("Failed to send vendor MSME request email:", error);
    return { status: 502, body: { error: "Could not send the email. Please check the vendor's email address and try again." } };
  }
}
