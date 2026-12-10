/**
 * Payment Desk email templates (pure: data in, { subject, html } out). Ported from the original Payment
 * Advice app's lib/email/templates.ts: the same HTML, subjects, wording and escaping, for the same emails
 * (Cash Receipt and Forwarding Memo emails are out of scope). Only what was one organisation's own is
 * data now, read from the organisation and passed in as the `brand`:
 *  - the header (letterhead title, address and logo image), the footer line and the logo's alt text;
 *  - the statutory MSME notice's closing signature line (the organisation's name);
 *  - "Sign in with your <organisation> account" in the refund emails;
 *  - how many days the emailed edit link lasts (the organisation's setting; the original's 14 by default).
 * The MSME notice's statutory wording is verbatim.
 *
 * Every dynamic value is HTML-escaped before it goes into the markup.
 */
import { formatDateOnly } from "../date-time";
import { readOrgSettings } from "../org-settings";
import type {
  AuthorityApprovalEmailData,
  EmailMessage,
  PaEmailOrg,
  PaymentDoneEmailData,
  PaymentEntryEmailData,
  RefundAuthorityEmailData,
  RefundRecommendedEmailData,
  RefundRejectedEmailData,
  RefundSentBackEmailData,
  RefundSubmittedEmailData,
  SentBackEmailData,
  SubmissionConfirmationEmailData,
  SubmissionRecommendedEmailData,
  SubmissionRejectedEmailData,
  VendorMsmeRequestEmailData,
  VerifiedEmailData,
} from "./types";

/** Escapes every dynamic value before it is interpolated into email HTML. */
export function escapeHtml(value: string | number): string {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Replaces every `{{token}}` of a template in one pass (so a value that happens to contain `{{something}}`
 * is never substituted again): `values` are escaped, `raw` are pieces of markup the renderer built itself
 * (and already escaped what they contain). A token in neither is left as it is.
 */
function replaceTokens(template: string, values: Record<string, string | number | undefined>, raw: Record<string, string> = {}): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, token: string) => {
    if (token in raw) return raw[token];
    return token in values ? escapeHtml(values[token] ?? "") : match;
  });
}

/**
 * The logo is referenced as a CID (Content-ID) inline attachment, not hotlinked over HTTPS: hotlinked images
 * rendered as broken images in real inboxes (Outlook and others block externally fetched images for
 * unfamiliar senders). A `cid:` reference needs no network fetch: the bytes travel with the email as a real
 * MIME attachment. transport.ts attaches the organisation's logo under this exact CID on every email it
 * sends, when the organisation has a usable logo.
 */
export const LOGO_CID = "org-logo";

/** What the templates need to know about the organisation (build it with `emailBrandFor`). */
export interface EmailBrand {
  /** The organisation's name: the footer line, the logo's alt text, "Sign in with your ... account". */
  orgName: string;
  /** The heading printed in the header (the letterhead title, or the organisation's name) and in the MSME notice's signature. */
  title: string;
  /** Printed under the heading; empty = no address line. */
  address: string;
  /** The logo's size inside the header, or null when the organisation has no usable logo (no image at all). */
  logo: { width: number; height: number } | null;
  /** How many days the emailed "edit and resubmit" link works (the organisation's setting). */
  editLinkDays: number;
}

export function emailBrandFor(org: Pick<PaEmailOrg, "name" | "address" | "letterheadTitle" | "settings">, logo: { width: number; height: number } | null): EmailBrand {
  return {
    orgName: org.name.trim(),
    title: org.letterheadTitle?.trim() || org.name.trim(),
    address: (org.address ?? "").trim(),
    logo,
    editLinkDays: readOrgSettings(org.settings).editLinkDays,
  };
}

function shell(accent: "#E8A33D" | "#2E8B57", body: string, brand: EmailBrand): string {
  const logo = brand.logo
    ? `<img src="cid:${LOGO_CID}" alt="${escapeHtml(brand.orgName)}" width="${brand.logo.width}" height="${brand.logo.height}" style="display:block;width:${brand.logo.width}px;height:${brand.logo.height}px;border:0;">`
    : "";
  const address = brand.address ? `<div style="color:#C9D3E0;font-size:12px;padding-top:4px;">${escapeHtml(brand.address).replace(/\r?\n/g, "<br>")}</div>` : "";
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"></head><body style="margin:0;padding:0;background-color:#F4F5F7;font-family:'Segoe UI',Arial,sans-serif;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#F4F5F7;padding:32px 16px;"><tr><td align="center"><table role="presentation" width="600" cellpadding="0" cellspacing="0" style="background-color:#FFFFFF;border-radius:8px;overflow:hidden;max-width:600px;width:100%;"><tr><td style="background-color:#0B1F3A;padding:28px 32px;">${logo}<div style="font-family:Georgia,'Times New Roman',serif;color:#FFFFFF;font-size:18px;font-weight:bold;letter-spacing:.3px;${brand.logo ? "margin-top:14px;" : ""}">${escapeHtml(brand.title)}</div>${address}</td></tr><tr><td style="background-color:${accent};height:4px;line-height:4px;font-size:0;">&nbsp;</td></tr>${body}<tr><td style="background-color:#F9FAFB;padding:20px 32px;border-top:1px solid #E5E7EB;"><p style="margin:0;font-size:12px;color:#9CA3AF;text-align:center;">This is an automated notification from the ${escapeHtml(brand.orgName)} Payment Desk.<br>Please do not reply directly to this email.</p></td></tr></table></td></tr></table></body></html>`;
}

function details(rows: [string, string][]): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #E5E7EB;border-radius:6px;margin-bottom:24px;">${rows.map(([label, value], index) => `<tr><td style="padding:12px 16px;${index < rows.length - 1 ? "border-bottom:1px solid #E5E7EB;" : ""}font-size:13px;color:#6B7280;width:40%;">${label}</td><td style="padding:12px 16px;${index < rows.length - 1 ? "border-bottom:1px solid #E5E7EB;" : ""}font-size:14px;color:#111827;${label === "Amount" ? "font-weight:700;color:#2E8B57;" : ""}">${value}</td></tr>`).join("")}</table>`;
}

function button(href: string, label: string, outlined = false): string {
  const style = outlined ? "border-radius:6px;border:1px solid #2E8B57;" : "border-radius:6px;background-color:#0B1F3A;";
  const color = outlined ? "#2E8B57" : "#FFFFFF";
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto 12px;"><tr><td style="${style}"><a href="${href}" style="display:inline-block;padding:12px 28px;font-size:14px;font-weight:600;color:${color};text-decoration:none;border-radius:6px;">${label}</a></td></tr></table>`;
}

const daysText = (days: number) => `${days} day${days === 1 ? "" : "s"}`;

// ---------------------------------------------------------------------------------------------
// Template bodies. `{{token}}` placeholders are filled (escaped) by replaceTokens; the shell (header and
// footer) is put around the finished body, so nothing typed by a person can reach the header or footer.
// ---------------------------------------------------------------------------------------------

const AUTHORITY_APPROVAL_BODY = `<tr><td style="padding:32px;"><p style="margin:0 0 4px;font-size:13px;color:#6B7280;text-transform:uppercase;letter-spacing:.5px;">{{document_label}} Recommendation Request</p><h1 style="margin:0 0 20px;font-family:Georgia,'Times New Roman',serif;font-size:22px;color:#0B1F3A;">{{display_no}}</h1>{{resubmission_note}}<p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#1F2937;">Dear {{authority_name}},<br><br>You've been selected as the Recommending Authority for this {{document_label}}, submitted by <strong>{{submitted_by_name}}</strong> on {{form_date}}. Please review the details below and recommend it or send it back with remarks.</p>${details([["Payee", "{{payee_name}}"], ["Amount", "₹ {{amount}}"], ["Nature of Expenditure", "{{nature_of_expenditure}}"], ["Bill / Reference No.", "{{bill_reference}}"], ["Payment Mode", "{{payment_mode}}"]])}${button("{{approval_link}}", "Review &amp; Recommend")}<p style="margin:0;font-size:12px;line-height:1.6;color:#9CA3AF;text-align:center;">This link is unique to you and does not require a login.<br>If the button doesn't work, copy this link into your browser:<br><a href="{{approval_link}}" style="color:#2E8B57;word-break:break-all;">{{approval_link}}</a></p></td></tr>`;

const SENT_BACK_BODY = `<tr><td style="padding:32px;"><p style="margin:0 0 4px;font-size:13px;color:#B45309;text-transform:uppercase;letter-spacing:.5px;font-weight:600;">Action Required</p><h1 style="margin:0 0 20px;font-family:Georgia,'Times New Roman',serif;font-size:22px;color:#0B1F3A;">{{document_label}} {{display_no}} Sent Back</h1><p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#1F2937;">Dear {{submitted_by_name}},<br><br>Your {{document_label}} submission has been sent back by <strong>{{sent_back_by}}</strong> and needs corrections before it can proceed. Please review the remarks below, make the necessary changes, and resubmit.</p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#FFFBEB;border:1px solid #FDE68A;border-radius:6px;margin-bottom:24px;"><tr><td style="padding:16px;"><p style="margin:0 0 6px;font-size:12px;color:#92400E;text-transform:uppercase;letter-spacing:.5px;font-weight:600;">Remarks</p><p style="margin:0;font-size:14px;line-height:1.6;color:#78350F;">{{remarks}}</p></td></tr></table>${details([["Payee", "{{payee_name}}"], ["Amount", "₹ {{amount}}"]])}${button("{{edit_link}}", "Edit &amp; Resubmit")}<p style="margin:0;font-size:12px;line-height:1.6;color:#9CA3AF;text-align:center;">This link expires in {{edit_link_days}} and does not require a login.<br>If the button doesn't work, copy this link into your browser:<br><a href="{{edit_link}}" style="color:#2E8B57;word-break:break-all;">{{edit_link}}</a></p></td></tr>`;

const SUBMISSION_RECOMMENDED_BODY = `<tr><td style="padding:32px;"><p style="margin:0 0 4px;font-size:13px;color:#2E8B57;text-transform:uppercase;letter-spacing:.5px;font-weight:600;">Recommended</p><h1 style="margin:0 0 20px;font-family:Georgia,'Times New Roman',serif;font-size:22px;color:#0B1F3A;">{{display_no}}</h1><p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#1F2937;">Dear {{submitted_by_name}},<br><br>Your {{document_label}} has been recommended by <strong>{{recommended_by}}</strong> and forwarded to the Finance &amp; Accounts team for review and processing.</p>${details([["Payee", "{{payee_name}}"], ["Amount", "₹ {{amount}}"], ["Form Date", "{{form_date}}"], ["Current Stage", "Awaiting Finance Review"]])}<p style="margin:0;font-size:13px;line-height:1.6;color:#6B7280;text-align:center;">The Finance &amp; Accounts team will continue processing your submission.</p></td></tr>`;

const SUBMISSION_REJECTED_BODY = `<tr><td style="padding:32px;"><p style="margin:0 0 4px;font-size:13px;color:#A21CAF;text-transform:uppercase;letter-spacing:.5px;font-weight:600;">Submission Rejected</p><h1 style="margin:0 0 20px;font-family:Georgia,'Times New Roman',serif;font-size:22px;color:#0B1F3A;">{{display_no}}</h1><p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#1F2937;">Dear {{submitted_by_name}},<br><br>Your {{document_label}} has been permanently rejected by <strong>{{rejected_by}}</strong>.</p><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#FDF4FF;border:1px solid #F0ABFC;border-radius:6px;margin-bottom:24px;"><tr><td style="padding:16px;"><p style="margin:0 0 6px;font-size:12px;color:#86198F;text-transform:uppercase;letter-spacing:.5px;font-weight:600;">Reason</p><p style="margin:0;font-size:14px;line-height:1.6;color:#701A75;">{{remarks}}</p></td></tr></table>${details([["Payee", "{{payee_name}}"], ["Amount", "₹ {{amount}}"]])}<p style="margin:0;font-size:13px;line-height:1.6;color:#6B7280;">Reference number <strong>{{display_no}}</strong> remains permanently assigned to this rejected record and will never be reused. If a payment request is still required, please create a fresh submission; it will receive a new reference number.</p></td></tr>`;

const SUBMISSION_CONFIRMATION_BODY = `<tr><td style="padding:32px;"><p style="margin:0 0 4px;font-size:13px;color:#2E8B57;text-transform:uppercase;letter-spacing:.5px;font-weight:600;">Submission Confirmed</p><h1 style="margin:0 0 20px;font-family:Georgia,'Times New Roman',serif;font-size:22px;color:#0B1F3A;">{{display_no}}</h1><p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#1F2937;">Dear {{submitted_by_name}},<br><br>Your {{document_label}} has been submitted successfully. It has been routed to <strong>{{authority_name}}</strong> (Recommending Authority) for recommendation. You'll be notified once it's actioned.</p>${details([["Payee", "{{payee_name}}"], ["Amount", "₹ {{amount}}"], ["Payment Mode", "{{payment_mode}}"], ["Date", "{{form_date}}"]])}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:8px;">{{payment_advice_button}}{{cash_voucher_button}}</table><p style="margin:20px 0 0;font-size:13px;line-height:1.6;color:#6B7280;text-align:center;">Remember to attach the corresponding documents (Bill, etc.) as required. For Cash payments, funds are typically disbursed within 3–4 business days after recommendation and Finance processing.</p></td></tr>`;

const VERIFIED_BODY = `<tr><td style="padding:32px;"><p style="margin:0 0 4px;font-size:13px;color:#2E8B57;text-transform:uppercase;letter-spacing:.5px;font-weight:600;">Verified</p><h1 style="margin:0 0 20px;font-family:Georgia,'Times New Roman',serif;font-size:22px;color:#0B1F3A;">{{display_no}}</h1><p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#1F2937;">Dear {{submitted_by_name}}, your {{document_label}} has been verified by <strong>{{verified_by}}</strong>. It is now Ready for Payment.</p>${details([["Payee", "{{payee_name}}"], ["Amount", "₹ {{amount}}"], ["Date", "{{form_date}}"]])}</td></tr>`;

const PAYMENT_DONE_BODY = `<tr><td style="padding:32px;"><p style="margin:0 0 4px;font-size:13px;color:#2E8B57;text-transform:uppercase;letter-spacing:.5px;font-weight:600;">Payment Done</p><h1 style="margin:0 0 20px;font-family:Georgia,'Times New Roman',serif;font-size:22px;color:#0B1F3A;">{{display_no}}</h1><p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#1F2937;">Dear {{submitted_by_name}}, your {{document_label}} {{display_no}} has been paid.</p>${details([["Payee", "{{payee_name}}"], ["Amount", "₹ {{amount}}"], ["Date", "{{form_date}}"]])}</td></tr>`;

const PAYMENT_ENTRY_BODY = `<tr><td style="padding:32px;"><p style="margin:0 0 4px;font-size:13px;color:#2E8B57;text-transform:uppercase;letter-spacing:.5px;font-weight:600;">{{status_label}}</p><h1 style="margin:0 0 20px;font-family:Georgia,'Times New Roman',serif;font-size:22px;color:#0B1F3A;">{{display_no}}</h1><p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#1F2937;">Dear {{submitted_by_name}}, a payment of <strong>₹ {{entry_amount}}</strong> has been recorded against your {{document_label}} {{display_no}}.{{status_sentence}}</p>${details([["Payee", "{{payee_name}}"], ["This Payment", "₹ {{entry_amount}}"], ["Remarks", "{{remarks}}"], ["Paid So Far", "₹ {{total_paid}} of ₹ {{payable_amount}}"], ["Payable Amount", "₹ {{payable_amount}}"], ["Balance Remaining", "₹ {{remaining}}"], ["Date", "{{form_date}}"]])}</td></tr>`;

// Sent to the vendor directly (not the submitter) by the app itself. Same "Action Required" amber styling
// as SENT_BACK / AUTHORITY_APPROVAL, since this also asks its recipient (the vendor) to act. The wording is
// the statutory notice text from the original brief: do not reword it, it references a specific MCA order.
// Only the closing signature line names the sending organisation.
const VENDOR_MSME_REQUEST_BODY = `<tr><td style="padding:32px;"><p style="margin:0 0 4px;font-size:13px;color:#B45309;text-transform:uppercase;letter-spacing:.5px;font-weight:600;">Action Required</p><h1 style="margin:0 0 20px;font-family:Georgia,'Times New Roman',serif;font-size:22px;color:#0B1F3A;">MSME Status Declaration Required</h1><p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#1F2937;">Dear {{vendor_name}},<br><br>As per the Ministry of Corporate Affairs' Specified Companies (Furnishing of information about payment to micro and small enterprise suppliers) Order, 2019 (attached), companies must report payments to MSME suppliers delayed beyond 45 days.</p><p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:#1F2937;">To comply, we need your MSME status on record. Please share one of the following within 7 days:</p><ol style="margin:0 0 20px;padding-left:20px;font-size:15px;line-height:1.8;color:#1F2937;"><li>If registered as Micro/Small/Medium: your Udyam Registration Certificate, or</li><li>If not registered under MSME: a signed declaration on your letterhead (template attached)</li></ol><p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#1F2937;">If we don't hear back by <strong>{{deadline}}</strong>, we'll record your status as non-MSME for reporting purposes.</p><p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#1F2937;">This is a statutory requirement. We appreciate a prompt response.</p><p style="margin:0;font-size:15px;line-height:1.6;color:#1F2937;">Regards,<br>{{submitter_name}}<br>{{org_title}}</p></td></tr>`;

// ---------------------------------------------------------------------------------------------
// Renderers
// ---------------------------------------------------------------------------------------------

export function renderAuthorityApprovalEmail(data: AuthorityApprovalEmailData, brand: EmailBrand): EmailMessage {
  const revisionCount = data.revisionCount ?? 0;
  const previousRemarks = data.previousRemarks ? `<p style="margin:8px 0 0;line-height:1.5;">Previous remarks: ${escapeHtml(data.previousRemarks)}</p>` : "";
  const resubmissionNote =
    revisionCount >= 1
      ? `<div style="margin:0 0 20px;padding:14px 16px;background:#FFFBEB;border:1px solid #FDE68A;border-radius:6px;color:#78350F;font-size:14px;"><strong>This is a resubmission (revision ${revisionCount}) after being sent back with corrections.</strong>${previousRemarks}</div>`
      : "";
  return {
    subject: `${revisionCount >= 1 ? `[Resubmission - Revision ${revisionCount}] ` : ""}Recommendation Required: ${data.documentLabel} ${data.displayNo}`,
    html: shell(
      "#E8A33D",
      replaceTokens(
        AUTHORITY_APPROVAL_BODY,
        {
          display_no: data.displayNo,
          document_label: data.documentLabel,
          authority_name: data.authorityName,
          submitted_by_name: data.submittedByName,
          payee_name: data.payeeName,
          amount: data.amount,
          nature_of_expenditure: data.natureOfExpenditure,
          bill_reference: data.billReference,
          payment_mode: data.paymentMode,
          form_date: formatDateOnly(data.formDate),
          approval_link: data.approvalLink,
        },
        { resubmission_note: resubmissionNote },
      ),
      brand,
    ),
  };
}

export function renderSentBackEmail(data: SentBackEmailData, brand: EmailBrand): EmailMessage {
  return {
    subject: `Action Required: ${data.documentLabel} ${data.displayNo} Sent Back`,
    html: shell(
      "#E8A33D",
      replaceTokens(SENT_BACK_BODY, {
        display_no: data.displayNo,
        document_label: data.documentLabel,
        submitted_by_name: data.submittedByName,
        sent_back_by: data.sentBackBy,
        remarks: data.remarks,
        payee_name: data.payeeName,
        amount: data.amount,
        edit_link: data.editLink,
        edit_link_days: daysText(brand.editLinkDays),
      }),
      brand,
    ),
  };
}

export function renderSubmissionRecommendedEmail(data: SubmissionRecommendedEmailData, brand: EmailBrand): EmailMessage {
  return {
    subject: `${data.documentLabel} ${data.displayNo} Recommended - Forwarded to Finance`,
    html: shell(
      "#2E8B57",
      replaceTokens(SUBMISSION_RECOMMENDED_BODY, {
        display_no: data.displayNo,
        document_label: data.documentLabel,
        submitted_by_name: data.submittedByName,
        recommended_by: data.recommendedBy,
        payee_name: data.payeeName,
        amount: data.amount,
        form_date: formatDateOnly(data.formDate),
      }),
      brand,
    ),
  };
}

export function renderSubmissionRejectedEmail(data: SubmissionRejectedEmailData, brand: EmailBrand): EmailMessage {
  return {
    subject: `${data.documentLabel} ${data.displayNo} Rejected`,
    html: shell(
      "#E8A33D",
      replaceTokens(SUBMISSION_REJECTED_BODY, {
        display_no: data.displayNo,
        document_label: data.documentLabel,
        submitted_by_name: data.submittedByName,
        rejected_by: data.rejectedBy,
        remarks: data.remarks,
        payee_name: data.payeeName,
        amount: data.amount,
      }),
      brand,
    ),
  };
}

export function renderSubmissionConfirmationEmail(data: SubmissionConfirmationEmailData, brand: EmailBrand): EmailMessage {
  // paymentMode decides which button shows, not which link happens to be present.
  const paymentAdviceButton = data.paymentMode !== "CASH" && data.paymentAdvicePdfLink ? `<tr><td align="center">${button(escapeHtml(data.paymentAdvicePdfLink), "Download Payment Advice")}</td></tr>` : "";
  const cashVoucherButton = data.paymentMode === "CASH" && data.cashVoucherPdfLink ? `<tr><td align="center">${button(escapeHtml(data.cashVoucherPdfLink), "Download Cash Payment Voucher", true)}</td></tr>` : "";
  return {
    subject: `${data.documentLabel} ${data.displayNo} Submitted`,
    html: shell(
      "#2E8B57",
      replaceTokens(
        SUBMISSION_CONFIRMATION_BODY,
        {
          display_no: data.displayNo,
          document_label: data.documentLabel,
          authority_name: data.authorityName,
          submitted_by_name: data.submittedByName,
          payee_name: data.payeeName,
          amount: data.amount,
          payment_mode: data.paymentMode,
          form_date: formatDateOnly(data.formDate),
        },
        { payment_advice_button: paymentAdviceButton, cash_voucher_button: cashVoucherButton },
      ),
      brand,
    ),
  };
}

export function renderVerifiedEmail(data: VerifiedEmailData, brand: EmailBrand): EmailMessage {
  return {
    subject: `${data.documentLabel} ${data.displayNo} Verified`,
    html: shell(
      "#2E8B57",
      replaceTokens(VERIFIED_BODY, {
        display_no: data.displayNo,
        submitted_by_name: data.submittedByName,
        verified_by: data.verifiedBy,
        document_label: data.documentLabel,
        payee_name: data.payeeName,
        amount: data.amount,
        form_date: formatDateOnly(data.formDate),
      }),
      brand,
    ),
  };
}

export function renderPaymentDoneEmail(data: PaymentDoneEmailData, brand: EmailBrand): EmailMessage {
  return {
    subject: `${data.documentLabel} ${data.displayNo} - Payment Done`,
    html: shell(
      "#2E8B57",
      replaceTokens(PAYMENT_DONE_BODY, {
        display_no: data.displayNo,
        submitted_by_name: data.submittedByName,
        document_label: data.documentLabel,
        payee_name: data.payeeName,
        amount: data.amount,
        form_date: formatDateOnly(data.formDate),
      }),
      brand,
    ),
  };
}

/**
 * One email per payment entry (NEFT only), deliberately not a cumulative summary: each email is accurate only
 * to the moment that entry was recorded, with its own amount and remarks, and says plainly whether it was a
 * partial payment (with the remaining balance) or the final one that settles the advice.
 */
export function renderPaymentEntryEmail(data: PaymentEntryEmailData, brand: EmailBrand): EmailMessage {
  const statusLabel = data.isFinal ? "Payment Complete" : "Partial Payment Recorded";
  const statusSentence = data.isFinal ? " This is the final payment - the full payable amount has now been settled." : ` This is a partial payment; ₹ ${escapeHtml(data.remaining)} remains to be paid.`;
  return {
    subject: `${data.documentLabel} ${data.displayNo} - ${statusLabel}`,
    html: shell(
      "#2E8B57",
      replaceTokens(
        PAYMENT_ENTRY_BODY,
        {
          status_label: statusLabel,
          display_no: data.displayNo,
          submitted_by_name: data.submittedByName,
          document_label: data.documentLabel,
          payee_name: data.payeeName,
          entry_amount: data.entryAmount,
          remarks: data.remarks,
          total_paid: data.totalPaid,
          payable_amount: data.payableAmount,
          remaining: data.remaining,
          form_date: formatDateOnly(data.formDate),
        },
        { status_sentence: statusSentence },
      ),
      brand,
    ),
  };
}

export function renderVendorMsmeRequestEmail(data: VendorMsmeRequestEmailData, brand: EmailBrand): EmailMessage {
  return {
    subject: `MSME Status Declaration Required: ${data.vendorName}`,
    html: shell(
      "#E8A33D",
      replaceTokens(VENDOR_MSME_REQUEST_BODY, {
        vendor_name: data.vendorName,
        submitter_name: data.submitterName,
        deadline: data.deadline,
        org_title: brand.title,
      }),
      brand,
    ),
  };
}

// ---------------------------------------------------------------------------------------------
// Refund requests. Their own wording: a refund has no Tax Invoice, bill or payment mode, and the authority
// and the submitter both open the app (sign-in required) rather than a no-login link, so the generic
// templates above would say things that are not true for a refund.
// ---------------------------------------------------------------------------------------------

const refundIntro = (kicker: string, displayNo: string, color: string) =>
  `<tr><td style="padding:32px;"><p style="margin:0 0 4px;font-size:13px;color:${color};text-transform:uppercase;letter-spacing:.5px;font-weight:600;">${escapeHtml(kicker)}</p><h1 style="margin:0 0 20px;font-family:Georgia,'Times New Roman',serif;font-size:22px;color:#0B1F3A;">${escapeHtml(displayNo)}</h1>`;
const refundParagraph = (html: string) => `<p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#1F2937;">${html}</p>`;
const refundMoney = (amount: string | number) => `₹ ${escapeHtml(amount)}`;
const refundLinkNote = (href: string, brand: EmailBrand) =>
  `<p style="margin:0;font-size:12px;line-height:1.6;color:#9CA3AF;text-align:center;">Sign in with your ${escapeHtml(brand.orgName)} account to continue.<br>If the button doesn't work, copy this link into your browser:<br><a href="${escapeHtml(href)}" style="color:#2E8B57;word-break:break-all;">${escapeHtml(href)}</a></p></td></tr>`;

/** To the recommending authority when a refund names them. */
export function renderRefundAuthorityEmail(data: RefundAuthorityEmailData, brand: EmailBrand): EmailMessage {
  return {
    subject: `Recommendation Required: Third Party Refund Request ${data.displayNo}`,
    html: shell(
      "#E8A33D",
      `${refundIntro("Third Party Refund Request Recommendation", data.displayNo, "#6B7280")}${refundParagraph(`Dear ${escapeHtml(data.authorityName)},<br><br>You have been named as the Recommending Authority for this third party refund request, submitted by <strong>${escapeHtml(data.submittedByName)}</strong> on ${escapeHtml(formatDateOnly(data.requestDate))}. Please review the details and recommend it, or send it back with remarks.`)}${details([["Payee", escapeHtml(data.payeeName)], ["Amount", refundMoney(data.amount)], ["Reason", escapeHtml(data.natureOfExpenditure)]])}${button(escapeHtml(data.reviewLink), "Review &amp; Recommend")}${refundLinkNote(data.reviewLink, brand)}`,
      brand,
    ),
  };
}

/** To the submitter right after they submit. */
export function renderRefundSubmittedEmail(data: RefundSubmittedEmailData, brand: EmailBrand): EmailMessage {
  return {
    subject: `Third Party Refund Request ${data.displayNo} Submitted`,
    html: shell(
      "#2E8B57",
      `${refundIntro("Submission Confirmed", data.displayNo, "#2E8B57")}${refundParagraph(`Dear ${escapeHtml(data.submittedByName)},<br><br>Your third party refund request has been submitted. It has been routed to <strong>${escapeHtml(data.authorityName)}</strong> (Recommending Authority) for recommendation, and you will be emailed once they decide. You can find it at any time under <strong>My Third Party Refunds</strong> on your dashboard.`)}${details([["Payee", escapeHtml(data.payeeName)], ["Amount", refundMoney(data.amount)], ["Date", escapeHtml(formatDateOnly(data.requestDate))]])}${button(escapeHtml(data.myRefundsLink), "View My Third Party Refunds")}${refundLinkNote(data.myRefundsLink, brand)}`,
      brand,
    ),
  };
}

/** To the submitter when the authority recommends the refund. */
export function renderRefundRecommendedEmail(data: RefundRecommendedEmailData, brand: EmailBrand): EmailMessage {
  return {
    subject: `Third Party Refund Request ${data.displayNo} Recommended - Forwarded to Finance`,
    html: shell(
      "#2E8B57",
      `${refundIntro("Recommended", data.displayNo, "#2E8B57")}${refundParagraph(`Dear ${escapeHtml(data.submittedByName)},<br><br>Your third party refund request has been recommended by <strong>${escapeHtml(data.recommendedBy)}</strong> and forwarded to the Finance &amp; Accounts team for review and processing.`)}${details([["Payee", escapeHtml(data.payeeName)], ["Amount", refundMoney(data.amount)], ["Date", escapeHtml(formatDateOnly(data.requestDate))], ["Current Stage", "Awaiting Finance Review"]])}<p style="margin:0;font-size:13px;line-height:1.6;color:#6B7280;">The Finance &amp; Accounts team will continue processing your request.</p></td></tr>`,
      brand,
    ),
  };
}

/** To the submitter when the authority sends the refund back. */
export function renderRefundSentBackEmail(data: RefundSentBackEmailData, brand: EmailBrand): EmailMessage {
  return {
    subject: `Action Required: Third Party Refund Request ${data.displayNo} Sent Back`,
    html: shell(
      "#E8A33D",
      `${refundIntro("Action Required", data.displayNo, "#B45309")}${refundParagraph(`Dear ${escapeHtml(data.submittedByName)},<br><br>Your third party refund request has been sent back by <strong>${escapeHtml(data.sentBackBy)}</strong> and needs corrections. Please read the remarks below, then edit and resubmit the same request. It keeps its reference number and goes back to the same recommending authority.`)}${details([["Remarks", escapeHtml(data.remarks)], ["Payee", escapeHtml(data.payeeName)], ["Amount", refundMoney(data.amount)]])}${button(escapeHtml(data.editLink), "Edit and Resubmit")}${refundLinkNote(data.editLink, brand)}`,
      brand,
    ),
  };
}

/** To the submitter when the authority rejects the refund (final). */
export function renderRefundRejectedEmail(data: RefundRejectedEmailData, brand: EmailBrand): EmailMessage {
  return {
    subject: `Third Party Refund Request ${data.displayNo} Rejected`,
    // Same frame and colors as the Payment Advice "Rejected" email.
    html: shell(
      "#E8A33D",
      `${refundIntro("Rejected", data.displayNo, "#A21CAF")}${refundParagraph(`Dear ${escapeHtml(data.submittedByName)},<br><br>Your third party refund request has been rejected by <strong>${escapeHtml(data.rejectedBy)}</strong>. This is final: the request is closed and will not be processed or paid. The reason is below.`)}${details([["Reason", escapeHtml(data.remarks)], ["Payee", escapeHtml(data.payeeName)], ["Amount", refundMoney(data.amount)]])}<p style="margin:0;font-size:13px;line-height:1.6;color:#6B7280;">Reference number <strong>${escapeHtml(data.displayNo)}</strong> stays with this rejected request and will never be reused. If a refund is still needed, please submit a new third party refund request.</p></td></tr>`,
      brand,
    ),
  };
}
