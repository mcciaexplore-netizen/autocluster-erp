/**
 * The e-mails that follow an authority or approval-level action, sent AFTER the transaction has committed, from the
 * signed-in actions and from the emailed-link routes alike (one place, so both send exactly the same thing).
 * An e-mail is a notification, never a gate: every function here swallows (and logs) any failure, so a step that
 * has been recorded is never reported as failed. Nothing here logs a token.
 */
import { db } from "@/db";
import type { Recommended, AuthoritySentBack, AuthorityRejected, LevelDecided } from "@/db/payadv/authority-writer";
import { loadRequestTypeLabels } from "@/db/payadv/request-state-writer";
import { notifySentBack, notifySubmissionRecommended, notifySubmissionRejected } from "@/lib/payadv/email/notify";
import { absoluteLink } from "@/lib/payadv/server-links";
import { editLinkPath } from "@/lib/payadv/links";
import { recommendedEmailData, rejectedEmailData, sentBackEmailData } from "./email-data";

async function safely(what: string, task: () => Promise<unknown>) {
  try {
    await task();
  } catch (e) {
    console.error(`payadv approvals email (${what})`, e instanceof Error ? e.message : e);
  }
}

/** The submitter is told their request was recommended. */
export const emailRecommended = (done: Recommended) =>
  safely("recommended", async () => {
    const labels = await loadRequestTypeLabels(db, done.org.id);
    await notifySubmissionRecommended(done.org, recommendedEmailData(done.request, done.actorName, labels), done.request.submittedByEmail, { requestId: done.request.id });
  });

/** The submitter is told it was sent back, with the link to correct and resubmit. */
export const emailSentBack = (sent: Pick<AuthoritySentBack, "org" | "request" | "editToken">, by: string, remarks: string) =>
  safely("sent back", async () => {
    const labels = await loadRequestTypeLabels(db, sent.org.id);
    const editLink = await absoluteLink(editLinkPath(sent.editToken));
    await notifySentBack(sent.org, sentBackEmailData(sent.request, by, remarks, editLink, labels), sent.request.submittedByEmail, { requestId: sent.request.id });
  });

/** The submitter is told it was rejected for good. */
export const emailRejected = (done: Pick<AuthorityRejected, "org" | "request">, by: string, remarks: string) =>
  safely("rejected", async () => {
    const labels = await loadRequestTypeLabels(db, done.org.id);
    await notifySubmissionRejected(done.org, rejectedEmailData(done.request, by, remarks, labels), done.request.submittedByEmail, { requestId: done.request.id });
  });

/** After an approval level decided: only a send back or a rejection is e-mailed (an approval has no e-mail in the original). */
export async function emailLevelDecision(done: LevelDecided, by: string, remarks: string) {
  if (done.sentBack) await emailSentBack({ org: done.org, request: done.request, editToken: done.sentBack.editToken }, by, remarks);
  else if (done.rejected) await emailRejected({ org: done.org, request: done.request }, by, remarks);
}
