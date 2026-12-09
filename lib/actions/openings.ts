"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { saveOpening, setOpeningStatus, type OpeningInput, type OpeningStatus } from "@/db/openings-writer";
import { UserFacingError } from "@/db/quote-writer";
import { logActivity } from "@/lib/activity";
import { allow } from "@/lib/auth/guard";

type Result<T = object> = ({ ok: true } & T) | { ok: false; message: string };

const fail = (e: unknown): { ok: false; message: string } => {
  if (e instanceof UserFacingError) return { ok: false, message: e.message };
  throw e;
};

/** Adds or changes a job opening (openings.manage). */
export async function saveOpeningAction(input: OpeningInput): Promise<Result<{ id: string }>> {
  const g = await allow("openings.manage");
  if (!g.ok) return g;
  try {
    const { row, created } = await saveOpening(db, input, g.me.name);
    const what = created ? (row.status === "PUBLISHED" ? "Added and published" : "Added a draft of") : "Changed";
    await logActivity({ area: "Settings", action: created ? "created" : "changed", summary: `${what} the job opening "${row.title}"`, entityType: "job_opening", entityId: row.id });
    revalidatePath("/settings/openings");
    return { ok: true, id: row.id };
  } catch (e) {
    return fail(e);
  }
}

const VERB: Record<OpeningStatus, string> = { PUBLISHED: "Published", DRAFT: "Took off the website", RETIRED: "Retired" };

/** Publish, take off the website, or retire a job opening (openings.manage). */
export async function setOpeningStatusAction(id: string, status: OpeningStatus): Promise<Result> {
  const g = await allow("openings.manage");
  if (!g.ok) return g;
  try {
    const row = await setOpeningStatus(db, id, status, g.me.name);
    await logActivity({ area: "Settings", action: "changed", summary: `${VERB[status]} the job opening "${row.title}"`, entityType: "job_opening", entityId: row.id });
    revalidatePath("/settings/openings");
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
