import "server-only";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { appUsers } from "@/db/schema";
import type { Actor } from "@/lib/hrstudio/server/store";
import { HttpError as HrHttpError } from "@/lib/hrstudio/server/store";
import { validateRecord } from "@/lib/hrstudio/server/validation";
import { backfillHrLink } from "./backfill";
import { openWorkspace } from "./context";
import { normName } from "./hub-rules";
import { matchDepartment, normEmail, RECRUITMENT_ACTOR_ID, RECRUITMENT_SOURCE } from "./rules";
import { runWithTimeout } from "./schedule";

/**
 * "Add to HR Studio": a hired candidate becomes an employee record in HR Studio. It is never automatic (a person presses the button, see
 * lib/recruitment/actions/admin.ts, which also checks who may), `hired` still only sets the status, and it creates the EMPLOYEE RECORD
 * only: no HR Studio login (HR Studio's own Settings & access does that) and no department (HR Studio's list is its own).
 *
 * It goes through HR Studio's own employee path, the one its Employees screen uses (POST /api/records/employees): validateRecord, then
 * store.save, with an HR-level actor. So HR Studio's own rules decide what is valid and which defaults a new employee gets (worker
 * type, pay basis and so on); nothing here writes to its tables. Pay is not mapped: the salary figures are 0, HR sets them in HR Studio.
 * "Already there" is decided by email (trimmed, case-insensitive) against every HR Studio employee, whatever their status, and the check
 * and the save are one transaction, so two people pressing together add one employee.
 *
 * The workspace is the one the Attendance link uses (lib/hr-link/context.ts): the demo workspace on the demo site, otherwise the company
 * workspace; it is never created here.
 */

export const recruitmentActor = (orgId: string): Actor => ({ id: RECRUITMENT_ACTOR_ID, orgId, name: RECRUITMENT_SOURCE, email: "", accessRole: "hr", employeeId: null, mustChangePassword: false });

export type Unavailable = { reason: "no-workspace" | "store-unavailable"; message: string };
const UNAVAILABLE: Record<Unavailable["reason"], string> = {
  "no-workspace": "HR Studio has no workspace for this company yet: an ERP Admin has to open HR Studio once to set it up. Nothing was added.",
  "store-unavailable": "HR Studio could not be reached just now. Nothing was added: try again in a minute.",
};
const unavailable = (reason: Unavailable["reason"]): Unavailable => ({ reason, message: UNAVAILABLE[reason] });

/** Which of these emails already belong to an HR Studio employee (any status). */
export async function hrStudioPresence(emails: string[]): Promise<{ ok: true; inHr: Set<string> } | ({ ok: false } & Unavailable)> {
  const ws = await openWorkspace();
  if (!ws.ok) return { ok: false, ...unavailable(ws.reason) };
  try {
    const have = new Set((await ws.store.list(ws.orgId, "employees")).map((e) => normEmail(e.email)).filter(Boolean));
    return { ok: true, inHr: new Set(emails.map(normEmail).filter((e) => have.has(e))) };
  } catch (e) {
    console.error("[hr-link] HR Studio could not be read:", e instanceof Error ? e.message : "unknown error");
    return { ok: false, ...unavailable("store-unavailable") };
  }
}

export type HrStudioChoices =
  | { state: "in"; employeeName: string }
  | { state: "out"; departments: string[]; suggested: string | null }
  | { state: "unavailable"; message: string };

/** For the dialog: is this person already in HR Studio, and if not, HR Studio's own department list with the matching one picked. */
export async function hrStudioChoices(p: { email: string; recruitmentDepartment: string }): Promise<HrStudioChoices> {
  const ws = await openWorkspace();
  if (!ws.ok) return { state: "unavailable", message: UNAVAILABLE[ws.reason] };
  try {
    const email = normEmail(p.email);
    // An employee's email is optional in HR Studio: an empty address never matches anyone.
    const there = email ? (await ws.store.list(ws.orgId, "employees")).find((e) => normEmail(e.email) === email) : undefined;
    if (there) return { state: "in", employeeName: String(there.name) };
    const departments: string[] = (await ws.store.company(ws.orgId)).departments ?? [];
    return { state: "out", departments, suggested: matchDepartment(p.recruitmentDepartment, departments) };
  } catch (e) {
    console.error("[hr-link] HR Studio could not be read:", e instanceof Error ? e.message : "unknown error");
    return { state: "unavailable", message: UNAVAILABLE["store-unavailable"] };
  }
}

export interface AddInput {
  name: string;
  email: string;
  /** The candidate's phone: HR Studio's "Contact" (required there). */
  phone: string;
  /** The job's title: HR Studio's "Designation". */
  jobTitle: string;
  /** One of HR Studio's own departments, chosen by the person adding. */
  department: string;
  /** YYYY-MM-DD */
  joiningDate: string;
  /**
   * The ERP modules overview adds ERP people that have no email (a shop-floor team member). The candidate button never sets this: without it a
   * blank email is refused. With it, "already there" is decided by the same name among employees who have no email either.
   */
  allowBlankEmail?: boolean;
}
export type AddResult =
  | { ok: true; state: "created" | "already"; employeeId: string; employeeName: string; department: string }
  | { ok: false; code: "no-workspace" | "store-unavailable" | "department" | "invalid" | "error"; message: string };

export async function addToHrStudio(input: AddInput): Promise<AddResult> {
  const ws = await openWorkspace();
  if (!ws.ok) return { ok: false, code: ws.reason, message: UNAVAILABLE[ws.reason] };
  const { store, orgId } = ws;
  const email = normEmail(input.email);
  // The email is how this person is matched in HR Studio (Attendance sync, login link); HR Studio itself allows an employee without one,
  // but this button never creates one, and an empty address never counts as "already there".
  if (!email && !input.allowBlankEmail) return { ok: false, code: "invalid", message: "This person has no email address in Recruitment, so they cannot be matched in HR Studio. Nothing was added." };
  try {
    return await store.transaction(async (): Promise<AddResult> => {
      const there = (await store.list(orgId, "employees")).find((e) => (email ? normEmail(e.email) === email : !normEmail(e.email) && normName(e.name) === normName(input.name)));
      if (there) return { ok: true, state: "already", employeeId: String(there.id), employeeName: String(there.name), department: String(there.department ?? "") };
      const departments: string[] = (await store.company(orgId)).departments ?? [];
      if (!departments.includes(input.department)) {
        return { ok: false, code: "department", message: `"${input.department}" is not a department in HR Studio. Choose one from HR Studio's list (departments are added in HR Studio, not here).` };
      }
      const actor = recruitmentActor(orgId);
      const record = await validateRecord(store, actor, "employees", {
        name: input.name,
        email,
        role: input.jobTitle,
        department: input.department,
        contact: input.phone,
        hireDate: input.joiningDate,
        status: "Active",
        avatar: "",
        // Pay is not mapped: Recruitment's offer is one yearly figure, HR Studio's pay is a monthly breakdown that drives payroll.
        salary: { basic: 0, hra: 0, allowances: 0, deductions: 0 },
      });
      const saved = await store.save(actor, "employees", record);
      return { ok: true, state: "created", employeeId: String(saved.id), employeeName: String(saved.name), department: input.department };
    });
  } catch (e) {
    // HR Studio's own validation said no (a required custom field, a bad value): its message, in plain words, and nothing was saved.
    if (e instanceof HrHttpError && e.status < 500) return { ok: false, code: "invalid", message: `HR Studio did not accept this employee: ${e.message} Nothing was added.` };
    console.error("[hr-link] could not add an employee to HR Studio:", e instanceof Error ? e.message : "unknown error");
    return { ok: false, code: "error", message: "HR Studio could not save this employee. Nothing was added: try again, or add them in HR Studio directly." };
  }
}

/**
 * After a person was added: the Attendance sync matches by email, so if the same person is an ERP1 user with Attendance history, send it
 * now (once, for that one person) instead of waiting for their next check-out. Best effort: never throws, never fails the action; the
 * retry script does the same later. Returns a short note for the Activity log, or null when there was nothing to do.
 */
export async function syncAfterAdd(email: string): Promise<string | null> {
  if (!normEmail(email)) return null; // no email, nothing to match on
  try {
    const [person] = await db.select({ id: appUsers.id }).from(appUsers).where(sql`lower(${appUsers.email}) = ${normEmail(email)}`).limit(1);
    if (!person) return null;
    const r = await runWithTimeout(backfillHrLink({ userId: person.id }));
    return r.done ? r.value.summary : "the Attendance sync took too long and will finish by itself or by the retry script";
  } catch (e) {
    console.error("[hr-link] the Attendance sync after adding an employee failed:", e instanceof Error ? e.message : "unknown error");
    return null;
  }
}
