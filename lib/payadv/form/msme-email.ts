import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import { db } from "@/db";
import { writeAudit } from "@/db/payadv/audit-writer";
import type { PaOrganization } from "@/db/schema-payadv";
import { todayInIst } from "@/lib/payadv/date-time";
import { sendVendorMsmeRequestEmail } from "@/lib/payadv/email/notify";
import type { OrgSettings } from "@/lib/payadv/org-settings";
import { computeMsmeRequestDeadline, msmeRequestCcList, vendorMsmeEmailSchema } from "@/lib/payadv/validation/vendor-requests";

/**
 * "Send Email" of the vendor request panel: the MSME statutory notice goes straight to the vendor on the submitter's behalf
 * (port of the original's POST /api/vendor-requests/msme-email, app/api/vendor-requests/msme-email/route.ts:42-86). Both the
 * signed-in route and the emailed-link route answer through this one function.
 *
 *   200 { sentAt, messageId }   400 { error }   500 reference documents unreadable   502 the email could not be sent
 */

// The same two static reference documents every submitter downloads (public/msme/), read on the server so they are attached
// to the real email (msme-email/route.ts:16-30).
async function loadMsmeAttachments() {
  const dir = path.join(process.cwd(), "public", "msme");
  const [notification, declaration] = await Promise.all([fs.readFile(path.join(dir, "mca-notification.pdf")), fs.readFile(path.join(dir, "non-msme-declaration-template.docx"))]);
  return [
    { filename: "MCA-Notification.pdf", content: notification },
    { filename: "Non-MSME-Declaration-Template.docx", content: declaration },
  ];
}

export async function sendMsmeRequestEmail(input: { org: PaOrganization; settings: OrgSettings; actorUserId: string | null; ip: string | null; body: unknown; now?: Date }): Promise<{ status: number; body: Record<string, unknown> }> {
  const parsed = vendorMsmeEmailSchema.safeParse(input.body);
  if (!parsed.success) return { status: 400, body: { error: parsed.error.issues[0]?.message ?? "Invalid request." } };
  const { vendorName, vendorEmail, submitterName, submitterEmail } = parsed.data;
  // The submitter, and the organisation's own extra recipients from its settings (the original had one fixed address).
  const cc = msmeRequestCcList(submitterEmail, input.settings.msmeCc);

  let attachments;
  try {
    attachments = await loadMsmeAttachments();
  } catch (error) {
    console.error("Could not load MSME email attachments:", error);
    return { status: 500, body: { error: "Could not load the reference documents. Please try again." } };
  }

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
