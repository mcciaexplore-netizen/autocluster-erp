/**
 * Sending email through Resend (the same service the website uses). Every email is written to
 * email_log, sent or not. With a dedupe key, an email is sent at most once even if two requests
 * try at the same moment. Plain Node (no Next.js imports): used by routes, the scheduled job and tests.
 *
 * Settings: RESEND_API_KEY and EMAIL_FROM (e.g. "ERPOne <erp@yourdomain>"); EMAIL_REPLY_TO optional.
 * Without them nothing is sent: each email is logged as SKIPPED and, for an enquiry, its history says
 * "… not sent: email not set up". Nothing fails because of it.
 */
import { eq } from "drizzle-orm";
import type { DB } from "../db/client";
import { emailLog, leadEvents, venueBookingEvents } from "../db/schema";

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

export const NOT_SET_UP = "Email isn't set up on this copy of the ERP.";
export const TEST_ADDRESS = "Demo or test address: not sent.";

export const resendSender: EmailSender = async (e) => {
  if (!emailConfigured()) return { status: "SKIPPED", detail: NOT_SET_UP };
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
  bookingId?: string | null;
  /** Same key twice: the second is not sent. */
  dedupeKey?: string | null;
}

/** Sends one email and logs it. Never throws: an email problem must not undo the work. Returns the status, or "DUPLICATE". */
export async function sendLogged(db: DB, e: LoggedEmail): Promise<SendResult["status"] | "DUPLICATE"> {
  try {
    const base = { kind: e.kind, leadId: e.leadId ?? null, bookingId: e.bookingId ?? null, toAddress: e.to.slice(0, 300), subject: e.subject.slice(0, 300), dedupeKey: e.dedupeKey ?? null };
    // Claim the email first (the unique key stops a second copy), then send.
    const [row] = await db.insert(emailLog).values({ ...base, status: "SENDING" }).onConflictDoNothing().returning({ id: emailLog.id });
    if (!row) return "DUPLICATE";
    // No email service yet: say so (even for a test address), so the history shows what to set up.
    const r: SendResult = !g.erpEmailSender && !emailConfigured() ? { status: "SKIPPED", detail: NOT_SET_UP } : undeliverable(e.to) ? { status: "SKIPPED", detail: TEST_ADDRESS } : await currentSender()(e);
    await db
      .update(emailLog)
      .set(r.status === "SENT" ? { status: "SENT", providerId: r.id } : { status: r.status, detail: r.detail })
      .where(eq(emailLog.id, row.id));
    // An email about an enquiry that didn't go out is written in the enquiry's history, with the reason.
    if (r.status !== "SENT" && e.leadId) {
      await db
        .insert(leadEvents)
        .values({ leadId: e.leadId, type: "EMAIL", message: notSentLine(e.kind, e.to, r.detail), data: { kind: e.kind, status: r.status }, createdBy: "System" })
        .catch(() => undefined);
    }
    if (e.bookingId) {
      await db
        .insert(venueBookingEvents)
        .values({ bookingId: e.bookingId, type: "EMAIL", message: r.status === "SENT" ? `${KIND_LABEL[e.kind] ?? "Email"} sent (${e.to})` : notSentLine(e.kind, e.to, r.detail), by: "System", data: { kind: e.kind, status: r.status } })
        .catch(() => undefined);
    }
    return r.status;
  } catch (err) {
    console.error("email", err instanceof Error ? err.message : err);
    return "FAILED";
  }
}

const KIND_LABEL: Record<string, string> = {
  "website-ack": "Acknowledgement to the visitor",
  "website-team": "New-enquiry email to the team",
  "website-stage": "Stage email to the visitor",
  "website-nudge": "No-update reminder to the team",
  "venue-received": "Booking received email",
  "venue-approved": "Payment link email",
  "venue-declined": "Declined email",
  "venue-payment_received": "Payment received email",
  "venue-confirmed": "Booking confirmed email",
  "venue-expiring": "Hold expiring email",
  "venue-expired": "Hold expired email",
  "venue-released": "Pencil released email",
  "venue-cancelled": "Cancellation email",
  "venue-balance_due": "Balance due email",
  "venue-event_reminder": "Event reminder email",
  "venue-team": "Copy to the venue team",
};

/** "Acknowledgement to the visitor not sent: email not set up (ravi@sampleseals.in)" */
export function notSentLine(kind: string, to: string, detail: string): string {
  const reason = detail === NOT_SET_UP ? "email not set up" : detail === TEST_ADDRESS ? "demo or test address" : "the email service didn't accept it";
  return `${KIND_LABEL[kind] ?? "Email"} not sent: ${reason} (${to})`;
}
