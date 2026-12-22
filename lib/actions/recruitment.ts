"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { addApplicantByHand, setApplicationStatus, type HandApplicant } from "@/db/job-application-writer";
import { saveOpening, setOpeningStatus, type OpeningInput, type OpeningStatus } from "@/db/openings-writer";
import { UserFacingError } from "@/db/quote-writer";
import { logActivity } from "@/lib/activity";
import { allow } from "@/lib/auth/guard";
import type { ApplicationStatus } from "@/lib/careers/applications";

/**
 * HR > Recruitment (Issue #92): openings and the applicant pipeline. Every change is for HR and Admin only (careers.applications), the
 * openings included: they are one list with the applications now. The website's /careers page follows "Show on website" straight away.
 */

type Result<T = object> = ({ ok: true } & T) | { ok: false; message: string };

const fail = (e: unknown): { ok: false; message: string } => {
  if (e instanceof UserFacingError) return { ok: false, message: e.message };
  throw e;
};
const PAGE = "/hr/recruitment";

/** Adds or changes an opening. */
export async function saveOpeningAction(input: OpeningInput): Promise<Result<{ id: string }>> {
  const g = await allow("careers.applications");
  if (!g.ok) return g;
  try {
    const { row, created } = await saveOpening(db, input, g.me.name);
    const what = created ? (row.status === "PUBLISHED" ? "Added, shown on the website," : "Added, not on the website,") : "Changed";
    await logActivity({ area: "Settings", action: created ? "created" : "changed", summary: `${what} the job opening "${row.title}"`, entityType: "job_opening", entityId: row.id });
    revalidatePath(PAGE);
    return { ok: true, id: row.id };
  } catch (e) {
    return fail(e);
  }
}

const VERB: Record<OpeningStatus, string> = { PUBLISHED: "Showed on the website", DRAFT: "Took off the website", RETIRED: "Closed" };

/** Show on website (PUBLISHED), take off (DRAFT, also "Reopen" of a closed one), or close (RETIRED). */
export async function setOpeningStatusAction(id: string, status: OpeningStatus): Promise<Result> {
  const g = await allow("careers.applications");
  if (!g.ok) return g;
  try {
    const row = await setOpeningStatus(db, id, status, g.me.name);
    await logActivity({ area: "Settings", action: "changed", summary: `${VERB[status]} the job opening "${row.title}"`, entityType: "job_opening", entityId: row.id });
    revalidatePath(PAGE);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** Applied / Interview / Offered / Hired / Rejected. */
export async function setApplicationStageAction(id: string, status: ApplicationStatus): Promise<Result> {
  const g = await allow("careers.applications");
  if (!g.ok) return g;
  try {
    const a = await setApplicationStatus(db, id, status, g.me.name, new Date());
    // No applicant details in the activity log: anyone with the log open could read them.
    await logActivity({ area: "Settings", action: "changed", summary: `Moved job application ${a.applicationNo} to ${a.label}`, entityType: "job_application", entityId: a.id });
    revalidatePath(PAGE);
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** Someone who applied outside the website. */
export async function addApplicantAction(input: HandApplicant): Promise<Result<{ applicationNo: string }>> {
  const g = await allow("careers.applications");
  if (!g.ok) return g;
  try {
    const a = await addApplicantByHand(db, input, g.me.name, new Date());
    await logActivity({ area: "Settings", action: "created", summary: `Added job application ${a.applicationNo} by hand`, entityType: "job_application", entityId: a.id });
    revalidatePath(PAGE);
    return { ok: true, applicationNo: a.applicationNo };
  } catch (e) {
    return fail(e);
  }
}
