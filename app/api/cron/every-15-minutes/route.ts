/**
 * Every 15 minutes (vercel.json): the "no update" reminder for website enquiries, the due-date reminders for invoices, and venue
 * bookings (paying windows, pencil holds and approvals that ran out, "hold expiring" emails, online
 * refunds), the Purchase reminders (late deliveries, requests waiting too long), and Maintenance (machine statuses, preventive
 * requests, reminders). Only the scheduler may call it (Bearer CRON_SECRET; lib/cron-auth.ts).
 */
import { db } from "@/db";
import { isVercelCron } from "@/lib/cron-auth";
import { sendLateChallanNotices } from "@/db/challan-late-notices";
import { sendFollowUpNotices } from "@/db/follow-up-notices";
import { sendAgmOverdueList, sendInvoiceReminders } from "@/db/invoicing-pay-writer";
import { sendDisposalReminders } from "@/db/lab-report-writer";
import { sendOpenPoNotices } from "@/db/open-po-notices";
import { sendPurchaseNotices } from "@/db/purchase-notices";
import { adminEvery15Minutes } from "@/db/admin-jobs";
import { incubationEvery15Minutes } from "@/db/incubation-jobs";
import { trainingEvery15Minutes } from "@/db/training-jobs";
import { documentsEvery15Minutes } from "@/db/documents-jobs";
import { maintenanceEvery15Minutes } from "@/db/maintenance-jobs";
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
  // Follow-ups (from 09:00 India time): sent quotations with no answer, and follow-ups planned for today. One notice a person a day.
  const followUps = await sendFollowUpNotices(db, now, { crm: await moduleOn("crm"), quotations: await moduleOn("quotations") }).catch((e) => {
    console.error("[cron] Follow-up reminders failed:", e instanceof Error ? e.message : "unknown error");
    return null;
  });
  // Lab work: samples that have reached the end of their retention time (Settings > Lab work).
  const lab = (await moduleOn("lab")) ? await sendDisposalReminders(db, now) : { reminded: 0 };
  // Invoicing: payment reminders before and after an invoice's due date (Settings > Invoicing), once each, from 9 in the morning India time.
  const invoices = (await moduleOn("invoicing")) ? await sendInvoiceReminders(db, now) : { reminded: 0 };
  // On Monday from 9: the AGM's list of invoices more than 30 days overdue, and the customer POs that are not fully billed.
  const weekly = (await moduleOn("invoicing"))
    ? await Promise.all([sendAgmOverdueList(db, now), sendOpenPoNotices(db, now)]).catch((e) => {
        console.error("[cron] Weekly invoicing lists failed:", e instanceof Error ? e.message : "unknown error");
        return null;
      })
    : null;
  // Purchase: a late delivery, a request that waits too long and a vendor agreement about to end, on the bell (not before 09:00 India time).
  const purchase = (await moduleOn("purchase"))
    ? await sendPurchaseNotices(db, now).catch((e) => {
        console.error("[cron] Purchase reminders failed:", e instanceof Error ? e.message : "unknown error");
        return null;
      })
    : { skipped: "Purchase is switched off." };
  // Projects: items a vendor has not sent back by the expected date.
  const challans = (await moduleOn("projects"))
    ? await sendLateChallanNotices(db, now).catch((e) => {
        console.error("[cron] Late challan notices failed:", e instanceof Error ? e.message : "unknown error");
        return null;
      })
    : null;
  const venues = (await moduleOn("venues")) ? await venueEvery15Minutes(db, now) : "skipped: Venues is switched off";
  // Maintenance: machine statuses, preventive requests, and (from 09:00 India time) calibration, AMC and preventive reminders.
  const maintenance = (await moduleOn("maintenance")) ? await maintenanceEvery15Minutes(db, now).catch((e) => {
        console.error("maintenance job", e);
        return "failed: see the server log";
      }) : "skipped: Maintenance is switched off";
  // Admin: from 09:00 India time, the two "agreement about to end" reminders (once each per agreement).
  const admin = (await moduleOn("admin")) ? await adminEvery15Minutes(db, now).catch((e) => {
        console.error("admin job", e);
        return "failed: see the server log";
      }) : "skipped: Admin is switched off";
  // Skill Development: from 09:00 India time, the AGM and the MD are told once that a programme's feedback is in.
  const training = (await moduleOn("training")) ? await trainingEvery15Minutes(db, now).catch((e) => {
        console.error("training job", e);
        return "failed: see the server log";
      }) : "skipped: Skill Development is switched off";
  // Incubation: from 09:00 India time, stays about to end and the month's rent drafts, once each.
  const incubation = (await moduleOn("incubation")) ? await incubationEvery15Minutes(db, now).catch((e) => {
        console.error("incubation job", e);
        return "failed: see the server log";
      }) : "skipped: Incubation is switched off";
  // Documents and NABL (from 09:00 India time): certificates about to end and documents due for review, once each.
  const documents = (await moduleOn("documents")) ? await documentsEvery15Minutes(db, now).catch((e) => {
        console.error("documents job", e);
        return "failed: see the server log";
      }) : "skipped: Documents is switched off";
  return Response.json({ ok: true, websiteReminders: nudges.reminded, trfReminders: trf.reminded, followUps, sampleDisposalReminders: lab.reminded, invoiceReminders: invoices.reminded, weeklyLists: weekly, purchase, challans, venues, maintenance, admin, training, incubation, documents }, { headers: { "Cache-Control": "no-store" } });
}
