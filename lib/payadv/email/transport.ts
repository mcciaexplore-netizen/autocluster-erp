/**
 * How a Payment Desk email actually leaves (or is only previewed). Ported from the original Payment Advice
 * app's lib/email/notify.ts (send, dispatch and the provider clients); the mode, provider and credentials
 * are PLATFORM settings shared by every organisation (environment variables), only the sender's display
 * name and the logo are the organisation's own.
 *
 *  - EMAIL_MODE=live sends for real. ANYTHING else (unset included) is preview, the default and what
 *    localhost uses: the email is written to the server console AND recorded as an EMAIL_PREVIEW row in the
 *    organisation's audit log (details { kind, to, subject, html }, linked to the record), so a tester can read
 *    it and open its links on the back-office page /settings/payment-desk/emails. No network call is made.
 *  - EMAIL_PROVIDER=resend uses Resend (RESEND_API_KEY, EMAIL_FROM); anything else uses Gmail SMTP through
 *    nodemailer (GMAIL_USER, GMAIL_APP_PASSWORD; Gmail only sends "from" the signed-in account).
 *  - EMAIL_TEST_OVERRIDE_RECIPIENT redirects every live email to one test inbox, with the subject prefixed
 *    "[TEST - would go to: <real recipient>] "; the CC list is dropped, not redirected.
 *  - A live provider failure (network, rejected recipient, bad credentials, rate limit) never throws out of
 *    send(): email is a notification, never a gate for the workflow step that triggered it. It is logged and,
 *    when the email belongs to a record, written to that record's audit trail as EMAIL_SEND_FAILED, so a broken
 *    setup shows up in the admin UI and not only in the server log. Only sendVendorMsmeRequestEmail (which IS
 *    the action the person pressed) lets a live failure through.
 *
 * Passwords, keys and tokens are never logged.
 */
import "server-only";
import nodemailer from "nodemailer";
import { Resend } from "resend";
import { db } from "@/db";
import { writeAuditSafe } from "@/db/payadv/audit-writer";
import type { OrgLogo } from "../logo";
import { readOrgSettings } from "../org-settings";
import { isLiveMode } from "./mode";
import { LOGO_CID } from "./templates";
import { EMAIL_PREVIEW_ACTION, EMAIL_SEND_FAILED_ACTION, type EmailAttachment, type EmailMessage, type PaEmailAuditLink, type PaEmailOrg, type SendOutcome } from "./types";

export type EmailProvider = "gmail" | "resend";

export { isLiveMode };

/**
 * EMAIL_PROVIDER=resend or =gmail chooses. ERPOne: when it is not set, Resend (the ERP's own email set-up) is used if
 * RESEND_API_KEY is set, otherwise Gmail SMTP with an App Password (the original app's default).
 */
export function getProvider(): EmailProvider {
  if (process.env.EMAIL_PROVIDER === "resend" || process.env.EMAIL_PROVIDER === "gmail") return process.env.EMAIL_PROVIDER;
  return process.env.RESEND_API_KEY ? "resend" : "gmail";
}

/** The plain sender address of the platform (no display name). Throws when it is not configured. */
function senderAddress(): string {
  if (getProvider() === "gmail") {
    // Gmail SMTP requires "from" to match the authenticated account.
    const user = process.env.GMAIL_USER;
    if (!user) throw new Error("GMAIL_USER environment variable is not set");
    return user;
  }
  const configured = process.env.EMAIL_FROM || "onboarding@resend.dev";
  // EMAIL_FROM may be written "Name <address>": only the address is the platform's; the name is the organisation's.
  return /<([^<>]+)>/.exec(configured)?.[1]?.trim() || configured.trim();
}

/** What the sender's name reads in the recipient's inbox: the organisation's "email from name" setting, else its name. */
export function emailFromName(org: Pick<PaEmailOrg, "name" | "settings">): string {
  return readOrgSettings(org.settings).emailFromName || org.name;
}

/** `"Display Name" <address>`; the name is stripped of anything that could break the header. */
export function formatFrom(displayName: string, address: string): string {
  const name = displayName.replace(/[\u0000-\u001f\u007f"\\<>]/g, " ").replace(/\s+/g, " ").trim();
  return name ? `"${name}" <${address}>` : address;
}

// Providers are built lazily (never at import) and only when needed, so importing this file requires no
// credentials. Cached per credential, so a changed environment variable is picked up.
let cachedGmail: { key: string; transport: nodemailer.Transporter } | null = null;
function getGmailTransport(): nodemailer.Transporter {
  const user = process.env.GMAIL_USER;
  const pass = process.env.GMAIL_APP_PASSWORD;
  if (!user || !pass) throw new Error("GMAIL_USER / GMAIL_APP_PASSWORD environment variables are not set");
  const key = `${user}\u0000${pass}`;
  if (!cachedGmail || cachedGmail.key !== key) cachedGmail = { key, transport: nodemailer.createTransport({ service: "gmail", auth: { user, pass } }) };
  return cachedGmail.transport;
}

let cachedResend: { key: string; client: Resend } | null = null;
function getResendClient(): Resend {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error("RESEND_API_KEY environment variable is not set");
  if (!cachedResend || cachedResend.key !== apiKey) cachedResend = { key: apiKey, client: new Resend(apiKey) };
  return cachedResend.client;
}

const oneLine = (text: string) => text.replace(/[\r\n]+/g, " ").trim();

function logoAttachment(logo: OrgLogo) {
  return { filename: `logo.${logo.format === "jpg" ? "jpg" : "png"}`, content: logo.data, contentType: logo.format === "jpg" ? "image/jpeg" : "image/png" };
}

/**
 * The one place that hands an email to a provider. Both providers behave the same to the caller: it resolves
 * with an id, or throws (Resend returns `{ error }` for API-level failures; that is converted into a throw).
 * The organisation's logo, when it has one, travels with the email under the CID the templates reference.
 */
async function dispatch(
  org: Pick<PaEmailOrg, "name" | "settings">,
  to: string,
  subject: string,
  html: string,
  logo: OrgLogo | null,
  options?: { cc?: string[]; attachments?: EmailAttachment[] },
): Promise<{ id?: string }> {
  const from = formatFrom(emailFromName(org), senderAddress());
  const cc = options?.cc?.length ? options.cc : undefined;
  const callerAttachments = options?.attachments?.length ? options.attachments : [];
  const logoPart = logo ? [logoAttachment(logo)] : [];
  if (getProvider() === "gmail") {
    const attachments = [...logoPart.map((part) => ({ ...part, cid: LOGO_CID })), ...callerAttachments];
    const info = await getGmailTransport().sendMail({ from, to, cc, subject, html, attachments });
    return { id: info.messageId };
  }
  const attachments = [...logoPart.map((part) => ({ ...part, contentId: LOGO_CID })), ...callerAttachments];
  const result = await getResendClient().emails.send({ from, to, cc, subject, html, attachments });
  if (result.error) throw new Error(`Resend error: ${JSON.stringify(result.error)}`);
  return { id: result.data?.id };
}

const linkColumns = (link?: PaEmailAuditLink) => ({
  requestId: link && "requestId" in link ? link.requestId : null,
  refundId: link && "refundId" in link ? link.refundId : null,
  vendorRequestId: link && "vendorRequestId" in link ? link.vendorRequestId : null,
});

/** Preview: the server console, plus an EMAIL_PREVIEW row in this organisation's audit log (best effort, never throws). */
async function previewEmail(org: Pick<PaEmailOrg, "id">, kind: string, to: string | null, message: EmailMessage, link: PaEmailAuditLink | undefined, extra: Record<string, unknown> = {}): Promise<void> {
  console.info(`[Email preview: ${kind}] to ${to ?? "(no email on file)"}`, message);
  await writeAuditSafe(db, {
    orgId: org.id,
    ...linkColumns(link),
    action: EMAIL_PREVIEW_ACTION,
    actor: "System",
    details: { kind, to, subject: message.subject, html: message.html, ...extra },
  });
}

export interface SendArgs {
  org: PaEmailOrg;
  /** Plain words naming the email, e.g. "sent back" (logged and stored with the audit row). */
  kind: string;
  /** The recipient; null = nobody to send to (always a preview, even in live mode). */
  to: string | null;
  message: EmailMessage;
  /** The organisation's logo bytes when it has a usable one (the templates then reference it by CID). */
  logo: OrgLogo | null;
  /** Which record a failed send / preview is written against. */
  link?: PaEmailAuditLink;
}

/**
 * Previews or sends one email and says what happened. Never throws.
 *  - preview mode, or no recipient: console + EMAIL_PREVIEW audit row, returns "preview";
 *  - live: sends (with the test-recipient override when set), returns "sent", or "failed" after logging the
 *    error and writing an EMAIL_SEND_FAILED audit row (when a record is given).
 */
export async function sendEmail({ org, kind, to, message, logo, link }: SendArgs): Promise<SendOutcome> {
  if (!isLiveMode() || !to) {
    await previewEmail(org, kind, to, message, link, { hasLogo: !!logo });
    return "preview";
  }

  const override = process.env.EMAIL_TEST_OVERRIDE_RECIPIENT;
  const recipient = override || to;
  const subject = oneLine(override ? `[TEST - would go to: ${to}] ${message.subject}` : message.subject);
  const provider = getProvider();
  try {
    const result = await dispatch(org, recipient, subject, message.html, logo);
    console.info(`[Email sent: ${kind}] to ${recipient}${override ? ` (redirected from ${to})` : ""}, id ${result.id}`);
    return "sent";
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`[Email] Failed to send "${kind}" via ${provider}: ${reason}`);
    if (link) {
      await writeAuditSafe(db, {
        orgId: org.id,
        ...linkColumns(link),
        action: EMAIL_SEND_FAILED_ACTION,
        actor: "System",
        details: { kind, provider, error: reason.slice(0, 1000) },
      });
    }
    return "failed";
  }
}

/**
 * The MSME statutory-notice email, sent straight to a vendor on the submitter's behalf. Unlike send() this
 * call IS the primary action ("Send Email" pressed, the person expects to know whether it went), so in live
 * mode a provider failure is thrown for the route to turn into an error answer. Preview mode is identical to
 * every other email (console + EMAIL_PREVIEW row, treated as success). The CC list is the caller's (the
 * submitter and the organisation's own extra address); it is dropped, not redirected, when the test
 * recipient override is set.
 */
export async function sendMsmeEmail(args: {
  org: PaEmailOrg;
  to: string;
  cc: string[];
  attachments: EmailAttachment[];
  message: EmailMessage;
  logo: OrgLogo | null;
  link?: PaEmailAuditLink;
}): Promise<{ messageId?: string }> {
  const { org, to, cc, attachments, message, logo, link } = args;
  if (!isLiveMode()) {
    await previewEmail(org, "vendor MSME request", to, message, link, { hasLogo: !!logo, cc, attachments: attachments.map((a) => a.filename) });
    return {};
  }
  const override = process.env.EMAIL_TEST_OVERRIDE_RECIPIENT;
  const recipient = override || to;
  // Dropped, not redirected, when overriding: copying the real submitter on a test send would defeat the override's purpose.
  const ccRecipients = override ? [] : cc;
  const subject = oneLine(override ? `[TEST - would go to: ${to}] ${message.subject}` : message.subject);
  const result = await dispatch(org, recipient, subject, message.html, logo, { cc: ccRecipients, attachments });
  console.info(`[Email sent: vendor MSME request] to ${recipient}${override ? ` (redirected from ${to})` : ""}, cc ${ccRecipients.join(", ") || "(none)"}, id ${result.id}`);
  return { messageId: result.id };
}
