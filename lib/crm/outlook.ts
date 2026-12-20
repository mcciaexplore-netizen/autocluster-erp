/**
 * The Outlook mailbox for enquiries (Microsoft 365, read only). Staff choose which emails become enquiries; nothing is created
 * automatically. There are no keys in the code: the four settings below come from the environment, and without them the page says
 * "not connected" and shows made-up demo emails.
 *
 *   OUTLOOK_TENANT_ID, OUTLOOK_CLIENT_ID, OUTLOOK_CLIENT_SECRET   an app registered in the company's Microsoft 365 with the
 *                                                                 "Mail.Read" application permission
 *   OUTLOOK_MAILBOX                                                the shared mailbox that enquiries arrive in
 *
 * Plain module (no Next.js imports): the fetch function can be replaced, so tests never reach the internet.
 */

export interface InboxEmail {
  /** The mailbox's own id for the message. */
  id: string;
  subject: string;
  fromName: string | null;
  fromEmail: string | null;
  /** ISO time. */
  receivedAt: string;
  preview: string;
  /** Plain text. */
  body: string;
  hasAttachments: boolean;
  /** Opens the message in Outlook on the web. */
  webLink: string | null;
}

export interface OutlookConfig {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  mailbox: string;
}

type Env = Record<string, string | undefined>;

/** The settings, or null when any is missing (then the page shows "not connected"). */
export function outlookConfig(env: Env = process.env): OutlookConfig | null {
  const tenantId = env.OUTLOOK_TENANT_ID?.trim();
  const clientId = env.OUTLOOK_CLIENT_ID?.trim();
  const clientSecret = env.OUTLOOK_CLIENT_SECRET?.trim();
  const mailbox = env.OUTLOOK_MAILBOX?.trim();
  return tenantId && clientId && clientSecret && mailbox ? { tenantId, clientId, clientSecret, mailbox } : null;
}

/** Which of the four settings are missing, by name only (never a value), for the plain "not connected" note. */
export function missingOutlookSettings(env: Env = process.env): string[] {
  return ["OUTLOOK_TENANT_ID", "OUTLOOK_CLIENT_ID", "OUTLOOK_CLIENT_SECRET", "OUTLOOK_MAILBOX"].filter((k) => !env[k]?.trim());
}

export class OutlookError extends Error {}

type FetchLike = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

interface GraphMessage {
  id?: string;
  subject?: string | null;
  from?: { emailAddress?: { name?: string | null; address?: string | null } } | null;
  receivedDateTime?: string | null;
  bodyPreview?: string | null;
  body?: { content?: string | null } | null;
  hasAttachments?: boolean | null;
  webLink?: string | null;
}

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** One message from Microsoft Graph, as the page shows it. Null when it has no id. */
export function parseGraphMessage(m: GraphMessage): InboxEmail | null {
  if (!m?.id) return null;
  const body = (m.body?.content ?? m.bodyPreview ?? "").replace(/\r\n/g, "\n").trim();
  return {
    id: m.id,
    subject: clip((m.subject ?? "").trim() || "(no subject)", 300),
    fromName: m.from?.emailAddress?.name?.trim() || null,
    fromEmail: m.from?.emailAddress?.address?.trim().toLowerCase() || null,
    receivedAt: m.receivedDateTime ?? new Date(0).toISOString(),
    preview: clip((m.bodyPreview ?? body).replace(/\s+/g, " ").trim(), 200),
    body: clip(body, 20_000),
    hasAttachments: !!m.hasAttachments,
    webLink: m.webLink ?? null,
  };
}

/** The newest emails in the mailbox's inbox. Throws OutlookError with a plain sentence when Microsoft refuses. */
export async function fetchInbox(cfg: OutlookConfig, opts: { top?: number; fetch?: FetchLike } = {}): Promise<InboxEmail[]> {
  const f: FetchLike = opts.fetch ?? ((url, init) => fetch(url, init as RequestInit) as unknown as ReturnType<FetchLike>);
  const tokenRes = await f(`https://login.microsoftonline.com/${encodeURIComponent(cfg.tenantId)}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, scope: "https://graph.microsoft.com/.default", grant_type: "client_credentials" }).toString(),
  });
  if (!tokenRes.ok) throw new OutlookError("Outlook did not accept the sign-in settings. Please check them with the person who set up the app.");
  const token = ((await tokenRes.json()) as { access_token?: string }).access_token;
  if (!token) throw new OutlookError("Outlook did not give access. Please check the sign-in settings.");
  const top = Math.min(Math.max(opts.top ?? 30, 1), 50);
  const url =
    `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(cfg.mailbox)}/mailFolders/inbox/messages` +
    `?$top=${top}&$orderby=receivedDateTime desc&$select=id,subject,from,receivedDateTime,bodyPreview,body,hasAttachments,webLink`;
  const res = await f(url, { headers: { authorization: `Bearer ${token}`, prefer: 'outlook.body-content-type="text"' } });
  if (!res.ok) throw new OutlookError(res.status === 404 ? "That mailbox could not be found in Outlook." : "Outlook did not let us read the inbox just now. Please try again in a minute.");
  const list = ((await res.json()) as { value?: GraphMessage[] }).value ?? [];
  return list.map(parseGraphMessage).filter((x): x is InboxEmail => !!x);
}

/**
 * Made-up emails for the "not connected" demo (example.com addresses, invented people). `today` is an ISO date; the times are
 * spread over the last few days so the list looks lived in.
 */
export function demoInbox(today: string): InboxEmail[] {
  const at = (daysAgo: number, hour: number) => {
    const d = new Date(`${today}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() - daysAgo);
    d.setUTCHours(hour - 5, 30 - 0, 0, 0); // India is 5:30 ahead of UTC
    return d.toISOString();
  };
  return [
    { id: "demo-1", subject: "Quote for tensile testing of 30 rubber samples", fromName: "Meghna Kulkarni", fromEmail: "meghna@demo-rubber-works.example.com", receivedAt: at(0, 10), preview: "We need tensile and hardness tests on 30 rubber samples (drawings attached).", body: "Hello,\n\nWe need tensile and hardness tests on 30 rubber samples. Drawings are attached. Please share your rates and the time needed.\n\nMeghna Kulkarni\nPurchase, Demo Rubber Works\n98220 00001", hasAttachments: true, webLink: null },
    { id: "demo-2", subject: "Salt spray test, enquiry", fromName: "Rahul Pawar", fromEmail: "rahul@sample-fasteners.example.com", receivedAt: at(1, 15), preview: "Can you do a 96 hour salt spray test on zinc plated fasteners?", body: "Hi team,\n\nCan you do a 96 hour salt spray test on zinc plated fasteners? About 200 pieces. Please tell us the cost and the report format.\n\nRahul Pawar\nSample Fasteners", hasAttachments: false, webLink: null },
    { id: "demo-3", subject: "Battery pack test for our startup", fromName: "Anjali Deshmukh", fromEmail: "anjali@demo-ev-startup.example.com", receivedAt: at(2, 11), preview: "We are an incubatee and need a charge-discharge test on a 48 V pack.", body: "Dear ACDRI,\n\nWe are an incubatee and need a charge-discharge test on a 48 V battery pack, with a report for our customer.\n\nAnjali Deshmukh\nDemo EV Startup", hasAttachments: true, webLink: null },
    { id: "demo-4", subject: "Re: Invoice query", fromName: "Accounts, Sample Castings", fromEmail: "accounts@sample-castings.example.com", receivedAt: at(3, 9), preview: "Please resend invoice 0123 for our records.", body: "Please resend invoice 0123 for our records.\n\nThanks", hasAttachments: false, webLink: null },
    { id: "demo-5", subject: "3D printing of 20 prototype housings", fromName: "Sandeep Joshi", fromEmail: "sandeep@demo-auto-parts.example.com", receivedAt: at(4, 16), preview: "Need 20 ABS-like prototype housings, STL files attached.", body: "Hello,\n\nWe need 20 prototype housings in an ABS-like material. STL files are attached. Please quote, and tell us the earliest delivery.\n\nSandeep Joshi\nDemo Auto Parts", hasAttachments: true, webLink: null },
  ];
}

/** What the enquiry form starts with for an email (the person adds the rest). */
export function enquiryPrefillFromEmail(e: Pick<InboxEmail, "subject" | "fromName" | "fromEmail" | "body">) {
  return {
    title: clip(e.subject.replace(/^(re|fw|fwd):\s*/i, "").trim(), 200),
    contactName: e.fromName ?? "",
    email: e.fromEmail ?? "",
    notes: clip(e.body, 5000),
  };
}
