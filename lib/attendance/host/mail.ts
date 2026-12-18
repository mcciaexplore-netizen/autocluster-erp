import "server-only";
import nodemailer from "nodemailer";

/**
 * Email for Attendance (copied from the App Hub's src/lib/mail.ts). The same SMTP settings as the rest of the ERP: SMTP_HOST, SMTP_PORT,
 * SMTP_USER, SMTP_PASS and the sender, SMTP_FROM (or the ERP's SMTP_FROM_EMAIL). With no SMTP_HOST and sender nothing is sent and the
 * caller is told. A message that fails to send is logged without its contents and reported, never thrown.
 */
export type MailResult = "sent" | "failed" | "not_configured";

type Transport = ReturnType<typeof nodemailer.createTransport>;
let transport: Transport | undefined;

const sender = () => (process.env.SMTP_FROM || process.env.SMTP_FROM_EMAIL || "").trim();
const mailConfigured = () => !!(process.env.SMTP_HOST?.trim() && sender());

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

/** Sends one email from the sender address. */
export async function sendMail(to: string, subject: string, html: string): Promise<MailResult> {
  if (!mailConfigured()) return "not_configured";
  try {
    await getTransport().sendMail({ from: sender(), to, subject, html });
    return "sent";
  } catch (e) {
    console.error("[attendance] could not send email:", e instanceof Error ? e.message : "unknown error"); // never the message body: it holds a link
    return "failed";
  }
}

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
