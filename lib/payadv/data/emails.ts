/**
 * The "Email previews" back-office page (/settings/payment-desk/emails). NOT part of the original Payment Advice
 * app: a dev / testing aid added by the lead. Without a mail server (localhost, EMAIL_MODE not "live") every
 * email is recorded as an EMAIL_PREVIEW row of the audit log instead of being sent; this lists them so a
 * tester can read what would have gone out and open its links (the emailed authority link, the edit link).
 * Failed live sends (EMAIL_SEND_FAILED) are listed too.
 *
 * Needs the organisation permission "org.settings", and only ever reads rows of the person's own organisation:
 * an id from the address bar that belongs to another organisation simply shows nothing.
 */
import "server-only";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { connection } from "next/server";
import { db } from "@/db";
import { paAuditLog, paRefundRequests, paRequests, paVendorRequests } from "@/db/schema-payadv";
import { needPa } from "@/lib/payadv/context";
import { isLiveMode } from "@/lib/payadv/email/mode";
import { linksInEmail, previewHtml } from "@/lib/payadv/email/preview";
import { EMAIL_PREVIEW_ACTION, EMAIL_SEND_FAILED_ACTION } from "@/lib/payadv/email/types";

export const EMAIL_LIST_LIMIT = 100;

export interface EmailRow {
  id: string;
  /** ISO time. */
  at: string;
  /** "preview" = recorded, not sent; "failed" = a live send failed. */
  status: "preview" | "failed";
  kind: string | null;
  to: string | null;
  subject: string | null;
  /** The reason, for a failed send. */
  error: string | null;
  /** The serial number of the record the email belongs to, when it is linked to one. */
  record: string | null;
}

export interface OpenEmail {
  id: string;
  at: string;
  kind: string | null;
  to: string | null;
  subject: string | null;
  /** The email as a browser can show it (for a sandboxed frame's srcDoc). */
  html: string;
  /** Every web address the email links to (links inside the sandboxed frame do not work, so they are listed). */
  links: string[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The recent previewed and failed emails of this organisation, newest first, and (when `openId` names one of them) one email to read. */
export async function getEmailsPage(openId?: string | null) {
  await connection();
  const ctx = await needPa("org.settings");
  const orgId = ctx.org.id;

  // One text field of the row's JSON details (the keys are fixed words of this file, never user input).
  const text = (key: "kind" | "to" | "subject" | "error" | "html") => sql<string | null>`${paAuditLog.details}->>${sql.raw(`'${key}'`)}`;
  const rows = await db
    .select({
      id: paAuditLog.id,
      at: paAuditLog.createdAt,
      action: paAuditLog.action,
      kind: text("kind"),
      to: text("to"),
      subject: text("subject"),
      error: text("error"),
      requestSerial: paRequests.serialNo,
      refundSerial: paRefundRequests.serialNo,
      vendorName: paVendorRequests.requestedName,
    })
    .from(paAuditLog)
    // The joins repeat the organisation check: a record of another organisation is never named, whatever the row points at.
    .leftJoin(paRequests, and(eq(paRequests.id, paAuditLog.requestId), eq(paRequests.orgId, orgId)))
    .leftJoin(paRefundRequests, and(eq(paRefundRequests.id, paAuditLog.refundId), eq(paRefundRequests.orgId, orgId)))
    .leftJoin(paVendorRequests, and(eq(paVendorRequests.id, paAuditLog.vendorRequestId), eq(paVendorRequests.orgId, orgId)))
    .where(and(eq(paAuditLog.orgId, orgId), inArray(paAuditLog.action, [EMAIL_PREVIEW_ACTION, EMAIL_SEND_FAILED_ACTION])))
    .orderBy(desc(paAuditLog.createdAt), desc(paAuditLog.id))
    .limit(EMAIL_LIST_LIMIT);

  let open: OpenEmail | null = null;
  const wanted = openId && UUID.test(openId) ? openId : null;
  if (wanted) {
    const [row] = await db
      .select({ id: paAuditLog.id, at: paAuditLog.createdAt, kind: text("kind"), to: text("to"), subject: text("subject"), html: text("html") })
      .from(paAuditLog)
      .where(and(eq(paAuditLog.id, wanted), eq(paAuditLog.orgId, orgId), eq(paAuditLog.action, EMAIL_PREVIEW_ACTION)));
    if (row?.html) {
      open = { id: row.id, at: row.at.toISOString(), kind: row.kind, to: row.to, subject: row.subject, html: previewHtml(row.html, ctx.org.logoUrl), links: linksInEmail(row.html) };
    }
  }

  return {
    orgName: ctx.org.name,
    mode: isLiveMode() ? ("live" as const) : ("preview" as const),
    limit: EMAIL_LIST_LIMIT,
    rows: rows.map(
      (r): EmailRow => ({
        id: r.id,
        at: r.at.toISOString(),
        status: r.action === EMAIL_SEND_FAILED_ACTION ? "failed" : "preview",
        kind: r.kind,
        to: r.to,
        subject: r.subject,
        error: r.error,
        record: r.requestSerial ?? r.refundSerial ?? r.vendorName ?? null,
      }),
    ),
    open,
  };
}
