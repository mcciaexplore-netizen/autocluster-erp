/**
 * Every 15 minutes (vercel.json): the "no update" reminder for website enquiries, the due-date reminders for invoices, and venue
 * bookings (paying windows, pencil holds and approvals that ran out, "hold expiring" emails, online
 * refunds). Only the scheduler may call it (Bearer CRON_SECRET; lib/cron-auth.ts).
 */
import { db } from "@/db";
import { isVercelCron } from "@/lib/cron-auth";
import { sendInvoiceReminders } from "@/db/invoicing-pay-writer";
import { sendDisposalReminders } from "@/db/lab-report-writer";
import { sendTrfReminders } from "@/db/trf-writer";
import { sendWebsiteNudges } from "@/lib/crm/website-notify";
import { venueEvery15Minutes } from "@/lib/venues/jobs";
import { moduleOn } from "@/lib/module-switches";

export async function GET(request: Request) {
  if (!isVercelCron(request)) return Response.json({ error: "Not allowed." }, { status: 401 });
  const now = new Date();
  // Settings > Modules: a job of a switched-off module doesn't run.
  const nudges = (await moduleOn("crm")) ? await sendWebsiteNudges(db, now) : { reminded: 0 };
  // Quotations: the Test Request Form that has not come back after the number of days set in Settings > Quotations.
  const trf = (await moduleOn("quotations")) ? await sendTrfReminders(db, now) : { reminded: 0 };
  // Lab work: samples that have reached the end of their retention time (Settings > Lab work).
  const lab = (await moduleOn("lab")) ? await sendDisposalReminders(db, now) : { reminded: 0 };
  // Invoicing: payment reminders before and after an invoice's due date (Settings > Invoicing), once each, from 9 in the morning India time.
  const invoices = (await moduleOn("invoicing")) ? await sendInvoiceReminders(db, now) : { reminded: 0 };
  const venues = (await moduleOn("venues")) ? await venueEvery15Minutes(db, now) : "skipped: Venues is switched off";
  return Response.json({ ok: true, websiteReminders: nudges.reminded, trfReminders: trf.reminded, sampleDisposalReminders: lab.reminded, invoiceReminders: invoices.reminded, venues }, { headers: { "Cache-Control": "no-store" } });
}
