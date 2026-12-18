"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { setApplicationStatus } from "@/db/job-application-writer";
import { UserFacingError } from "@/db/quote-writer";
import { logActivity } from "@/lib/activity";
import { allow } from "@/lib/auth/guard";
import type { ApplicationStatus } from "@/lib/careers/applications";

type Result = { ok: true } | { ok: false; message: string };

/** New / Shortlisted / Rejected / Hired on a job application (careers.applications: HR and Admin). */
export async function setApplicationStatusAction(id: string, status: ApplicationStatus): Promise<Result> {
  const g = await allow("careers.applications");
  if (!g.ok) return g;
  try {
    const a = await setApplicationStatus(db, id, status, g.me.name, new Date());
    // No applicant details in the activity log: anyone with the log open could read them.
    await logActivity({ area: "Settings", action: "changed", summary: `Marked job application ${a.applicationNo} ${a.label}`, entityType: "job_application", entityId: a.id });
    revalidatePath("/settings/openings/applications");
    revalidatePath("/settings/openings");
    return { ok: true };
  } catch (e) {
    if (e instanceof UserFacingError) return { ok: false, message: e.message };
    throw e;
  }
}
