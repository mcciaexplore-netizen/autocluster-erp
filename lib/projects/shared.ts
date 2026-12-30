/**
 * Has the customer been sent the invoice or the test report (Issue #129)? Read from the outbox, not from the project's steps: a step may be
 * marked done while the email still waits. Plain data: safe in the browser, the server and the tests.
 */
export type SharedKind = "SENT" | "WAITING" | "STEP_DONE" | "NOT_YET";
export interface SharedState {
  kind: SharedKind;
  /** The day it was sent (ISO time), when it was. */
  at: string | null;
}

export function sharedState(emails: { status: string; sentAt: Date | null }[], stepDone: boolean): SharedState {
  const sent = emails.filter((e) => e.status === "SENT").map((e) => e.sentAt?.toISOString() ?? null).sort();
  if (sent.length) return { kind: "SENT", at: sent.at(-1) ?? null };
  if (emails.some((e) => e.status === "WAITING" || e.status === "FAILED")) return { kind: "WAITING", at: null };
  return { kind: stepDone ? "STEP_DONE" : "NOT_YET", at: null };
}

export const SHARED_WORDS: Record<SharedKind, string> = {
  SENT: "Sent",
  WAITING: "Not sent yet: the email is waiting in the outbox",
  STEP_DONE: "Step marked done. No email has gone from the ERP.",
  NOT_YET: "Not sent yet",
};
