/**
 * Sending email through Resend (the same service the website uses). Every email is written to
 * email_log, sent or not. With a dedupe key, an email is sent at most once even if two requests
 * try at the same moment. Plain Node (no Next.js imports): used by routes, the scheduled job and tests.
 *
 * Settings: RESEND_API_KEY and EMAIL_FROM (e.g. "ERPOne <erp@yourdomain>"); EMAIL_REPLY_TO optional.
 * Without them nothing is sent and each email is logged as SKIPPED.
 */
import { eq } from "drizzle-orm";
import type { DB } from "../db/client";
import { emailLog } from "../db/schema";

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  replyTo?: string | null;
}

export type SendResult = { status: "SENT"; id: string } | { status: "FAILED" | "SKIPPED"; detail: string };
export type EmailSender = (e: OutgoingEmail) => Promise<SendResult>;

export function emailConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return !!env.RESEND_API_KEY && !!env.EMAIL_FROM;
}

/** Demo and test addresses that must never get real email. */
export function undeliverable(address: string): boolean {
  const a = address.trim().toLowerCase();
  return !a.includes("@") || /@(.+\.)?(example\.(com|org|net)|[a-z0-9.-]+\.example|localhost|test|invalid)$/.test(a);
}

export const resendSender: EmailSender = async (e) => {
  if (!emailConfigured()) return { status: "SKIPPED", detail: "Email isn't set up on this copy of the ERP." };
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.EMAIL_FROM,
        to: [e.to],
        subject: e.subject,
        text: e.text,
        ...(e.replyTo || process.env.EMAIL_REPLY_TO ? { reply_to: e.replyTo || process.env.EMAIL_REPLY_TO } : {}),
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (!res.ok || !body.id) return { status: "FAILED", detail: `Resend said ${res.status}: ${(body.message ?? "").slice(0, 200)}` };
    return { status: "SENT", id: body.id };
  } catch (err) {
    return { status: "FAILED", detail: err instanceof Error ? err.message.slice(0, 200) : "Couldn't reach the email service." };
  }
};

// Tests swap the sender so nothing leaves the computer.
const g = globalThis as unknown as { erpEmailSender?: EmailSender };
export function setEmailSender(fn: EmailSender | null) {
  g.erpEmailSender = fn ?? undefined;
}
const currentSender = (): EmailSender => g.erpEmailSender ?? resendSender;

export interface LoggedEmail extends OutgoingEmail {
  kind: string;
  leadId?: string | null;
  /** Same key twice: the second is not sent. */
  dedupeKey?: string | null;
}

/** Sends one email and logs it. Never throws: an email problem must not undo the work. Returns the status, or "DUPLICATE". */
export async function sendLogged(db: DB, e: LoggedEmail): Promise<SendResult["status"] | "DUPLICATE"> {
  try {
    const base = { kind: e.kind, leadId: e.leadId ?? null, toAddress: e.to.slice(0, 300), subject: e.subject.slice(0, 300), dedupeKey: e.dedupeKey ?? null };
    // Claim the email first (the unique key stops a second copy), then send.
    const [row] = await db.insert(emailLog).values({ ...base, status: "SENDING" }).onConflictDoNothing().returning({ id: emailLog.id });
    if (!row) return "DUPLICATE";
    const r: SendResult = undeliverable(e.to) ? { status: "SKIPPED", detail: "Demo or test address: not sent." } : await currentSender()(e);
    await db
      .update(emailLog)
      .set(r.status === "SENT" ? { status: "SENT", providerId: r.id } : { status: r.status, detail: r.detail })
      .where(eq(emailLog.id, row.id));
    return r.status;
  } catch (err) {
    console.error("email", err instanceof Error ? err.message : err);
    return "FAILED";
  }
}
