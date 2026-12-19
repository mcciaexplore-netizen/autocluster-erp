import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { appUsers } from "@/db/schema";
import { attendance } from "@/db/schema-attendance";
import { HttpError } from "@/lib/hrstudio/server/store";
import { attendanceData } from "@/lib/hrstudio/server/suite-records";
import { openContext } from "./context";
import { externalIdOf, normEmail, samePeriod, SOURCE, validPeriod, type SkipReason } from "./rules";
import { traceSkipped } from "./trace";
import type { Outcome, PushOptions } from "./types";

/**
 * Attendance -> HR Studio, one way. A completed Attendance day (check-out done, or a day HR corrected by approving a regularization)
 * becomes one HR Studio `attendance` record: source "Attendance module", externalId "att:<att_attendance id>". Running it again finds that
 * record and leaves it (same times), updates it (the day changed) or does nothing; it never makes a second one.
 *
 * It only ever uses HR Studio's own functions (store.save, attendanceData for the date/clock fields and the overlap rule) with an actor
 * like the one HR Studio's integration-events path builds, and it NEVER creates an HR Studio employee or account: the person is the
 * HR Studio employee with the same email (case-insensitive) who is Active. Anything else is skipped, never overwritten, and traced in the
 * Activity log (lib/hr-link/trace.ts). HR Studio's own screens and records are untouched.
 */

export interface DayRow {
  id: string;
  userId: string;
  date: string;
  checkInTime: Date | null;
  checkOutTime: Date | null;
}

export const dayRowColumns = { id: attendance.id, userId: attendance.userId, date: attendance.date, checkInTime: attendance.checkInTime, checkOutTime: attendance.checkOutTime };

export async function peopleOf(ids: string[]) {
  const map = new Map<string, { name: string; email: string | null }>();
  if (!ids.length) return map;
  for (const p of await db.select({ id: appUsers.id, name: appUsers.fullName, email: appUsers.email }).from(appUsers).where(inArray(appUsers.id, ids))) map.set(p.id, { name: p.name, email: p.email });
  return map;
}

/** Sends these Attendance days to HR Studio. Never throws; every day gets an outcome. */
export async function pushDays(rows: DayRow[], opts: PushOptions = {}): Promise<Outcome[]> {
  if (!rows.length) return [];
  const trace = opts.trace !== false;
  const people = await peopleOf([...new Set(rows.map((r) => r.userId))]);
  const base = (r: DayRow) => ({ kind: "attendance" as const, sourceId: r.id, personId: r.userId, personName: people.get(r.userId)?.name ?? "a person", date: r.date });
  const skip = async (r: DayRow, reason: SkipReason, detail?: string): Promise<Outcome> => {
    if (trace) await traceSkipped({ reason, personId: r.userId, personName: people.get(r.userId)?.name, itemId: r.id, itemType: "attendance", detail });
    return { ...base(r), state: "skipped", reason, detail };
  };

  const opened = await openContext();
  if (!opened.ok) {
    if (trace) await traceSkipped({ reason: opened.reason });
    return rows.map((r): Outcome => ({ ...base(r), state: "skipped", reason: opened.reason }));
  }
  const { store, orgId, actor, byEmail } = opened.ctx;
  const out: Outcome[] = [];

  for (const r of rows) {
    if (!r.checkInTime || !r.checkOutTime) {
      out.push({ ...base(r), state: "not-complete" });
      continue;
    }
    const email = normEmail(people.get(r.userId)?.email);
    if (!email) {
      out.push(await skip(r, "no-email"));
      continue;
    }
    const emp = byEmail.get(email);
    if (!emp) {
      out.push(await skip(r, "no-employee", email));
      continue;
    }
    if (emp.status !== "Active") {
      out.push(await skip(r, "inactive-employee"));
      continue;
    }
    const period = validPeriod(r.checkInTime, r.checkOutTime);
    if (!period) {
      out.push(await skip(r, "invalid-period"));
      continue;
    }
    const externalId = externalIdOf(r.id);
    try {
      const outcome = await store.transaction(async (): Promise<Outcome> => {
        const existing = (await store.list(orgId, "attendance")).find((log) => log.externalId === externalId);
        if (existing && existing.employeeId !== emp.id) return { ...base(r), state: "skipped", reason: "other-employee", hrRecordId: existing.id };
        if (existing && samePeriod(existing, period.start, period.end)) return { ...base(r), state: "unchanged", hrRecordId: existing.id };
        // HR Studio's own function: the date and clock fields in the company's time zone, and the "overlaps another record" rule.
        const data = await attendanceData(store, actor, {
          employeeId: emp.id,
          employeeName: emp.name,
          checkInAt: period.start.toISOString(),
          checkOutAt: period.end.toISOString(),
          attendanceId: existing?.id,
        });
        if (opts.dryRun) return { ...base(r), state: existing ? "updated" : "created", hrRecordId: existing?.id };
        const saved = await store.save(actor, "attendance", { ...data, source: SOURCE, externalId }, existing?.id, existing?.version);
        return { ...base(r), state: existing ? "updated" : "created", hrRecordId: saved.id };
      });
      if (outcome.state === "skipped" && outcome.reason && trace) await traceSkipped({ reason: outcome.reason, personId: r.userId, personName: people.get(r.userId)?.name, itemId: r.id, itemType: "attendance" });
      out.push(outcome);
    } catch (e) {
      if (e instanceof HttpError && e.status === 409 && /overlap/i.test(e.message)) {
        out.push(await skip(r, "overlap", r.date));
        continue;
      }
      // Anything else: say that it failed, not why in detail (no internals in the log); the server log has the message.
      console.error("[hr-link] could not send an Attendance day to HR Studio:", e instanceof Error ? e.message : "unknown error");
      out.push(await skip(r, "error", e instanceof HttpError ? e.message : undefined));
    }
  }
  return out;
}

/** The Attendance days to send for a target: one day by its id, or a person's day. */
export type DayTarget = { id: string } | { userId: string; date: string };

export async function syncAttendance(target: DayTarget, opts: PushOptions = {}): Promise<Outcome[]> {
  const rows = await db
    .select(dayRowColumns)
    .from(attendance)
    .where("id" in target ? eq(attendance.id, target.id) : and(eq(attendance.userId, target.userId), eq(attendance.date, target.date)));
  return pushDays(rows, opts);
}
