import "server-only";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { leaveRequests, leaveTypes } from "@/db/schema-attendance";
import { HttpError } from "@/lib/hrstudio/server/store";
import { leaveDetails } from "@/lib/hrstudio/server/suite-domain";
import { peopleOf } from "./attendance-sync";
import { openContext } from "./context";
import { hrLeaveType, isWholeDays, leaveExternalIdOf, normEmail, SOURCE, type SkipReason } from "./rules";
import { traceSkipped } from "./trace";
import type { Outcome, PushOptions } from "./types";

/**
 * Attendance leave -> HR Studio leave, one way, by the same rules as the attendance days (lib/hr-link/attendance-sync.ts): the person is
 * the Active HR Studio employee with the same email; nothing is created in HR Studio except the leave record itself; anything HR Studio
 * would not accept, or cannot hold, is skipped and traced, never forced.
 *
 *   - An APPROVED whole-day request becomes an Approved HR Studio leave (source "Attendance module", externalId "attleave:<id>"). HR Studio's
 *     own leaveDetails() works out the chargeable days, whether it is paid and its balance, so its policies, holidays and payroll deduction
 *     apply as they do to a leave typed in HR Studio. A request that later becomes cancelled or rejected removes that record.
 *   - The HR Studio leave type is the one with the SAME NAME as the Attendance type (hrLeaveType). No type is created or renamed; with no
 *     same-named type the leave is skipped ("no-leave-type").
 *   - Half-day leave is skipped: HR Studio leave is whole days only.
 *   - Overlapping a leave HR Studio already has (pending or approved) for those dates is skipped.
 */

export interface LeaveRow {
  id: string;
  userId: string;
  typeName: string;
  startDate: string;
  endDate: string;
  halfDay: string;
  daysCount: number;
  status: string;
  reason: string;
  remark: string | null;
}

export const leaveRowColumns = {
  id: leaveRequests.id,
  userId: leaveRequests.userId,
  typeName: leaveTypes.name,
  startDate: leaveRequests.startDate,
  endDate: leaveRequests.endDate,
  halfDay: leaveRequests.halfDay,
  daysCount: leaveRequests.daysCount,
  status: leaveRequests.status,
  reason: leaveRequests.reason,
  remark: leaveRequests.approverRemark,
};

/** Sends these Attendance leave requests to HR Studio (or takes a cancelled one back out). Never throws. */
export async function pushLeaves(rows: LeaveRow[], opts: PushOptions = {}): Promise<Outcome[]> {
  if (!rows.length) return [];
  const trace = opts.trace !== false;
  const people = await peopleOf([...new Set(rows.map((r) => r.userId))]);
  const base = (r: LeaveRow) => ({ kind: "leave" as const, sourceId: r.id, personId: r.userId, personName: people.get(r.userId)?.name ?? "a person", date: r.startDate });
  const skip = async (r: LeaveRow, reason: SkipReason, detail?: string): Promise<Outcome> => {
    if (trace) await traceSkipped({ reason, personId: r.userId, personName: people.get(r.userId)?.name, itemId: r.id, itemType: "leave", detail });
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
    const externalId = leaveExternalIdOf(r.id);
    try {
      const outcome = await store.transaction(async (): Promise<Outcome> => {
        const leaves = await store.list(orgId, "leaves");
        const existing = leaves.find((l) => l.externalId === externalId);

        // Not approved (any more): take back what the link put in HR Studio, and nothing else.
        if (r.status !== "approved") {
          if (!existing || existing.source !== SOURCE) return { ...base(r), state: "not-approved" };
          if (!opts.dryRun) await store.remove(actor, "leaves", existing.id, existing.version);
          return { ...base(r), state: "removed", hrRecordId: existing.id };
        }

        const email = normEmail(people.get(r.userId)?.email);
        if (!email) return { ...base(r), state: "skipped", reason: "no-email" };
        const emp = byEmail.get(email);
        if (!emp) return { ...base(r), state: "skipped", reason: "no-employee", detail: email };
        if (emp.status !== "Active") return { ...base(r), state: "skipped", reason: "inactive-employee" };
        if (existing && existing.employeeId !== emp.id) return { ...base(r), state: "skipped", reason: "other-employee", hrRecordId: existing.id };
        if (!isWholeDays(r.halfDay, r.daysCount)) return { ...base(r), state: "skipped", reason: "half-day", detail: `${r.typeName} on ${r.startDate}` };
        const company = await store.company(orgId);
        const type = hrLeaveType(r.typeName, company.leaveTypes ?? []);
        if (!type) return { ...base(r), state: "skipped", reason: "no-leave-type", detail: r.typeName };
        if (existing && existing.leaveType === type && existing.startDate === r.startDate && existing.endDate === r.endDate && existing.status === "Approved")
          return { ...base(r), state: "unchanged", hrRecordId: existing.id };
        // HR Studio's own rule for a new leave (validation.ts): none already pending or approved on those dates.
        if (leaves.some((l) => l.id !== existing?.id && l.employeeId === emp.id && ["Pending", "Approved"].includes(l.status) && l.startDate <= r.endDate && l.endDate >= r.startDate))
          return { ...base(r), state: "skipped", reason: "overlap", detail: `${r.startDate} to ${r.endDate}` };
        // HR Studio's own function: chargeable days, paid or not, balance (throws when it would not accept the leave).
        let details;
        try {
          details = await leaveDetails(store, actor, emp, type, r.startDate, r.endDate, existing?.id);
        } catch (e) {
          if (e instanceof HttpError && e.status < 500) return { ...base(r), state: "skipped", reason: "refused", detail: e.message };
          throw e;
        }
        if (opts.dryRun) return { ...base(r), state: existing ? "updated" : "created", hrRecordId: existing?.id };
        const at = new Date().toISOString();
        const saved = await store.save(
          actor,
          "leaves",
          {
            employeeId: emp.id,
            employeeName: emp.name,
            startDate: r.startDate,
            endDate: r.endDate,
            ...details,
            approvalStages: ["hr"],
            approvalStep: 1,
            decisions: [{ by: actor.id, name: SOURCE, action: "Approved", comment: r.remark ? `Approved in the Attendance module: ${r.remark}` : "Approved in the Attendance module.", at }],
            reason: r.reason,
            leaveType: type,
            status: "Approved",
            source: SOURCE,
            externalId,
          },
          existing?.id,
          existing?.version,
        );
        return { ...base(r), state: existing ? "updated" : "created", hrRecordId: saved.id };
      });
      if (outcome.state === "skipped" && outcome.reason && trace)
        await traceSkipped({ reason: outcome.reason, personId: r.userId, personName: people.get(r.userId)?.name, itemId: r.id, itemType: "leave", detail: outcome.detail });
      out.push(outcome);
    } catch (e) {
      console.error("[hr-link] could not send an Attendance leave to HR Studio:", e instanceof Error ? e.message : "unknown error");
      out.push(await skip(r, "error", e instanceof HttpError ? e.message : undefined));
    }
  }
  return out;
}

export async function syncLeave(id: string, opts: PushOptions = {}): Promise<Outcome[]> {
  const rows = await db.select(leaveRowColumns).from(leaveRequests).innerJoin(leaveTypes, eq(leaveTypes.id, leaveRequests.leaveTypeId)).where(eq(leaveRequests.id, id));
  return pushLeaves(rows, opts);
}
