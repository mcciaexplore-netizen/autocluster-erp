"use server";

import { after } from "next/server";
import { screenCandidate } from "../ai";
import { createApplication, openJob, startExtraUpload, startResumeUpload } from "../candidates";
import { applicationEmailToStaff } from "../notify";
import { RecError, run, type ActionResult } from "../dal";
import { formByToken } from "../forms";
import { answerOffer } from "../offers";
import { applicationInput } from "../validation";

/**
 * Applying, through the public form only (/apply/<token>, no sign-in: the form's token is the key): the resume is uploaded first (straight
 * to the ERP's file storage, with a ticket that only works for this form's token), then the form is sent. Once the "thank you" has gone
 * back, the AI screens the resume in the background.
 */

async function publicForm(token: string) {
  const form = await formByToken(token);
  if (!form || !form.isActive) throw new RecError("This application form is closed.");
  return form;
}

export async function startPublicUpload(token: string, fileName: string, size: number): Promise<ActionResult<{ uploadId: string; key: string; contentType: string }>> {
  return run(async () => {
    await publicForm(token);
    return startResumeUpload(String(fileName).slice(0, 200), Number(size));
  });
}

export async function submitPublicApplication(token: string, input: unknown): Promise<ActionResult<{ id: string }>> {
  return run(async () => {
    const form = await publicForm(token);
    const v = applicationInput.parse(input);
    const jobId = form.jobId ?? v.jobId;
    if (!jobId) throw new RecError("Choose the job you are applying for.");
    const job = await openJob(jobId);
    if (!job) throw new RecError("This job is no longer taking applications.");
    const r = await createApplication(v, { job, formId: form.id, fields: form.fields, internalUserId: null });
    // Screen once the "thank you" has gone back, then email the department's managers and HR with the score.
    after(async () => {
      await screenCandidate(r.id);
      await applicationEmailToStaff(r.id);
    });
    return r;
  });
}

/** A file for one of the form's file questions (after the resume, which fixes the applicant's id). */
export async function startPublicExtraUpload(token: string, uploadId: string, fieldId: string, fileName: string, size: number): Promise<ActionResult<{ contentType: string; key: string }>> {
  return run(async () => {
    const form = await publicForm(token);
    if (!form.fields.some((f) => f.id === fieldId && f.type === "file")) throw new RecError("That question does not take a file.");
    return startExtraUpload(String(uploadId), String(fieldId), String(fileName).slice(0, 200), Number(size));
  });
}

/** The candidate's answer to an offer, from /offer/<token>. */
export async function answerOfferAction(token: string, accept: boolean): Promise<ActionResult<{ status: string }>> {
  return run(async () => {
    const o = await answerOffer(String(token), !!accept);
    return { status: o.status };
  });
}
