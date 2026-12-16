/**
 * Job applications: saving one from the website's careers form, and changing its status. Kept out of the CRM on
 * purpose (applicants' personal details are for HR, not sales). Plain Node: the route, scripts and tests call these.
 */
import { and, eq, sql } from "drizzle-orm";
import type { DB, Tx } from "./client";
import { activityLog, jobApplicationCounters, jobApplications, jobOpenings, settings } from "./schema";
import { UserFacingError } from "./quote-writer";
import { applicationPrefix, isApplicationStatus, matchOpening, APPLICATION_STATUS, type ApplicationStatus } from "@/lib/careers/applications";
import { financialYear, formatQuoteNo } from "@/lib/pricing";
import { todayInIndia } from "@/lib/tickets";
import { confirmWebsiteFiles } from "@/lib/website-files";
import type { WebsiteEnquiryBody } from "@/lib/crm/website-enquiry";
import { APPLICANT_TYPES } from "@/lib/website-import";

const clip = (s: unknown, n: number) => (typeof s === "string" ? s : "").trim().replace(/\s+/g, " ").slice(0, n);

/** Atomically takes the next application number for a financial year. */
async function nextApplicationNo(tx: Tx, now: Date) {
  const fy = financialYear(new Date(`${todayInIndia(now)}T00:00:00`));
  const [row] = await tx
    .insert(jobApplicationCounters)
    .values({ fy, lastSeq: 1 })
    .onConflictDoUpdate({ target: jobApplicationCounters.fy, set: { lastSeq: sql`${jobApplicationCounters.lastSeq} + 1` } })
    .returning({ seq: jobApplicationCounters.lastSeq });
  const [s] = await tx.select({ prefix: settings.leadPrefix }).from(settings).where(eq(settings.id, 1));
  return { fy, seq: row.seq, applicationNo: formatQuoteNo(applicationPrefix(s?.prefix), fy, row.seq) };
}

export interface ApplicationOptions {
  /** Replaceable in tests: does the uploaded file exist in storage? */
  fileExists?: Parameters<typeof confirmWebsiteFiles>[3];
}

/** A careers form from the website → one job application (with its CV). Returns the reference the website shows. */
export async function receiveJobApplication(db: DB, body: WebsiteEnquiryBody, now: Date, o: ApplicationOptions = {}) {
  // The CV must really be in storage before the application is saved (as for enquiry attachments).
  const confirmed = body.resumeFileToken ? await confirmWebsiteFiles(db, [body.resumeFileToken], now, o.fileExists) : [];
  const cvFileId = confirmed[0]?.fileId ?? null;
  const f = body.fields ?? {};
  const openings = await db.select({ id: jobOpenings.id, title: jobOpenings.title, status: jobOpenings.status }).from(jobOpenings);
  // "Apply for this role" on the website sends the opening's id: that decides, whatever the title says now. Without one
  // (a general application, or an older website) the role typed is matched to an opening's title.
  const sentId = clip(f.openingId, 36).toLowerCase();
  const byId = /^[0-9a-f-]{36}$/.test(sentId) ? (openings.find((o) => o.id === sentId) ?? null) : null;
  const position = clip(f.position, 200) || clip(body.subject, 200) || (byId?.title ?? "");
  const opening = byId ?? matchOpening(position, openings);

  const app = await db.transaction(async (tx) => {
    const no = await nextApplicationNo(tx, now);
    const [a] = await tx
      .insert(jobApplications)
      .values({
        ...no,
        openingId: opening?.id ?? null,
        position,
        name: clip(body.name, 120) || "Website visitor",
        email: clip(body.email, 200),
        phone: clip(body.phone, 30),
        collegeOrCompany: clip(body.company, 200),
        applicantType: clip(APPLICANT_TYPES[clip(f.applicantType, 60)] ?? f.applicantType, 60),
        qualification: clip(f.education, 200),
        message: (body.message ?? "").trim().slice(0, 4000),
        cvFileId,
        consentAt: now,
        cameFrom: clip(body.source, 500) || null,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    return a;
  });
  // The Activity log names the application only, never the applicant (Admins see the log; personal details stay in the list).
  await db
    .insert(activityLog)
    .values({ userId: null, area: "Settings", action: "received via website", entityType: "job_application", entityId: app.id, summary: `Job application ${app.applicationNo} received via website` })
    .catch(() => undefined);
  return { reference: app.applicationNo, applicationId: app.id };
}

/** New / Shortlisted / Rejected / Hired. */
export async function setApplicationStatus(db: DB | Tx, id: string, status: ApplicationStatus, by: string, now: Date) {
  if (!isApplicationStatus(status)) throw new UserFacingError("Choose New, Shortlisted, Rejected or Hired.");
  const [a] = await db
    .update(jobApplications)
    .set({ status, statusChangedAt: now, statusChangedBy: by, updatedAt: now })
    .where(and(eq(jobApplications.id, id)))
    .returning({ id: jobApplications.id, applicationNo: jobApplications.applicationNo });
  if (!a) throw new UserFacingError("That application could not be found. Please reload the page.");
  return { ...a, label: APPLICATION_STATUS[status].label };
}
