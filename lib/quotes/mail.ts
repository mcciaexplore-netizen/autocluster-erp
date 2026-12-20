/**
 * Sending the Test Request Form by email. Email is not connected yet, so the form waits in the outbox (Quotations > Outbox) with a
 * preview and the Word file to download. There are no keys in the code: the same Outlook settings as the enquiry inbox
 * (lib/crm/outlook.ts) switch sending on, and without them the page says "not connected".
 *
 *   OUTLOOK_TENANT_ID, OUTLOOK_CLIENT_ID, OUTLOOK_CLIENT_SECRET, OUTLOOK_MAILBOX     as for the inbox (the app also needs "Mail.Send")
 *
 * Plain module: the fetch function can be replaced, so tests never reach the internet.
 */
import { outlookConfig, type OutlookConfig } from "@/lib/crm/outlook";

type Env = Record<string, string | undefined>;
export const mailConnected = (env: Env = process.env): boolean => !!outlookConfig(env);
export const NOT_CONNECTED_NOTE = "Email is not connected yet, so the form waits in the outbox. You can preview it and download the Word file to send it yourself.";

export interface OutgoingMail {
  to: string;
  subject: string;
  body: string;
  /** The file that goes with the email; a Word file unless the content type says otherwise (a test report is a PDF). */
  attachment?: { name: string; bytes: Uint8Array; contentType?: string };
}

type Fetch = typeof fetch;

async function token(cfg: OutlookConfig, f: Fetch): Promise<string> {
  const r = await f(`https://login.microsoftonline.com/${encodeURIComponent(cfg.tenantId)}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, scope: "https://graph.microsoft.com/.default", grant_type: "client_credentials" }),
  });
  if (!r.ok) throw new Error("The mailbox did not accept the sign-in.");
  return ((await r.json()) as { access_token: string }).access_token;
}

/** Sends one email from the enquiry mailbox. Throws a plain message when it cannot. */
export async function sendMail(mail: OutgoingMail, env: Env = process.env, f: Fetch = fetch): Promise<void> {
  const cfg = outlookConfig(env);
  if (!cfg) throw new Error(NOT_CONNECTED_NOTE);
  const t = await token(cfg, f);
  const message = {
    subject: mail.subject,
    body: { contentType: "Text", content: mail.body },
    toRecipients: [{ emailAddress: { address: mail.to } }],
    ...(mail.attachment
      ? {
          attachments: [
            {
              "@odata.type": "#microsoft.graph.fileAttachment",
              name: mail.attachment.name,
              contentType: mail.attachment.contentType ?? "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
              contentBytes: Buffer.from(mail.attachment.bytes).toString("base64"),
            },
          ],
        }
      : {}),
  };
  const r = await f(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(cfg.mailbox)}/sendMail`, {
    method: "POST",
    headers: { Authorization: `Bearer ${t}`, "Content-Type": "application/json" },
    body: JSON.stringify({ message, saveToSentItems: true }),
  });
  if (!r.ok) throw new Error("The mailbox could not send the email.");
}
