/** The email that goes with an invoice (the invoice and the issued test reports of the same project): plain functions for its checks and its default text. */

export const OUTBOX_LIMIT = { subject: 200, body: 4000, email: 200 } as const;

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const NOT_CONNECTED = "Email is not connected yet, so nothing is sent from here. Open the preview, download the files and send them yourself, then press \"I sent it\".";

export interface MailInput {
  toEmail: string;
  subject: string;
  body: string;
}

export type MailResult = { ok: true; value: MailInput } | { ok: false; message: string };

/** Checks and cleans what was typed. The message keeps its line breaks. */
export function checkMail(i: MailInput): MailResult {
  const toEmail = (i.toEmail ?? "").trim();
  if (!EMAIL_RE.test(toEmail) || toEmail.length > OUTBOX_LIMIT.email) return { ok: false, message: "Please write a correct email address." };
  const subject = (i.subject ?? "").replace(/\s+/g, " ").trim();
  if (!subject || subject.length > OUTBOX_LIMIT.subject) return { ok: false, message: `Please write a subject (up to ${OUTBOX_LIMIT.subject} characters).` };
  const body = (i.body ?? "").replace(/\r\n/g, "\n").trim();
  if (!body || body.length > OUTBOX_LIMIT.body) return { ok: false, message: `Please write the message (up to ${OUTBOX_LIMIT.body} characters).` };
  return { ok: true, value: { toEmail, subject, body } };
}

/** The text the email starts with: short, plain, with what is attached and when it falls due. */
export function defaultMail(x: { kind: string; number: string; date: string; amount: string; dueDate: string | null; attention: string; org: string; reports: string[] }): { subject: string; body: string } {
  const word = x.kind === "PROFORMA" ? "proforma invoice" : x.kind === "CREDIT" ? "credit note" : x.kind === "DEBIT" ? "debit note" : "tax invoice";
  const lines = [
    `Dear ${x.attention || "Sir / Madam"},`,
    "",
    `Please find attached ${word} ${x.number} dated ${x.date} for ${x.amount}${x.dueDate && x.kind === "TAX" ? `, payable by ${x.dueDate}` : ""}.`,
  ];
  if (x.reports.length) lines.push("", `The test report${x.reports.length === 1 ? "" : "s"} for the same work ${x.reports.length === 1 ? "is" : "are"} attached too: ${x.reports.join(", ")}.`);
  lines.push("", "Please write to us if anything needs to be corrected.", "", "Regards", x.org);
  return { subject: `${word[0].toUpperCase()}${word.slice(1)} ${x.number}${x.org ? ` from ${x.org}` : ""}`, body: lines.join("\n") };
}
