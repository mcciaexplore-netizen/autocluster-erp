/**
 * Settings > Connections: every outside service the ERP uses, whether it is set up on this copy, and which modules need it.
 * Only the NAMES of the environment variables are known here. Their values stay in Vercel's environment variables:
 * they are never shown, never sent to the browser and never stored in the database. "Set" means "not empty", nothing more.
 */

export type ConnectionStatus = "CONNECTED" | "NOT_SET_UP" | "OPTIONAL";

export interface Connection {
  key: string;
  name: string;
  /** What it does, in plain words. */
  purpose: string;
  /** The modules that use it. */
  modules: string[];
  /** All of these must be set for it to count as connected. */
  needs: string[];
  /** Extra settings it reads when present (models, sender name and so on); never required. */
  extras?: string[];
  /** Without it the ERP still works (that feature is simply off), so a missing one shows as Optional. */
  optional?: boolean;
  /** What happens while it is not set up. */
  without: string;
}

export const CONNECTIONS: Connection[] = [
  {
    key: "database",
    name: "Database (Neon Postgres)",
    purpose: "Holds all ERP data, Payment Desk and HR Studio included.",
    modules: ["All"],
    needs: ["DATABASE_URL"],
    extras: ["DATABASE_URL_UNPOOLED"],
    without: "Nothing works.",
  },
  {
    key: "auth",
    name: "Sign-in",
    purpose: "Signs people in and keeps their sessions safe.",
    modules: ["All"],
    needs: ["AUTH_SECRET"],
    extras: ["BETTER_AUTH_URL", "DEMO_PASSWORD", "DEMO_MODE"],
    without: "Nobody can sign in.",
  },
  {
    key: "blob",
    name: "File storage (Vercel Blob or Amazon S3, private)",
    purpose:
      "Uploaded files: purchase orders, invoices, photos, Payment Desk attachments, and Audio Translation recordings (deleted right after transcription). Vercel Blob by default; Amazon S3 with STORAGE_PROVIDER=s3 (then S3_BUCKET is needed instead of BLOB_READ_WRITE_TOKEN).",
    modules: ["Orders & Billing", "Inventory", "Venues", "Payment Desk", "Audio Translation"],
    needs: ["BLOB_READ_WRITE_TOKEN"],
    extras: ["BLOB_STORE_ID", "BLOB_FOLDER", "STORAGE_PROVIDER", "APP_ENV", "S3_BUCKET", "S3_REGION"],
    without: "Uploads are refused with a plain message.",
  },
  {
    key: "resend",
    name: "Email (Resend)",
    purpose: "Sends the ERP's emails: enquiries, venue bookings, Payment Desk, Approvals and HR Studio notices.",
    modules: ["CRM", "Venues", "Website", "Payment Desk", "Approvals", "HR"],
    needs: ["RESEND_API_KEY", "EMAIL_FROM"],
    extras: ["EMAIL_REPLY_TO", "EMAIL_MODE", "EMAIL_PROVIDER", "EMAIL_TEST_OVERRIDE_RECIPIENT"],
    optional: true,
    without: "Emails are not sent; each one is logged as \"not sent: email not set up\". Payment Desk shows them as previews.",
  },
  {
    key: "smtp",
    name: "Email (your own SMTP server)",
    purpose: "Only if you'd rather not use Resend: HR Studio and Approvals can send through any SMTP server instead.",
    modules: ["HR", "Approvals"],
    needs: ["SMTP_HOST", "SMTP_USER", "SMTP_PASS"],
    extras: ["SMTP_PORT", "SMTP_FROM_EMAIL", "SMTP_FROM"],
    optional: true,
    without: "HR Studio and Approvals send through Resend when it is set up.",
  },
  {
    key: "gmail",
    name: "Email (Gmail account)",
    purpose: "Payment Desk can send from one Gmail account instead of Resend (EMAIL_PROVIDER=gmail).",
    modules: ["Payment Desk"],
    needs: ["GMAIL_USER", "GMAIL_APP_PASSWORD"],
    optional: true,
    without: "Not needed when Resend is set up.",
  },
  {
    key: "groq",
    name: "Groq (speech to text and writing)",
    purpose: "Turns recordings into transcripts, then writes the minutes, report, brief and translations.",
    modules: ["Audio Translation"],
    needs: ["GROQ_API_KEY"],
    extras: ["GROQ_TRANSCRIPTION_MODEL", "GROQ_DOCUMENT_MODEL", "GROQ_FOLLOWUP_MODEL", "GROQ_CHUNK_MINUTES", "GROQ_CHUNK_CONCURRENCY", "MAX_AUDIO_UPLOAD_MB"],
    without: "Audio Translation says \"Groq is not configured yet\" and does nothing.",
  },
  {
    key: "anthropic",
    name: "Claude (Anthropic)",
    purpose: "Writes Audio Translation's documents instead of Groq, when DOCUMENT_PROVIDER says so.",
    modules: ["Audio Translation"],
    needs: ["ANTHROPIC_API_KEY"],
    extras: ["DOCUMENT_PROVIDER", "ANTHROPIC_WORKSPACE_ID", "CLAUDE_DOCUMENT_MODEL", "CLAUDE_FOLLOWUP_MODEL"],
    optional: true,
    without: "Groq writes the documents.",
  },
  {
    key: "fireflies",
    name: "Fireflies",
    purpose: "Brings in a meeting transcript from a Fireflies link instead of a recording.",
    modules: ["Audio Translation"],
    needs: ["FIREFLIES_API_KEY"],
    optional: true,
    without: "Fireflies links can't be used; recordings and uploads still work.",
  },
  {
    key: "gemini",
    name: "Gemini (Google AI)",
    purpose: "Reads an uploaded invoice and fills in the Payment Desk form; HR Studio's smart features.",
    modules: ["Payment Desk", "HR"],
    needs: ["GEMINI_API_KEY"],
    extras: ["GEMINI_MODEL"],
    optional: true,
    without: "Invoice details are typed by hand.",
  },
  {
    key: "razorpay",
    name: "Razorpay (online payments)",
    purpose: "Hall booking payments from the website, and payment links.",
    modules: ["Venues", "Website"],
    needs: ["RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET"],
    optional: true,
    without: "Visitors can't pay online; staff record payments by hand.",
  },
  {
    key: "gst",
    name: "GST number lookup",
    purpose: "Fills in a company's legal name and address from its GSTIN.",
    modules: ["Customers", "Venues", "Website"],
    needs: ["GST_VERIFY_API_URL", "GST_VERIFY_API_KEY"],
    optional: true,
    without: "The GSTIN is only checked for its format; details are typed by hand.",
  },
  {
    key: "website",
    name: "Company website",
    purpose: "The website's server talks to the ERP with a signed key: halls, bookings, enquiries, job openings.",
    modules: ["Website", "Venues", "CRM"],
    needs: ["WEBSITE_API_KEY_ID", "WEBSITE_API_SECRET"],
    extras: ["WEBSITE_URL"],
    optional: true,
    without: "The website can't reach the ERP; its booking and enquiry forms say so.",
  },
  {
    key: "cron",
    name: "Scheduled jobs (Vercel Cron)",
    purpose: "Every-15-minutes and nightly jobs: hold expiry, reminders, clean-ups.",
    modules: ["Venues", "CRM", "Approvals", "Payment Desk"],
    needs: ["CRON_SECRET"],
    optional: true,
    without: "The scheduled jobs refuse to run.",
  },
  {
    key: "tally",
    name: "Tally",
    purpose: "Billing exports are Excel files you import into Tally. No live connection, so nothing to set up.",
    modules: ["Orders & Billing", "Payment Desk"],
    needs: [],
    optional: true,
    without: "Nothing: the export works without any key.",
  },
];

/** A Connection with its status on this copy, and which of its settings are missing (names only). */
export interface ConnectionRow extends Connection {
  status: ConnectionStatus;
  missing: string[];
  extrasSet: string[];
}

const isSet = (env: Record<string, string | undefined>, name: string) => !!env[name]?.trim();

/** File storage needs S3_BUCKET instead of the Blob token when STORAGE_PROVIDER=s3 (AWS credentials come from the role). */
function forProvider(c: Connection, env: Record<string, string | undefined>): Connection {
  if (c.key !== "blob" || (env.STORAGE_PROVIDER ?? "").trim().toLowerCase() !== "s3") return c;
  return { ...c, needs: ["S3_BUCKET"], extras: (c.extras ?? []).filter((n) => n !== "S3_BUCKET") };
}

export function connectionRows(env: Record<string, string | undefined> = process.env): ConnectionRow[] {
  return CONNECTIONS.map((row) => {
    const c = forProvider(row, env);
    const missing = c.needs.filter((n) => !isSet(env, n));
    const status: ConnectionStatus = c.needs.length === 0 ? "OPTIONAL" : missing.length === 0 ? "CONNECTED" : c.optional ? "OPTIONAL" : "NOT_SET_UP";
    return { ...c, status, missing, extrasSet: (c.extras ?? []).filter((n) => isSet(env, n)) };
  });
}
