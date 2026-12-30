"use server";

/**
 * Settings > Organisation (Foundation): who heads each department, the AGM and MD, who approves what, and the emergency goods
 * receipt limit. All of it needs "org.setup", and every change asks for a reason that is kept in the Activity log (lib/reason.ts), except
 * filling an empty place for the first time (lib/org/dept-people.ts).
 */
import { revalidatePath } from "next/cache";
import { db } from "@/db";
import { changeDeptPeople, changeHrAdminHead, changeLeaders, HR_ADMIN_HEAD_POSITION, LEADER_POSITIONS, saveApprovalRule, saveEmergencyLimit, type LeaderPosition } from "@/db/org-writer";
import { UserFacingError } from "@/db/quote-writer";
import { logActivity } from "@/lib/activity";
import { allow } from "@/lib/auth/guard";
import { cleanReason, withReason } from "@/lib/reason";

type Result = { ok: true } | { ok: false; message: string };
const BAD_INPUT: Result = { ok: false, message: "Some details need a second look." };

const fail = (e: unknown): Result => {
  if (e instanceof UserFacingError) return { ok: false, message: e.message };
  throw e;
};
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

const done = () => revalidatePath("/settings/organisation");

/** A department's head and Assistant Managers (org.setup). A reason is needed only when somebody already there is changed or removed. */
export async function saveDeptPeopleAction(input: { deptCode: string; head: string | null; assistants: string[]; reason?: string | null }): Promise<Result> {
  const g = await allow("org.setup");
  if (!g.ok) return g;
  if (!isObject(input) || typeof input.deptCode !== "string") return BAD_INPUT;
  try {
    const { summary, reason } = await changeDeptPeople(db, input.deptCode, { head: typeof input.head === "string" ? input.head : null, assistants: strings(input.assistants) }, input.reason);
    await logActivity({ area: "Organisation", action: "changed", summary: withReason(summary, reason), entityType: "department", entityId: input.deptCode, data: reason ? { reason } : null });
    done();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** Who the AGM and the MD are (org.setup). A reason is needed only when somebody already there is changed or removed. */
export async function saveLeadersAction(input: { agm: string[]; md: string[]; reason?: string | null }): Promise<Result> {
  const g = await allow("org.setup");
  if (!g.ok) return g;
  if (!isObject(input)) return BAD_INPUT;
  try {
    const picked: Record<LeaderPosition, string[]> = { AGM: strings(input.agm), MD: strings(input.md) };
    const { summary, reason } = await changeLeaders(db, picked, input.reason);
    await logActivity({ area: "Organisation", action: "changed", summary: withReason(summary, reason), entityType: "org_leaders", entityId: LEADER_POSITIONS.join("+"), data: reason ? { reason } : null });
    done();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** Who the HR & Admin head is: one person, or nobody (org.setup). Approval-table rows that name this role go to them. A reason is needed only when that person is changed or removed. */
export async function saveHrAdminHeadAction(input: { person: string | null; reason?: string | null }): Promise<Result> {
  const g = await allow("org.setup");
  if (!g.ok) return g;
  if (!isObject(input)) return BAD_INPUT;
  try {
    const { summary, reason } = await changeHrAdminHead(db, typeof input.person === "string" && input.person ? input.person : null, input.reason);
    await logActivity({ area: "Organisation", action: "changed", summary: withReason(summary, reason), entityType: "org_leaders", entityId: HR_ADMIN_HEAD_POSITION, data: reason ? { reason } : null });
    done();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** One row of the approval table: who asks, who gives the first and the final approval (org.setup). */
export async function saveApprovalRuleAction(input: { key: string; requestedBy: string[]; first: string[]; final: string[]; note: string; reason: string }): Promise<Result> {
  const g = await allow("org.setup");
  if (!g.ok) return g;
  if (!isObject(input) || typeof input.key !== "string") return BAD_INPUT;
  const why = cleanReason(input.reason);
  if (!why.ok) return why;
  try {
    const summary = await saveApprovalRule(db, input.key, { requestedBy: strings(input.requestedBy), first: strings(input.first), final: strings(input.final), note: typeof input.note === "string" ? input.note : "" }, g.me.id);
    await logActivity({ area: "Organisation", action: "changed", summary: withReason(summary, why.reason), entityType: "approval_rule", entityId: input.key, data: { reason: why.reason } });
    done();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}

/** The emergency goods receipt limit, in whole rupees (org.setup). */
export async function saveEmergencyLimitAction(input: { rupees: number; reason: string }): Promise<Result> {
  const g = await allow("org.setup");
  if (!g.ok) return g;
  if (!isObject(input)) return BAD_INPUT;
  const why = cleanReason(input.reason);
  if (!why.ok) return why;
  try {
    const summary = await saveEmergencyLimit(db, input.rupees);
    await logActivity({ area: "Organisation", action: "changed", summary: withReason(summary, why.reason), entityType: "org_setting", entityId: "emergency_receipt_limit", data: { reason: why.reason } });
    done();
    return { ok: true };
  } catch (e) {
    return fail(e);
  }
}
