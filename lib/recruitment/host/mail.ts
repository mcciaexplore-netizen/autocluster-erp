import "server-only";
import nodemailer from "nodemailer";

/**
 * Email for Recruitment (copied from the App Hub's src/lib/mail.ts, as for Attendance). The same SMTP settings as the rest of the ERP:
 * SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and the sender, SMTP_FROM (or the ERP's SMTP_FROM_EMAIL). With no SMTP_HOST and sender
 * nothing is sent and the caller is told. A message that fails to send is logged without its contents and reported, never thrown.
 */
export type MailResult = "sent" | "failed" | "not_configured";

type Transport = ReturnType<typeof nodemailer.createTransport>;
let transport: Transport | undefined;

/** The address the emails come from: SMTP_FROM, else the ERP's SMTP_FROM_EMAIL. Empty when neither is set. */
export const mailSender = () => (process.env.SMTP_FROM || process.env.SMTP_FROM_EMAIL || "").trim();
const mailConfigured = () => !!(process.env.SMTP_HOST?.trim() && mailSender());

function getTransport(): Transport {
  if (!transport) {
    const port = Number(process.env.SMTP_PORT) || 587;
    transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST!.trim(),
      port,
      secure: port === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS ?? "" } : undefined,
    });
  }
  return transport;
}

/** A file sent with an email (a calendar invitation, for instance). */
export type MailAttachment = { filename: string; content: string | Buffer; contentType: string };

/**
 * Sends one email from the sender address. Optional: `opts.text`, a plain-text version for mail apps that do not show HTML; `opts.replyTo`,
 * where replies go (without it they go back to the sender); `opts.attachments`, files sent with it.
 */
export async function sendMail(to: string, subject: string, html: string, opts: { text?: string; replyTo?: string; attachments?: MailAttachment[] } = {}): Promise<MailResult> {
  if (!mailConfigured()) return "not_configured";
  try {
    await getTransport().sendMail({
      from: mailSender(),
      to,
      subject,
      html,
      ...(opts.text ? { text: opts.text } : {}),
      ...(opts.replyTo ? { replyTo: opts.replyTo } : {}),
      ...(opts.attachments?.length ? { attachments: opts.attachments } : {}),
    });
    return "sent";
  } catch (e) {
    console.error("[recruitment] could not send email:", e instanceof Error ? e.message : "unknown error"); // never the message body: it holds a link
    return "failed";
  }
}

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
