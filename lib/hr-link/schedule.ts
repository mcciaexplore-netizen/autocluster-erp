import "server-only";
import { after } from "next/server";
import type { DayTarget } from "./attendance-sync";

/**
 * Starts the HR Studio sync once an Attendance change has been saved. It never runs inside the Attendance action: it is queued with
 * Next's after(), so it starts when the answer has gone, takes at most TIMEOUT_MS, and whatever happens (HR Studio missing, slow, broken)
 * is caught and traced; the check-out, the approval or the request has already succeeded and stays so.
 *
 * Outside a web request (a script, a test) there is no after(): nothing runs by itself, and the retry script / library function does the
 * sync instead (lib/hr-link/backfill.ts).
 */
export const TIMEOUT_MS = 20_000;

export async function runWithTimeout<T>(work: Promise<T>, ms = TIMEOUT_MS): Promise<{ done: true; value: T } | { done: false }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work.then((value) => ({ done: true as const, value })), new Promise<{ done: false }>((resolve) => (timer = setTimeout(() => resolve({ done: false }), ms)))]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Runs the work in its own time box; never throws. */
async function safely(label: string, work: () => Promise<unknown>): Promise<void> {
  try {
    const r = await runWithTimeout(work());
    if (!r.done) console.error(`[hr-link] the HR Studio sync of ${label} took too long and was left to finish on its own; run scripts/hr-link-sync.ts to check.`);
  } catch (e) {
    console.error(`[hr-link] the HR Studio sync of ${label} failed:`, e instanceof Error ? e.message : "unknown error");
  }
}

/** The work itself, loaded only when it runs, so Attendance pages do not carry HR Studio's server code. */
export const runAttendanceSync = (target: DayTarget) => safely("an attendance day", async () => (await import("./attendance-sync")).syncAttendance(target));
export const runLeaveSync = (id: string) => safely("a leave request", async () => (await import("./leave-sync")).syncLeave(id));

function queue(work: () => Promise<void>): void {
  try {
    after(work);
  } catch {
    // Not in a web request: see the note above.
  }
}

export const scheduleAttendanceSync = (target: DayTarget) => queue(() => runAttendanceSync(target));
export const scheduleLeaveSync = (id: string) => queue(() => runLeaveSync(id));
